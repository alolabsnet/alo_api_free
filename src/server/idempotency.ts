import crypto from 'node:crypto';

export interface IdempotencyEntry {
  key: string;
  scope: string;
  fingerprint: string;
  state: 'in_flight' | 'completed';
  statusCode?: number;
  contentType?: string;
  body?: unknown;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ENTRIES = 1000;

export class IdempotencyCache {
  private entries = new Map<string, IdempotencyEntry>();
  private ttlMs: number;
  private maxEntries: number;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options?.maxEntries ?? MAX_ENTRIES;
  }

  static normalizeKey(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 128) return null;
    if (!/^[a-zA-Z0-9_.:-]+$/.test(trimmed)) return null;
    return trimmed;
  }

  static computeFingerprint(method: string, path: string, body: unknown): string {
    const serialized = stableStringify(body ?? null);
    return crypto
      .createHash('sha256')
      .update(`${method.toUpperCase()}|${path}|${serialized}`)
      .digest('hex');
  }

  private compositeKey(scope: string, key: string): string {
    return `${scope}::${key}`;
  }

  private prune(now: number): void {
    for (const [k, entry] of this.entries.entries()) {
      if (entry.expiresAt <= now) {
        this.entries.delete(k);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }

  acquire(params: {
    scope: string;
    key: string;
    fingerprint: string;
    now?: number;
  }):
    | { outcome: 'proceed' }
    | { outcome: 'replay'; entry: IdempotencyEntry }
    | { outcome: 'conflict'; reason: 'payload_mismatch' | 'in_flight' } {
    const now = params.now ?? Date.now();
    this.prune(now);
    const ck = this.compositeKey(params.scope, params.key);
    const existing = this.entries.get(ck);

    if (existing && existing.expiresAt > now) {
      if (existing.fingerprint !== params.fingerprint) {
        return { outcome: 'conflict', reason: 'payload_mismatch' };
      }
      if (existing.state === 'in_flight') {
        return { outcome: 'conflict', reason: 'in_flight' };
      }
      return { outcome: 'replay', entry: existing };
    }

    this.entries.set(ck, {
      key: params.key,
      scope: params.scope,
      fingerprint: params.fingerprint,
      state: 'in_flight',
      createdAt: now,
      expiresAt: now + this.ttlMs,
    });
    return { outcome: 'proceed' };
  }

  complete(params: {
    scope: string;
    key: string;
    statusCode: number;
    body: unknown;
    contentType?: string;
    now?: number;
  }): void {
    const now = params.now ?? Date.now();
    const ck = this.compositeKey(params.scope, params.key);
    const existing = this.entries.get(ck);
    if (!existing) return;
    // Only cache non-5xx deterministic responses
    if (params.statusCode >= 500) {
      this.entries.delete(ck);
      return;
    }
    this.entries.set(ck, {
      ...existing,
      state: 'completed',
      statusCode: params.statusCode,
      contentType: params.contentType || 'application/json',
      body: params.body,
      expiresAt: now + this.ttlMs,
    });
  }

  release(scope: string, key: string): void {
    this.entries.delete(this.compositeKey(scope, key));
  }

  size(): number {
    this.prune(Date.now());
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export const gatewayIdempotencyCache = new IdempotencyCache();
