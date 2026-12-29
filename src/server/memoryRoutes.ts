import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { loadState, saveState } from './store.ts';
import {
  createMemory,
  deleteMemory,
  listAllMemory,
  listMemory,
  MemoryError,
  memoryFacts,
  searchMemory,
} from './memoryService.ts';
import type { MemoryCategory } from './types.ts';

type AuthMiddleware = (req: Request, res: Response, next: NextFunction) => void;
type RouteHandler = (req: Request, res: Response) => Promise<void> | void;

function asyncHandler(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof MemoryError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  res.status(503).json({
    error: { code: 'memory_service_unavailable', message: error instanceof Error ? error.message.slice(0, 300) : 'Memory service unavailable.' },
  });
}

function route(handler: RouteHandler) {
  return asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      sendError(res, error);
    }
  });
}

function ownerFor(req: Request, res: Response): string {
  // A user session always wins; a client-supplied accountId is ignored for
  // non-admin callers. Admin callers may explicitly select another namespace.
  if (typeof res.locals.memoryAccountId === 'string' && res.locals.memoryAccountId) {
    return res.locals.memoryAccountId;
  }
  const supplied = req.body?.accountId ?? req.query.accountId;
  return typeof supplied === 'string' && supplied.trim() ? supplied.trim() : 'admin';
}

function actorFor(res: Response): string {
  return String(res.locals.memoryActor || res.locals.adminActor || 'admin');
}

function projectQuery(req: Request): string | null | undefined {
  const raw = req.query.projectId;
  if (raw === undefined) return undefined;
  if (raw === null || raw === '' || raw === 'null') return null;
  if (typeof raw !== 'string') throw new MemoryError(400, 'invalid_memory_scope', 'projectId must be a string.');
  return raw;
}

function payload(res: Response, entries: Parameters<typeof memoryFacts>[0]) {
  const facts = memoryFacts(entries);
  return { facts, memory: { facts } };
}

const writeSchema = z.object({
  text: z.string().max(100_000).optional(),
  content: z.string().max(100_000).optional(),
  category: z.enum(['preference', 'fact', 'rule', 'project']).optional(),
  tags: z.array(z.string().max(80)).max(20).optional(),
  projectId: z.string().max(200).nullable().optional(),
  sourceEventIds: z.array(z.string().max(200)).max(50).optional(),
  // Only an administrator may use this field; user sessions ignore it.
  accountId: z.string().max(200).optional(),
}).refine((value) => Boolean(value.text?.trim() || value.content?.trim()), {
  message: 'Memory text is required.',
});

