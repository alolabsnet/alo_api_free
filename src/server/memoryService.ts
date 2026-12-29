import crypto from 'node:crypto';
import { redactSecretsInText } from '../core/security/redact.ts';
import { appendAudit } from './store.ts';
import type { GatewayDatabaseState, MemoryCategory, MemoryEntryRecord } from './types.ts';

const MAX_MEMORY_ENTRIES_PER_ACCOUNT = 500;
const MAX_MEMORY_CONTENT = 100_000;
const CATEGORIES = new Set<MemoryCategory>(['preference', 'fact', 'rule', 'project']);

export class MemoryError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'MemoryError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function timestamp(): string {
  return new Date().toISOString();
}

function cleanIdentifier(value: unknown, label: string, optional = false): string | null {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new MemoryError(400, 'invalid_memory_scope', `${label} is required.`);
  }
  if (typeof value !== 'string') throw new MemoryError(400, 'invalid_memory_scope', `${label} must be a string.`);
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > 200 || !/^[A-Za-z0-9_.:-]+$/.test(cleaned)) {
    throw new MemoryError(400, 'invalid_memory_scope', `${label} contains unsupported characters.`);
  }
  return cleaned;
}

function ensureSensitiveMaterialFree(value: string, label: string): void {
  const privateKey = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i.test(value);
  const credentialAssignment = /(?:api[_-]?key|access[_-]?token|secret|password|authorization)\s*[:=]\s*\S+/i.test(value);
  if (privateKey || credentialAssignment || redactSecretsInText(value) !== value) {
    throw new MemoryError(400, 'sensitive_memory_rejected', `${label} must not contain credentials or private key material.`);
  }
}

function normalizeTags(tags: unknown): string[] {
  if (tags === undefined) return [];
  if (!Array.isArray(tags)) throw new MemoryError(400, 'invalid_memory_tags', 'Memory tags must be an array.');
  const cleaned = tags.map((tag) => typeof tag === 'string' ? tag.trim().toLowerCase() : '');
  if (cleaned.some((tag) => !tag || tag.length > 80)) {
    throw new MemoryError(400, 'invalid_memory_tags', 'Memory tags must be non-empty and at most 80 characters.');
  }
  return [...new Set(cleaned)].slice(0, 20);
}

function normalizeSourceEventIds(sourceEventIds: unknown): string[] {
  if (sourceEventIds === undefined) return [];
  if (!Array.isArray(sourceEventIds) || sourceEventIds.length > 50 ||
      sourceEventIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(id))) {
    throw new MemoryError(400, 'invalid_memory_provenance', 'Memory provenance must contain at most 50 safe event IDs.');
  }
  return [...new Set(sourceEventIds as string[])];
}

function entriesFor(state: GatewayDatabaseState): MemoryEntryRecord[] {
  state.memoryEntries ||= [];
  return state.memoryEntries;
}

