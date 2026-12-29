import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { EcosystemCategory, EcosystemResource, GatewayDatabaseState } from './types.ts';
import { appendAudit, loadState, saveState } from './store.ts';
import {
  discoverySummary,
  loadDiscoveryRegistry,
  syncDiscoveryRegistry,
  type DiscoverySourceRecord,
} from './discoveryRegistry.ts';
import {
  IntelligenceError,
  createKnowledgeDocument,
  createOrchestratedTask,
  evaluateSkill,
  intelligenceCounts,
  registerSkill,
  reviewSkill,
  searchKnowledge,
} from './intelligenceService.ts';
import { listMessagingEvents, messagingConfigurationStatus } from './messagingAdapters.ts';
import { buildCapabilityGroups } from './capabilityGroups.ts';

type AdminMiddleware = (req: Request, res: Response, next: NextFunction) => void;
type RouteHandler = (req: Request, res: Response) => Promise<void> | void;

function asyncHandler(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

function actorOf(res: Response): string {
  return String(res.locals.adminActor || 'admin');
}

function enabled(): boolean {
  return process.env.ALO_FEATURE_INTELLIGENCE === 'true';
}

function sendServiceError(res: Response, error: unknown): void {
  if (error instanceof IntelligenceError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  res.status(503).json({ error: { code: 'intelligence_service_unavailable', message: error instanceof Error ? error.message.slice(0, 300) : 'Intelligence service unavailable.' } });
}

function categoryFor(source: DiscoverySourceRecord): EcosystemCategory {
  const haystack = `${source.name} ${source.url}`.toLowerCase();
  if (/upwind|security|cloudflare/.test(haystack)) return 'security_oss';
  if (/skill|agent|openui|horizon|sprite/.test(haystack)) return 'ai_agents';
  if (/email|sms|message/.test(haystack)) return 'email_messaging';
  return 'dev_infra';
}

function normalizedUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.toString().replace(/\/$/, '').toLowerCase();
  } catch {
    return value.trim().replace(/\/$/, '').toLowerCase();
  }
}

/** Merge metadata without overwriting an administrator's approval decision. */
export function mergeDiscoveryResources(state: GatewayDatabaseState, sources: DiscoverySourceRecord[]): { added: number; updated: number } {
  let added = 0;
  let updated = 0;
  for (const source of sources) {
    const existing = state.ecosystemResources.find((resource) =>
      (source.identityKey && resource.identityKey === source.identityKey)
      || normalizedUrl(resource.url) === normalizedUrl(source.url)
    );
    if (existing) {
      let changed = false;
      if (!existing.identityKey) { existing.identityKey = source.identityKey; changed = true; }
      const references = [...new Set([...(existing.originalReferences || []), ...source.originalReferences])];
      if (references.length !== (existing.originalReferences || []).length) {
        existing.originalReferences = references;
        changed = true;
      }
      // An unchecked local manifest must not erase previously verified
      // provider/catalog metadata. Only a real metadata check may update it.
      if (source.metadataStatus !== 'not_checked') {
        existing.stars = source.stars;
        existing.license = source.license;
        existing.lastPushedAt = source.pushedAt;
        existing.lastCheckedAt = source.checkedAt || existing.lastCheckedAt;
        existing.lastHttpStatus = source.httpStatus || existing.lastHttpStatus;
        existing.verificationStatus = source.metadataStatus;
        existing.licenseStatus = source.licenseStatus;
        existing.discoveryWindow = source.discoveryWindow;
        changed = true;
      }
      if (changed) updated += 1;
      continue;
    }
    const resource: EcosystemResource = {
      id: source.id,
      name: source.name,
      url: source.url,
      category: categoryFor(source),
      kind: source.kind === 'repository' ? 'repo' : source.kind === 'docs' ? 'docs' : 'site',
      status: 'needs_review',
      notes: source.notes,
      pinned: false,
      tags: ['discovery', source.disposition],
      addedAt: new Date().toISOString(),
      stars: source.stars,
      license: source.license,
      lastPushedAt: source.pushedAt,
      lastCheckedAt: source.checkedAt || undefined,
      lastHttpStatus: source.httpStatus || undefined,
      identityKey: source.identityKey,
      originalReferences: source.originalReferences,
      verificationStatus: source.metadataStatus,
      licenseStatus: source.licenseStatus,
      discoveryWindow: source.discoveryWindow,
    };
    state.ecosystemResources.unshift(resource);
    added += 1;
  }
  return { added, updated };
}

const knowledgeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(100_000),
  sourceUrl: z.string().trim().max(1000).nullable().optional(),
  tags: z.array(z.string().max(80)).max(20).optional(),
});
const skillSchema = z.object({
  name: z.string().trim().min(1).max(160),
  version: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(1000),
  sourceUrl: z.string().trim().max(1000),
  license: z.string().trim().max(120).optional(),
  capabilities: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
});
const taskSchema = z.object({
  agentId: z.string().nullable().optional(),
  task: z.string().trim().min(1).max(1000),
  steps: z.array(z.object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()).optional() })).min(1).max(20),
  requiredCapabilities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  execute: z.boolean().optional(),
});

