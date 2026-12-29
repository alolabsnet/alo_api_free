/**
 * Platform HTTP routes (Stage 3/5): organizations, projects, quota ledger,
 * durable jobs, approvals, tool/agent registries, integration registry,
 * AgentOS runs, and the restricted Code Agent workspace API.
 *
 * Every route requires an authenticated administrator (middleware injected
 * from server.ts so the existing admin session model is reused unchanged).
 * State mutations are persisted with saveState and audit-logged.
 */
import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { appendAudit, loadState, saveState } from './store.ts';
import { computeQuotaBalances, probeHttpEndpoint } from './platform.ts';
import { decryptCredential, encryptCredential, parseEncryptionKey } from './security.ts';
import { decryptFromBlob, encryptToBlob } from './credentialPool.ts';
import { checkProviderHealth, discoverModelsFromProvider } from './providers.ts';
import { cancelAgentRun, createAgentRun, decideApproval } from './agentOs.ts';
import { enqueueJob, kickJobProcessing, JOB_KINDS } from './jobs.ts';
import {
  ALLOWLISTED_COMMANDS,
  ensureWorkspaceDir,
  listWorkspaceFiles,
  readWorkspaceFile,
  runAllowlistedCommand,
  verifyWorkspace,
  workspaceDir,
  writeWorkspaceFile,
} from './codeAgent.ts';
import type { AllowlistedCommand } from './codeAgent.ts';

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

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function slugify(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'item';
}

const idParam = (req: Request, res: Response): string | null => {
  const id = String(req.params.id || '');
  if (!id) {
    res.status(400).json({ error: 'Missing id.' });
    return null;
  }
  return id;
};

const organizationCreateSchema = z.object({
  name: z.string().min(1).max(120),
  ownerEmail: z.string().email().optional(),
});
const organizationPatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  status: z.enum(['active', 'suspended']).optional(),
});
const projectCreateSchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(500).optional(),
  organizationId: z.string().nullable().optional(),
  workspaceId: z.string().nullable().optional(),
});
const projectPatchSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  description: z.string().max(500).optional(),
  status: z.enum(['active', 'archived']).optional(),
});
const workspaceCreateSchema = z.object({
  name: z.string().min(1).max(160),
  organizationId: z.string().nullable().optional(),
  kind: z.enum(['gateway', 'code', 'media', 'knowledge', 'signing']).optional(),
});
const quotaAdjustSchema = z.object({
  apiKeyId: z.string().min(1),
  deltaTokens: z.number().int().refine((v) => v !== 0 && Math.abs(v) <= 100_000_000, 'deltaTokens must be a non-zero integer within ±100,000,000.'),
  reason: z.string().min(1).max(300),
});
const jobCreateSchema = z.object({
  kind: z.enum(JOB_KINDS),
  payload: z.record(z.string(), z.unknown()).optional(),
});
const approvalCreateSchema = z.object({
  actionType: z.string().min(1).max(80),
  summary: z.string().min(1).max(500),
  payload: z.record(z.string(), z.unknown()).optional(),
});
const approvalDecideSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(500).optional(),
});
const toolCreateSchema = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(['builtin', 'mcp', 'http']),
  endpoint: z.string().max(500).optional(),
  requiresApproval: z.boolean().optional(),
  description: z.string().max(300).optional(),
});
const agentCreateSchema = z.object({
  name: z.string().min(1).max(120),
  modelAlias: z.string().max(80).optional(),
  toolIds: z.array(z.string()).max(50).optional(),
  requiresApproval: z.boolean().optional(),
  capabilities: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  tenantId: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,200}$/).optional(),
});
const agentPatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  modelAlias: z.string().max(80).optional(),
  toolIds: z.array(z.string()).max(50).optional(),
  requiresApproval: z.boolean().optional(),
  capabilities: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  tenantId: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,200}$/).optional(),
  status: z.enum(['active', 'disabled']).optional(),
});
const runStepSchema = z.object({
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional(),
});
const runCreateSchema = z.object({
  agentId: z.string().nullable().optional(),
  task: z.string().min(1).max(1000),
  steps: z.array(runStepSchema).min(1).max(20),
});
const integrationPatchSchema = z.object({
  endpoint: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
});
const codeWorkspaceCreateSchema = z.object({
  name: z.string().min(1).max(160),
  projectId: z.string().nullable().optional(),
});
const codeFileWriteSchema = z.object({
  path: z.string().min(1).max(500),
  content: z.string().max(1_048_576),
});
const codeRunSchema = z.object({
  command: z.enum(ALLOWLISTED_COMMANDS as unknown as [AllowlistedCommand, ...AllowlistedCommand[]]),
});