export function registerMemoryRoutes(app: Express, requireMemoryAuth: AuthMiddleware, requireAdmin: AuthMiddleware): void {
  app.delete('/api/memory', requireMemoryAuth, route((req, res) => {
    const state = loadState();
    const accountId = ownerFor(req, res);
    const projectId = projectQuery(req);
    const entries = listMemory(state, accountId, projectId);
    let deleted = 0;
    for (const entry of entries) {
      const result = deleteMemory(state, { accountId, projectId, id: entry.id }, actorFor(res));
      deleted += result.deleted;
    }
    if (deleted > 0) saveState(state);
    res.json({ success: true, deleted, ...payload(res, listMemory(state, accountId, projectId)) });
  }));

  app.post('/api/memory/extract', requireMemoryAuth, route((req, res) => {
    if (!Array.isArray(req.body?.messages)) {
      res.status(400).json({ success: false, error: 'Input messages must be an array.' });
      return;
    }
    const messages = req.body.messages.slice(-20) as Array<{ role?: unknown; content?: unknown }>;
    const lastUserMessage = [...messages].reverse().find((message) => message.role === 'user' && typeof message.content === 'string')?.content as string || '';
    const candidates: string[] = [];
    const nameMatch = lastUserMessage.match(/(?:my name is|i am|call me|adım|ismim|benim adım)\s+([A-ZÇŞĞÜÖİa-zçşğüöı]+)/i);
    if (nameMatch?.[1]) {
      const name = nameMatch[1].trim();
      if (name.length > 1 && !['what', 'who', 'nedir', 'kim'].includes(name.toLowerCase())) candidates.push(`User's name is ${name}.`);
    }
    const technologies = ['react', 'typescript', 'node.js', 'python', 'next.js', 'angular', 'vue', 'svelte', 'docker', 'kubernetes', 'postgresql', 'mongodb', 'sqlite', 'drizzle', 'tailwind', 'css', 'html', 'fastapi', 'flask', 'django'];
    for (const technology of technologies) {
      const escaped = technology.replace('.', '\\.');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(lastUserMessage)) candidates.push(`User works with or is interested in ${technology}.`);
    }
    if (/dark mode|night mode|koyu tema/i.test(lastUserMessage)) candidates.push('User prefers dark mode UI styling.');

    const state = loadState();
    const accountId = ownerFor(req, res);
    const newlyExtracted: Array<{ text: string; timestamp: string }> = [];
    let changed = false;
    for (const content of [...new Set(candidates)]) {
      const result = createMemory(state, { accountId, content, category: 'fact' }, actorFor(res));
      if (result.created) {
        changed = true;
        newlyExtracted.push({ text: result.entry.content, timestamp: result.entry.createdAt });
      }
    }
    if (changed) saveState(state);
    const facts = memoryFacts(listMemory(state, accountId));
    res.json({ success: true, extracted: newlyExtracted, facts, memory: { facts } });
  }));

  app.get('/api/memory', requireMemoryAuth, route((req, res) => {
    const state = loadState();
    const entries = listMemory(state, ownerFor(req, res), projectQuery(req));
    res.json(payload(res, entries));
  }));

  app.post('/api/memory', requireMemoryAuth, route((req, res) => {
    const parsed = writeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'invalid_memory', message: 'Invalid memory entry.', issues: parsed.error.issues } });
      return;
    }
    const state = loadState();
    const result = createMemory(state, {
      accountId: ownerFor(req, res),
      projectId: parsed.data.projectId,
      content: parsed.data.text ?? parsed.data.content ?? '',
      category: parsed.data.category as MemoryCategory | undefined,
      tags: parsed.data.tags,
      sourceEventIds: parsed.data.sourceEventIds,
    }, actorFor(res));
    saveState(state);
    res.status(result.created ? 201 : 200).json({ entry: result.entry, created: result.created, ...payload(res, listMemory(state, result.entry.accountId, result.entry.projectId)) });
  }));

  app.post('/api/memory/remove', requireMemoryAuth, route((req, res) => {
    const schema = z.object({
      id: z.string().max(200).optional(),
      text: z.string().max(100_000).optional(),
      projectId: z.string().max(200).nullable().optional(),
      accountId: z.string().max(200).optional(),
    }).refine((value) => Boolean(value.id || value.text), { message: 'Supply a memory ID or text.' });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'invalid_memory_delete', message: 'Invalid memory deletion.' } });
      return;
    }
    const state = loadState();
    const result = deleteMemory(state, {
      accountId: ownerFor(req, res),
      projectId: parsed.data.projectId,
      id: parsed.data.id,
      text: parsed.data.text,
    }, actorFor(res));
    saveState(state);
    res.json({ deleted: result.deleted, ...payload(res, result.memory) });
  }));

  app.get('/api/memory/search', requireMemoryAuth, route((req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 5;
    const state = loadState();
    const results = searchMemory(state, {
      accountId: ownerFor(req, res),
      projectId: projectQuery(req),
      query,
      limit: Number.isFinite(limit) ? limit : 5,
    });
    res.json({ query, results: results.map((result) => ({ ...result.entry, score: result.score, snippet: result.snippet })) });
  }));

  app.get('/admin/memory', requireAdmin, route((req, res) => {
    const state = loadState();
    const accountId = typeof req.query.accountId === 'string' && req.query.accountId ? req.query.accountId : undefined;
    const entries = accountId ? listMemory(state, accountId, projectQuery(req)) : listAllMemory(state);
    res.json({ entries, ...payload(res, entries) });
  }));

  app.post('/admin/memory/:id/delete', requireAdmin, route((req, res) => {
    const state = loadState();
    const result = deleteMemory(state, {
      accountId: ownerFor(req, res),
      projectId: req.body?.projectId,
      id: req.params.id,
    }, actorFor(res));
    saveState(state);
    res.json({ deleted: result.deleted, ...payload(res, result.memory) });
  }));
}