export function ingestDiscoveryCatalog(state: GatewayDatabaseState): { added: number; updated: number } {
  return mergeDiscoveryResources(state, loadDiscoveryRegistry());
}

export function registerIntelligenceRoutes(app: Express, requireAdmin: AdminMiddleware): void {
  if (!enabled()) return;
  const guard = requireAdmin;

  // Public, credential-free capability documentation for external clients.
  app.get('/v1/capability-groups', (_req, res) => {
    res.json({
      gateway: 'https://api.alolabs.net/v1',
      verification: 'registry_only',
      groups: buildCapabilityGroups(loadState()),
    });
  });

  app.get('/admin/intelligence/capabilities', guard, (_req, res) => {
    res.json({ groups: buildCapabilityGroups(loadState()) });
  });

  app.get('/admin/intelligence/overview', guard, (_req, res) => {
    const state = loadState();
    const sources = loadDiscoveryRegistry();
    res.json({
      canonicalIdentity: 'https://api.alolabs.net/v1',
      featureEnabled: true,
      counts: intelligenceCounts(state),
      discovery: discoverySummary(sources),
      discoverySources: sources.length,
      capabilityGroups: buildCapabilityGroups(state),
      messaging: messagingConfigurationStatus(),
      verification: {
        discovery: 'contract_and_metadata_only',
        providers: 'see_existing_verification_routes',
        messaging: 'awaiting_live_verification',
      },
    });
  });

  app.get('/admin/intelligence/discovery', guard, (_req, res) => {
    res.json({ sources: loadDiscoveryRegistry(), summary: discoverySummary(loadDiscoveryRegistry()) });
  });

  app.post('/admin/intelligence/discovery/sync', guard, asyncHandler(async (_req, res) => {
    try {
      const report = await syncDiscoveryRegistry();
      const state = loadState();
      const merged = mergeDiscoveryResources(state, report.sources);
      appendAudit(state, actorOf(res), 'discovery_registry_synced', 'discovery', `checked=${report.checked} verified=${report.verified} rate_limited=${report.rateLimited} added=${merged.added}`);
      saveState(state);
      res.json({
        checked: report.checked,
        verified: report.verified,
        rateLimited: report.rateLimited,
        unavailable: report.unavailable,
        merged,
        summary: discoverySummary(report.sources),
      });
    } catch (error) {
      sendServiceError(res, error);
    }
  }));

  app.post('/admin/intelligence/knowledge', guard, (req, res) => {
    const parsed = knowledgeSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid knowledge document.', issues: parsed.error.issues }); return; }
    try {
      const state = loadState();
      const document = createKnowledgeDocument(state, parsed.data, actorOf(res));
      saveState(state);
      res.status(201).json({ document });
    } catch (error) { sendServiceError(res, error); }
  });

  app.get('/admin/intelligence/knowledge/search', guard, (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const state = loadState();
    res.json({ query, results: searchKnowledge(state, query) });
  });

  app.get('/admin/intelligence/skills', guard, (_req, res) => {
    const state = loadState();
    res.json({ skills: state.skillCatalog || [], evaluations: state.skillEvaluations || [] });
  });

  app.post('/admin/intelligence/skills', guard, (req, res) => {
    const parsed = skillSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid skill metadata.', issues: parsed.error.issues }); return; }
    try {
      const state = loadState();
      const skill = registerSkill(state, parsed.data, actorOf(res));
      saveState(state);
      res.status(201).json({ skill });
    } catch (error) { sendServiceError(res, error); }
  });

  app.post('/admin/intelligence/skills/:id/evaluate', guard, (req, res) => {
    try {
      const state = loadState();
      const evaluation = evaluateSkill(state, req.params.id, actorOf(res));
      saveState(state);
      res.json({ evaluation });
    } catch (error) { sendServiceError(res, error); }
  });

  app.post('/admin/intelligence/skills/:id/review', guard, (req, res) => {
    const parsed = z.object({ decision: z.enum(['approved', 'rejected']) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid review decision.' }); return; }
    try {
      const state = loadState();
      const skill = reviewSkill(state, req.params.id, parsed.data.decision, actorOf(res));
      saveState(state);
      res.json({ skill });
    } catch (error) { sendServiceError(res, error); }
  });

  app.post('/admin/intelligence/tasks', guard, asyncHandler(async (req, res) => {
    const parsed = taskSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid orchestration task.', issues: parsed.error.issues }); return; }
    try {
      const state = loadState();
      const result = await createOrchestratedTask(state, parsed.data, actorOf(res));
      saveState(state);
      res.status(201).json(result);
    } catch (error) { sendServiceError(res, error); }
  }));

  app.get('/admin/intelligence/messaging/events', guard, (_req, res) => {
    try {
      res.json({ events: listMessagingEvents() });
    } catch (error) { sendServiceError(res, error); }
  });
}