export function registerPlatformRoutes(app: Express, requireAdmin: AdminMiddleware): void {
  const guard = requireAdmin;

  app.get('/admin/platform/overview', guard, asyncHandler(async (_req, res) => {
    const state = loadState();
    const integrationsByStatus: Record<string, number> = {};
    for (const i of state.integrations) {
      integrationsByStatus[i.verificationStatus] = (integrationsByStatus[i.verificationStatus] || 0) + 1;
    }
    const balances = computeQuotaBalances(state.quotaLedger);
    let netTokens = 0;
    balances.forEach((b) => { netTokens += b.netTokens; });
    res.json({
      organizations: state.organizations.length,
      projects: state.projects.length,
      workspaces: state.workspaces.length,
      codeWorkspaces: state.codeWorkspaces.length,
      activeAgents: state.agents.filter((a) => a.status === 'active').length,
      jobs: {
        queued: state.platformJobs.filter((j) => j.status === 'queued').length,
        running: state.platformJobs.filter((j) => j.status === 'running').length,
        succeeded: state.platformJobs.filter((j) => j.status === 'succeeded').length,
        failed: state.platformJobs.filter((j) => j.status === 'failed').length,
      },
      pendingApprovals: state.approvals.filter((a) => a.status === 'pending').length,
      integrationsByStatus,
      quota: { entries: state.quotaLedger.length, trackedKeys: balances.size, netTokens },
    });
  }));

  // ---- Observability metrics (computed from the bounded in-state logs) ----
  app.get('/admin/platform/metrics', guard, asyncHandler(async (_req, res) => {
    const state = loadState();
    const logs = state.requestLogs;
    const statusClasses: Record<string, number> = { '2xx': 0, '4xx': 0, '5xx': 0, other: 0 };
    let streamed = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    const latencies: number[] = [];
    for (const log of logs) {
      const status = log.httpStatus || 0;
      if (status >= 200 && status < 300) statusClasses['2xx'] += 1;
      else if (status >= 400 && status < 500) statusClasses['4xx'] += 1;
      else if (status >= 500) statusClasses['5xx'] += 1;
      else statusClasses.other += 1;
      if (log.streamed) streamed += 1;
      inputTokens += log.inputTokens || 0;
      outputTokens += log.outputTokens || 0;
      if (typeof log.latencyMs === 'number' && log.latencyMs >= 0) latencies.push(log.latencyMs);
    }
    latencies.sort((a, b) => a - b);
    const avgLatencyMs = latencies.length ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length) : 0;
    const p95LatencyMs = latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;
    const errors = (statusClasses['4xx'] || 0) + (statusClasses['5xx'] || 0);
    res.json({
      window: {
        total: logs.length,
        newest: logs[0]?.timestamp ?? null,
        oldest: logs[logs.length - 1]?.timestamp ?? null,
      },
      statusClasses,
      errorRate: logs.length ? Number((errors / logs.length).toFixed(4)) : 0,
      streamed,
      avgLatencyMs,
      p95LatencyMs,
      tokens: { input: inputTokens, output: outputTokens },
      quotaEntries: state.quotaLedger.length,
      jobs: {
        queued: state.platformJobs.filter((j) => j.status === 'queued').length,
        running: state.platformJobs.filter((j) => j.status === 'running').length,
        failed: state.platformJobs.filter((j) => j.status === 'failed').length,
      },
      pendingApprovals: state.approvals.filter((a) => a.status === 'pending').length,
    });
  }));

  // ---- Organizations ----
  app.get('/admin/platform/organizations', guard, asyncHandler(async (_req, res) => {
    res.json({ organizations: loadState().organizations });
  }));
  app.post('/admin/platform/organizations', guard, asyncHandler(async (req, res) => {
    const parsed = organizationCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid organization.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const now = new Date().toISOString();
    const baseSlug = slugify(parsed.data.name);
    let slug = baseSlug;
    let suffix = 2;
    while (state.organizations.some((o) => o.slug === slug)) slug = `${baseSlug}-${suffix++}`;
    const record = {
      id: newId('org'), name: parsed.data.name, slug,
      ownerEmail: parsed.data.ownerEmail || '', status: 'active' as const,
      createdAt: now, updatedAt: now,
    };
    state.organizations.unshift(record);
    appendAudit(state, actorOf(res), 'organization_created', record.id, record.name);
    saveState(state);
    res.status(201).json({ organization: record });
  }));
  app.patch('/admin/platform/organizations/:id', guard, asyncHandler(async (req, res) => {
    const parsed = organizationPatchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid organization update.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    const record = state.organizations.find((o) => o.id === id);
    if (!record) { res.status(404).json({ error: 'Organization not found.' }); return; }
    if (parsed.data.name) record.name = parsed.data.name;
    if (parsed.data.status) record.status = parsed.data.status;
    record.updatedAt = new Date().toISOString();
    appendAudit(state, actorOf(res), 'organization_updated', record.id, record.name);
    saveState(state);
    res.json({ organization: record });
  }));

  // ---- Workspaces (organizational) ----
  app.get('/admin/platform/workspaces', guard, asyncHandler(async (_req, res) => {
    res.json({ workspaces: loadState().workspaces });
  }));
  app.post('/admin/platform/workspaces', guard, asyncHandler(async (req, res) => {
    const parsed = workspaceCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid workspace.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const record = {
      id: newId('wsx'), organizationId: parsed.data.organizationId ?? null,
      name: parsed.data.name, kind: parsed.data.kind ?? ('gateway' as const),
      createdAt: new Date().toISOString(),
    };
    state.workspaces.unshift(record);
    appendAudit(state, actorOf(res), 'workspace_created', record.id, record.name);
    saveState(state);
    res.status(201).json({ workspace: record });
  }));

  // ---- Projects ----
  app.get('/admin/platform/projects', guard, asyncHandler(async (req, res) => {
    const state = loadState();
    const orgId = typeof req.query.organizationId === 'string' ? req.query.organizationId : null;
    const projects = orgId ? state.projects.filter((p) => p.organizationId === orgId) : state.projects;
    res.json({ projects });
  }));
  app.post('/admin/platform/projects', guard, asyncHandler(async (req, res) => {
    const parsed = projectCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid project.', issues: parsed.error.issues }); return; }
    const state = loadState();
    if (parsed.data.organizationId && !state.organizations.some((o) => o.id === parsed.data.organizationId)) {
      res.status(400).json({ error: 'organizationId does not match a known organization.' }); return;
    }
    const now = new Date().toISOString();
    const record = {
      id: newId('proj'), organizationId: parsed.data.organizationId ?? null,
      workspaceId: parsed.data.workspaceId ?? null, name: parsed.data.name,
      description: parsed.data.description || '', status: 'active' as const,
      createdAt: now, updatedAt: now,
    };
    state.projects.unshift(record);
    appendAudit(state, actorOf(res), 'project_created', record.id, record.name);
    saveState(state);
    res.status(201).json({ project: record });
  }));
  app.patch('/admin/platform/projects/:id', guard, asyncHandler(async (req, res) => {
    const parsed = projectPatchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid project update.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    const record = state.projects.find((p) => p.id === id);
    if (!record) { res.status(404).json({ error: 'Project not found.' }); return; }
    if (parsed.data.name) record.name = parsed.data.name;
    if (parsed.data.description !== undefined) record.description = parsed.data.description;
    if (parsed.data.status) record.status = parsed.data.status;
    record.updatedAt = new Date().toISOString();
    appendAudit(state, actorOf(res), 'project_updated', record.id, record.name);
    saveState(state);
    res.json({ project: record });
  }));

  // ---- Quota ledger ----
  app.get('/admin/platform/quota', guard, asyncHandler(async (_req, res) => {
    const state = loadState();
    const balances = Array.from(computeQuotaBalances(state.quotaLedger).values())
      .sort((a, b) => b.netTokens - a.netTokens);
    res.json({ balances, entries: state.quotaLedger.slice(0, 100), totalEntries: state.quotaLedger.length });
  }));
  app.post('/admin/platform/quota/adjust', guard, asyncHandler(async (req, res) => {
    const parsed = quotaAdjustSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid quota adjustment.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const key = state.apiKeys.find((k) => k.id === parsed.data.apiKeyId);
    if (!key) { res.status(404).json({ error: 'API key not found.' }); return; }
    const entry = {
      id: newId('ql'), apiKeyId: key.id, kind: 'adjustment' as const,
      deltaTokens: parsed.data.deltaTokens, reason: parsed.data.reason,
      refType: 'admin_adjustment', refId: '', actor: actorOf(res),
      createdAt: new Date().toISOString(),
    };
    state.quotaLedger.unshift(entry);
    appendAudit(state, actorOf(res), 'quota_adjusted', key.id, `${parsed.data.deltaTokens > 0 ? '+' : ''}${parsed.data.deltaTokens} tokens: ${parsed.data.reason}`);
    saveState(state);
    const balance = computeQuotaBalances(state.quotaLedger).get(key.id) ?? null;
    res.status(201).json({ entry, balance });
  }));

  // ---- Jobs ----
  app.get('/admin/platform/jobs', guard, asyncHandler(async (req, res) => {
    const state = loadState();
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const jobs = status ? state.platformJobs.filter((j) => j.status === status) : state.platformJobs;
    res.json({ jobs: jobs.slice(0, 100) });
  }));
  app.post('/admin/platform/jobs', guard, asyncHandler(async (req, res) => {
    const parsed = jobCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid job.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const job = enqueueJob(state, parsed.data.kind, parsed.data.payload || {}, actorOf(res));
    saveState(state);
    kickJobProcessing();
    res.status(201).json({ job });
  }));

  // ---- Approvals ----
  app.get('/admin/platform/approvals', guard, asyncHandler(async (req, res) => {
    const state = loadState();
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const approvals = status ? state.approvals.filter((a) => a.status === status) : state.approvals;
    res.json({ approvals: approvals.slice(0, 100) });
  }));
  app.post('/admin/platform/approvals', guard, asyncHandler(async (req, res) => {
    const parsed = approvalCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid approval request.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const record = {
      id: newId('apr'), actionType: parsed.data.actionType, summary: parsed.data.summary,
      payload: parsed.data.payload || {}, status: 'pending' as const,
      requestedBy: actorOf(res), decidedBy: null, decisionNote: '', linkedRunId: null,
      createdAt: new Date().toISOString(), decidedAt: null,
    };
    state.approvals.unshift(record);
    appendAudit(state, actorOf(res), 'approval_requested', record.id, record.summary.slice(0, 200));
    saveState(state);
    res.status(201).json({ approval: record });
  }));
  app.post('/admin/platform/approvals/:id/decide', guard, asyncHandler(async (req, res) => {
    const parsed = approvalDecideSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid decision.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    let result;
    try {
      result = decideApproval(state, id, parsed.data.decision, actorOf(res), parsed.data.note || '');
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Decision failed.' });
      return;
    }
    if (result.runStatus === 'queued' && result.linkedRunId) {
      enqueueJob(state, 'agentos-run', { runId: result.linkedRunId }, actorOf(res));
    }
    saveState(state);
    if (result.runStatus === 'queued') kickJobProcessing();
    res.json({ result });
  }));

  // ---- Tool registry ----
  app.get('/admin/platform/tools', guard, asyncHandler(async (_req, res) => {
    res.json({ tools: loadState().tools });
  }));
  app.post('/admin/platform/tools', guard, asyncHandler(async (req, res) => {
    const parsed = toolCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid tool.', issues: parsed.error.issues }); return; }
    const state = loadState();
    if (state.tools.some((t) => t.name === parsed.data.name)) {
      res.status(409).json({ error: `A tool named "${parsed.data.name}" is already registered.` }); return;
    }
    const record = {
      id: newId('tool'), name: parsed.data.name, kind: parsed.data.kind,
      endpoint: parsed.data.endpoint || '', requiresApproval: Boolean(parsed.data.requiresApproval),
      enabled: true, description: parsed.data.description || '',
      createdAt: new Date().toISOString(),
    };
    state.tools.unshift(record);
    appendAudit(state, actorOf(res), 'tool_registered', record.id, record.name);
    saveState(state);
    res.status(201).json({ tool: record });
  }));
  app.post('/admin/platform/tools/:id/test', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    const tool = state.tools.find((t) => t.id === id);
    if (!tool) { res.status(404).json({ error: 'Tool not found.' }); return; }
    if (tool.kind === 'builtin') {
      res.json({ toolId: tool.id, reachable: true, detail: 'Built-in tool is available in-process.', checkedAt: new Date().toISOString() });
      return;
    }
    const probe = await probeHttpEndpoint(tool.endpoint);
    res.json({ toolId: tool.id, reachable: probe.status === 'reachable', detail: probe.detail, httpStatus: probe.httpStatus, checkedAt: probe.checkedAt });
  }));

  // ---- Agents ----
  app.get('/admin/platform/agents', guard, asyncHandler(async (_req, res) => {
    res.json({ agents: loadState().agents });
  }));
  app.post('/admin/platform/agents', guard, asyncHandler(async (req, res) => {
    const parsed = agentCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid agent.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const now = new Date().toISOString();
    const record = {
      id: newId('agent'), name: parsed.data.name,
      modelAlias: parsed.data.modelAlias || 'alo-auto',
      toolIds: parsed.data.toolIds || [], requiresApproval: Boolean(parsed.data.requiresApproval),
      capabilities: parsed.data.capabilities || [], tenantId: parsed.data.tenantId || 'default',
      status: 'active' as const, createdAt: now, updatedAt: now,
    };
    state.agents.unshift(record);
    appendAudit(state, actorOf(res), 'agent_created', record.id, record.name);
    saveState(state);
    res.status(201).json({ agent: record });
  }));
  app.patch('/admin/platform/agents/:id', guard, asyncHandler(async (req, res) => {
    const parsed = agentPatchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid agent update.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    const record = state.agents.find((a) => a.id === id);
    if (!record) { res.status(404).json({ error: 'Agent not found.' }); return; }
    if (parsed.data.name) record.name = parsed.data.name;
    if (parsed.data.modelAlias) record.modelAlias = parsed.data.modelAlias;
    if (parsed.data.toolIds) record.toolIds = parsed.data.toolIds;
    if (parsed.data.requiresApproval !== undefined) record.requiresApproval = parsed.data.requiresApproval;
    if (parsed.data.capabilities) record.capabilities = parsed.data.capabilities;
    if (parsed.data.tenantId) record.tenantId = parsed.data.tenantId;
    if (parsed.data.status) record.status = parsed.data.status;
    record.updatedAt = new Date().toISOString();
    appendAudit(state, actorOf(res), 'agent_updated', record.id, record.name);
    saveState(state);
    res.json({ agent: record });
  }));

  // ---- AgentOS runs ----
  app.get('/admin/platform/runs', guard, asyncHandler(async (req, res) => {
    const state = loadState();
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const runs = status ? state.agentRuns.filter((r) => r.status === status) : state.agentRuns;
    res.json({ runs: runs.slice(0, 50) });
  }));
  app.get('/admin/platform/runs/:id', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const run = loadState().agentRuns.find((r) => r.id === id);
    if (!run) { res.status(404).json({ error: 'Run not found.' }); return; }
    res.json({ run });
  }));
  app.post('/admin/platform/runs', guard, asyncHandler(async (req, res) => {
    const parsed = runCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid run.', issues: parsed.error.issues }); return; }
    const state = loadState();
    let created;
    try {
      created = createAgentRun(state, {
        agentId: parsed.data.agentId ?? null,
        task: parsed.data.task,
        steps: parsed.data.steps.map((s) => ({ tool: s.tool, args: s.args || {} })),
        actor: actorOf(res),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Run creation failed.' });
      return;
    }
    if (!created.approvalRequired) {
      enqueueJob(state, 'agentos-run', { runId: created.run.id }, actorOf(res));
    }
    saveState(state);
    if (!created.approvalRequired) kickJobProcessing();
    res.status(201).json({ run: created.run, approvalRequired: created.approvalRequired });
  }));

  app.post('/admin/platform/runs/:id/cancel', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    try {
      const run = cancelAgentRun(state, id, actorOf(res));
      saveState(state);
      res.json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cancel failed.' });
    }
  }));

  // ---- Integration registry ----
  app.get('/admin/platform/integrations', guard, asyncHandler(async (_req, res) => {
    res.json({ integrations: loadState().integrations });
  }));
  app.patch('/admin/platform/integrations/:id', guard, asyncHandler(async (req, res) => {
    const parsed = integrationPatchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid integration update.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    if (parsed.data.endpoint) {
      let url: URL;
      try { url = new URL(parsed.data.endpoint); } catch {
        res.status(400).json({ error: 'Endpoint must be a valid URL.' }); return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        res.status(400).json({ error: 'Endpoint must use http or https.' }); return;
      }
    }
    const state = loadState();
    const record = state.integrations.find((i) => i.id === id);
    if (!record) { res.status(404).json({ error: 'Integration not found.' }); return; }
    if (parsed.data.endpoint !== undefined) record.endpoint = parsed.data.endpoint;
    if (parsed.data.enabled !== undefined) record.enabled = parsed.data.enabled;
    record.updatedAt = new Date().toISOString();
    appendAudit(state, actorOf(res), 'integration_updated', record.id, `${record.name} endpoint/enabled updated (verification status unchanged: ${record.verificationStatus})`);
    saveState(state);
    res.json({ integration: record });
  }));

  // ---- Encryption-key rotation + provider finish-connect (§7/§12) ----
  app.post('/admin/security/rotate-encryption-key', guard, asyncHandler(async (req, res) => {
    const parsed = z.object({ newEncryptionKey: z.string().min(16).max(512) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid newEncryptionKey.', issues: parsed.error.issues }); return; }
    const newKey = parseEncryptionKey(parsed.data.newEncryptionKey);
    const state = loadState();
    // Work on clones: live state is swapped only after every secret decrypts
    // with the current key, so an abort changes nothing.
    const nextProviderCreds = state.providerCredentials.map((c) => ({ ...c }));
    let rotatedCredentials = 0;
    for (const rec of nextProviderCreds) {
      const plaintext = decryptCredential(rec);
      if (plaintext === null) {
        res.status(409).json({ error: `A stored provider credential for ${rec.providerId} could not be decrypted with the current key. Rotation aborted; nothing was changed.` });
        return;
      }
      const enc = encryptCredential(plaintext, newKey);
      rec.ciphertext = enc.ciphertext;
      rec.iv = enc.iv;
      rec.authTag = enc.authTag;
      rec.keyFingerprint = enc.keyFingerprint;
      rec.updatedAt = new Date().toISOString();
      rotatedCredentials += 1;
    }
    const nextPool = state.credentialPool.map((c) => ({ ...c, quota: { ...c.quota } }));
    let rotatedPoolTokens = 0;
    for (const cred of nextPool) {
      for (const field of ['encryptedAccessToken', 'encryptedRefreshToken'] as const) {
        const blob = cred[field];
        if (!blob) continue;
        const plaintext = decryptFromBlob(blob);
        if (plaintext === null) {
          res.status(409).json({ error: `A credential-pool token for "${cred.label}" could not be decrypted with the current key. Rotation aborted; nothing was changed.` });
          return;
        }
        cred[field] = encryptToBlob(plaintext, newKey);
        rotatedPoolTokens += 1;
      }
    }
    state.providerCredentials = nextProviderCreds;
    state.credentialPool = nextPool;
    appendAudit(state, actorOf(res), 'encryption_key_rotated', 'security', `Re-encrypted ${rotatedCredentials} provider credentials and ${rotatedPoolTokens} pool tokens.`);
    saveState(state);
    // Take effect immediately in this process; the operator must persist the
    // same value in the deployment environment for future restarts.
    process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = parsed.data.newEncryptionKey;
    res.json({
      rotatedCredentials,
      rotatedPoolTokens,
      warning: 'Encryption key rotated. Persist the new PROVIDER_CREDENTIAL_ENCRYPTION_KEY in your deployment environment immediately — after a restart the gateway reads the env value, and the old key no longer decrypts stored credentials.',
    });
  }));

  app.post('/admin/providers/:id/finish-connect', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const runHealth = body.healthCheck !== false;
    const runDiscover = body.discover !== false;
    const state = loadState();
    const provider = state.providers.find((p) => p.id === id);
    if (!provider) { res.status(404).json({ error: 'Provider not found.' }); return; }
    let healthStatus: string | null = null;
    if (runHealth) {
      try { await checkProviderHealth(state, provider); } catch { /* status captured from provider record below */ }
      healthStatus = provider.healthStatus;
    }
    let discoveredCount = 0;
    let registeredCount = 0;
    let message = '';
    if (runDiscover) {
      try {
        const result = await discoverModelsFromProvider(state, provider);
        const now = new Date().toISOString();
        for (const cand of result.discovered) {
          const existing = state.models.find((m) => m.id === cand.id);
          if (!existing) {
            state.models.push({ ...cand, createdAt: now, updatedAt: now });
            registeredCount += 1;
          } else {
            existing.contextWindow = cand.contextWindow;
            existing.pricing = cand.pricing;
            existing.capabilities = cand.capabilities;
            existing.lastHealthCheckAt = now;
            existing.updatedAt = now;
          }
        }
        discoveredCount = result.discovered.length;
        message = result.message;
      } catch (err) {
        message = err instanceof Error ? err.message : 'Discovery failed.';
      }
    }
    appendAudit(state, actorOf(res), 'provider_finish_connect', provider.id, `${provider.name}: health=${healthStatus ?? 'skipped'} discovered=${discoveredCount} registered=${registeredCount}`);
    saveState(state);
    res.json({ providerId: provider.id, healthStatus, discoveredCount, registeredCount, message });
  }));

  // ---- Code Agent workspaces ----
  const findCodeWorkspace = (state: ReturnType<typeof loadState>, id: string) =>
    state.codeWorkspaces.find((w) => w.id === id);

  app.post('/admin/code-agent/workspaces', guard, asyncHandler(async (req, res) => {
    const parsed = codeWorkspaceCreateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid workspace.', issues: parsed.error.issues }); return; }
    const state = loadState();
    const id = newId('ws');
    ensureWorkspaceDir(id);
    const now = new Date().toISOString();
    const record = {
      id, name: parsed.data.name, path: workspaceDir(id),
      projectId: parsed.data.projectId ?? null, status: 'active' as const,
      createdAt: now, updatedAt: now, lastVerifyAt: null, lastVerifyPassed: null,
    };
    state.codeWorkspaces.unshift(record);
    appendAudit(state, actorOf(res), 'code_workspace_created', record.id, record.name);
    saveState(state);
    res.status(201).json({ workspace: record });
  }));
  app.get('/admin/code-agent/workspaces', guard, asyncHandler(async (_req, res) => {
    res.json({ workspaces: loadState().codeWorkspaces });
  }));
  app.get('/admin/code-agent/workspaces/:id/files', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    if (!findCodeWorkspace(state, id)) { res.status(404).json({ error: 'Code workspace not found.' }); return; }
    const rel = typeof req.query.path === 'string' ? req.query.path : '';
    try {
      res.json({ workspaceId: id, files: listWorkspaceFiles(id, rel) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not list files.' });
    }
  }));
  app.get('/admin/code-agent/workspaces/:id/files/content', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    if (!findCodeWorkspace(state, id)) { res.status(404).json({ error: 'Code workspace not found.' }); return; }
    const rel = typeof req.query.path === 'string' ? req.query.path : '';
    if (!rel) { res.status(400).json({ error: 'Query parameter "path" is required.' }); return; }
    try {
      res.json({ workspaceId: id, path: rel, content: readWorkspaceFile(id, rel) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not read file.' });
    }
  }));
  app.post('/admin/code-agent/workspaces/:id/files', guard, asyncHandler(async (req, res) => {
    const parsed = codeFileWriteSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid file write.', issues: parsed.error.issues }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    if (!findCodeWorkspace(state, id)) { res.status(404).json({ error: 'Code workspace not found.' }); return; }
    try {
      const written = writeWorkspaceFile(id, parsed.data.path, parsed.data.content);
      appendAudit(state, actorOf(res), 'code_workspace_file_written', id, `${written.path} (${written.bytes} bytes)`);
      saveState(state);
      res.status(201).json({ workspaceId: id, ...written });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not write file.' });
    }
  }));
  app.post('/admin/code-agent/workspaces/:id/run', guard, asyncHandler(async (req, res) => {
    const parsed = codeRunSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Command is not on the allowlist.', allowed: ALLOWLISTED_COMMANDS }); return; }
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    if (!findCodeWorkspace(state, id)) { res.status(404).json({ error: 'Code workspace not found.' }); return; }
    const result = await runAllowlistedCommand(id, parsed.data.command);
    appendAudit(state, actorOf(res), 'code_workspace_command_run', id, `${result.command} exited ${result.exitCode}${result.timedOut ? ' (timeout)' : ''}`);
    saveState(state);
    res.json({
      result,
      note: 'Direct admin run. For approval-gated execution use AgentOS runs (tool: codeagent.run).',
    });
  }));
  app.post('/admin/code-agent/workspaces/:id/verify', guard, asyncHandler(async (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const state = loadState();
    const record = findCodeWorkspace(state, id);
    if (!record) { res.status(404).json({ error: 'Code workspace not found.' }); return; }
    const evidence = await verifyWorkspace(id);
    record.lastVerifyAt = evidence.ranAt;
    record.lastVerifyPassed = evidence.passed;
    record.updatedAt = new Date().toISOString();
    appendAudit(state, actorOf(res), evidence.passed ? 'code_workspace_verified' : 'code_workspace_verification_failed', id, `npm test + lint ${evidence.passed ? 'passed' : 'did not pass'}`);
    saveState(state);
    res.json({ evidence });
  }));
}