export function listMemory(
  state: GatewayDatabaseState,
  accountId: string,
  projectId?: string | null,
): MemoryEntryRecord[] {
  const owner = cleanIdentifier(accountId, 'Account');
  return entriesFor(state)
    .filter((entry) => entry.accountId === owner && (projectId === undefined || entry.projectId === projectId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listAllMemory(state: GatewayDatabaseState): MemoryEntryRecord[] {
  return [...entriesFor(state)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createMemory(
  state: GatewayDatabaseState,
  input: {
    accountId: string;
    projectId?: string | null;
    content: string;
    category?: MemoryCategory;
    tags?: unknown;
    sourceEventIds?: unknown;
  },
  actor: string,
): { entry: MemoryEntryRecord; created: boolean } {
  const accountId = cleanIdentifier(input.accountId, 'Account')!;
  const projectId = cleanIdentifier(input.projectId, 'Project', true);
  if (typeof input.content !== 'string' || !input.content.trim() || input.content.length > MAX_MEMORY_CONTENT) {
    throw new MemoryError(400, 'invalid_memory_content', `Memory content is required and must be at most ${MAX_MEMORY_CONTENT} characters.`);
  }
  const content = input.content.trim();
  ensureSensitiveMaterialFree(content, 'Memory content');
  const category = input.category || 'fact';
  if (!CATEGORIES.has(category)) throw new MemoryError(400, 'invalid_memory_category', 'Unknown memory category.');
  const tags = normalizeTags(input.tags);
  for (const tag of tags) ensureSensitiveMaterialFree(tag, 'Memory tag');
  const sourceEventIds = normalizeSourceEventIds(input.sourceEventIds);
  const entries = entriesFor(state);
  const existing = entries.find((entry) =>
    entry.accountId === accountId && entry.projectId === projectId &&
    entry.category === category && entry.content === content
  );
  if (existing) return { entry: existing, created: false };

  const owned = entries.filter((entry) => entry.accountId === accountId);
  if (owned.length >= MAX_MEMORY_ENTRIES_PER_ACCOUNT) {
    throw new MemoryError(429, 'memory_retention_limit', 'This account has reached its memory retention limit; delete an entry before adding another.');
  }
  const now = timestamp();
  const entry: MemoryEntryRecord = {
    id: `mem_${crypto.randomUUID().slice(0, 12)}`,
    accountId,
    projectId,
    category,
    content,
    tags,
    sourceEventIds,
    createdAt: now,
    updatedAt: now,
  };
  entries.unshift(entry);
  appendAudit(state, actor, 'memory_created', entry.id, `account=${accountId} project=${projectId || 'global'} category=${category}`);
  return { entry, created: true };
}

export function deleteMemory(
  state: GatewayDatabaseState,
  input: { accountId: string; projectId?: string | null; id?: string; text?: string },
  actor: string,
): { deleted: number; memory: MemoryEntryRecord[] } {
  const accountId = cleanIdentifier(input.accountId, 'Account')!;
  const projectId = input.projectId === undefined ? undefined : cleanIdentifier(input.projectId, 'Project', true);
  const hasId = typeof input.id === 'string' && input.id.trim().length > 0;
  const hasText = typeof input.text === 'string' && input.text.trim().length > 0;
  if (hasId === hasText) throw new MemoryError(400, 'invalid_memory_delete', 'Supply exactly one memory ID or text value.');
  const entries = entriesFor(state);
  const matches = entries.filter((entry) =>
    entry.accountId === accountId && (projectId === undefined || entry.projectId === projectId) &&
    (hasId ? entry.id === input.id : entry.content === input.text)
  );
  if (matches.length === 0) throw new MemoryError(404, 'memory_not_found', 'Memory entry not found in this account scope.');
  const ids = new Set(matches.map((entry) => entry.id));
  state.memoryEntries = entries.filter((entry) => !ids.has(entry.id));
  for (const entry of matches) appendAudit(state, actor, 'memory_deleted', entry.id, `account=${accountId} project=${projectId || 'global'}`);
  return { deleted: matches.length, memory: listMemory(state, accountId, projectId) };
}

export interface MemorySearchResult {
  entry: MemoryEntryRecord;
  score: number;
  snippet: string;
}

function terms(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9_]{2,}/g) || [];
}

function termMatches(candidate: string, query: string): boolean {
  return candidate === query || (query.length >= 4 && candidate.startsWith(query)) || (candidate.length >= 4 && query.startsWith(candidate));
}

/** Deterministic local retrieval over the caller's own persisted memory only. */
export function searchMemory(
  state: GatewayDatabaseState,
  input: { accountId: string; projectId?: string | null; query: string; limit?: number },
): MemorySearchResult[] {
  const accountId = cleanIdentifier(input.accountId, 'Account')!;
  const projectId = input.projectId === undefined ? undefined : cleanIdentifier(input.projectId, 'Project', true);
  const queryTerms = [...new Set(terms(input.query || ''))];
  if (!queryTerms.length) return [];
  const limit = Math.max(1, Math.min(20, Math.floor(input.limit || 5)));
  return listMemory(state, accountId, projectId)
    .map((entry) => {
      const contentTerms = terms(entry.content);
      let score = 0;
      for (const term of queryTerms) {
        score += contentTerms.filter((candidate) => termMatches(candidate, term)).length;
        if (entry.tags.some((tag) => termMatches(tag, term))) score += 3;
      }
      const lower = entry.content.toLowerCase();
      const first = queryTerms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
      return {
        entry,
        score,
        snippet: entry.content.slice(Math.max(0, first - 80), Math.min(entry.content.length, first + 240)),
      };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.createdAt.localeCompare(b.entry.createdAt))
    .slice(0, limit);
}

/** Shape used by the existing browser memory widgets. */
export function memoryFacts(entries: MemoryEntryRecord[]): Array<{
  id: string; text: string; timestamp: string; tags: string[]; category: MemoryCategory;
}> {
  return entries.map((entry) => ({
    id: entry.id,
    text: entry.content,
    timestamp: entry.createdAt,
    tags: entry.tags,
    category: entry.category,
  }));
}
