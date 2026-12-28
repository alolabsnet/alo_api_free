import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeLogMessage } from './security.ts';

export type LedgerWindowType =
  | 'minute'
  | 'hour'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'rolling'
  | 'lifetime'
  | 'unlimited_local';

export type LedgerResourceType =
  | 'tokens'
  | 'requests'
  | 'emails'
  | 'sms'
  | 'characters'
  | 'compute_hours'
  | 'storage_mb';

export type AccountStatus =
  | 'ACTIVE'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'EXHAUSTED'
  | 'OFFLINE'
  | 'NEEDS_KEY';

export type RotationMode =
  | 'priority'
  | 'weighted'
  | 'round_robin'
  | 'least_used'
  | 'lowest_cost'
  | 'quality'
  | 'latency'
  | 'health'
  | 'free_first'
  | 'local_first';

export interface ProviderAccount {
  id: string;
  providerId: string;
  accountLabel: string;
  credentialReference: string; // Non-secret vault reference ID only — never plaintext
  accountType: 'free_no_auth' | 'free_key' | 'local' | 'paid' | 'trial';
  status: AccountStatus;
  priority: number;
  weight: number;
  costPerUnitUsd: number | null; // null = unknown
  latencyMs: number | null;
  qualityScore: number; // 0..100
  capabilities: string[];
  cooldownUntil: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

export interface QuotaBucket {
  id: string;
  providerAccountId: string;
  resourceType: LedgerResourceType;
  limit: number | null; // null strictly means UNKNOWN (never unlimited!)
  used: number;
  reserved: number;
  remaining: number | null; // null when limit is UNKNOWN
  windowType: LedgerWindowType;
  resetTimezone: string;
  resetAt: string | null;
  expiresAt: string | null;
  lastSyncedAt: string | null;
  confidence: 'authoritative' | 'estimated' | 'UNKNOWN';
}

export interface UsageEvent {
  id: string;
  requestId: string;
  providerId: string;
  accountId: string;
  resourceId: string;
  operation: string;
  model: string;
  unitsRequested: number;
  unitsConsumed: number;
  estimatedCost: number | null;
  actualCost: number | null;
  status: 'reserved' | 'committed' | 'released' | 'auth_error' | 'rate_limited' | 'failed';
  reason: string;
  timestamp: string;
}

interface QuotaReservation {
  id: string;
  bucketId: string;
  accountId: string;
  units: number;
  createdAt: string;
}

interface LedgerSnapshot {
  accounts: ProviderAccount[];
  buckets: QuotaBucket[];
  usageEvents: UsageEvent[];
}

const DEFAULT_LEDGER_FILE = path.resolve(process.cwd(), 'data', 'quota-ledger.json');
const MAX_USAGE_EVENTS = 250;

const WINDOW_FALLBACK_MS: Record<Exclude<LedgerWindowType, 'rolling' | 'lifetime' | 'unlimited_local'>, number> = {
  minute: 60_000,
  hour: 3_600_000,
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
  monthly: 30 * 86_400_000,
};

let accounts: ProviderAccount[] = [];
let buckets: QuotaBucket[] = [];
let usageEvents: UsageEvent[] = [];
const reservations = new Map<string, QuotaReservation>();
let rrCursor = 0;

function computeRemaining(bucket: QuotaBucket): number | null {
  if (bucket.windowType === 'unlimited_local') return null;
  if (bucket.limit === null) return null; // UNKNOWN stays UNKNOWN
  return Math.max(0, bucket.limit - bucket.used - bucket.reserved);
}

function seedDefaultLedger(): void {
  const now = new Date().toISOString();
  accounts = [
    {
      id: 'acct_pollinations_free',
      providerId: 'pollinations',
      accountLabel: 'Pollinations No-Auth Pool',
      credentialReference: 'vault:no_auth_public',
      accountType: 'free_no_auth',
      status: 'ACTIVE',
      priority: 1,
      weight: 3,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 72,
      capabilities: ['chat', 'streaming', 'vision'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
    {
      id: 'acct_llm7_free',
      providerId: 'llm7',
      accountLabel: 'LLM7 No-Auth Pool',
      credentialReference: 'vault:no_auth_public',
      accountType: 'free_no_auth',
      status: 'ACTIVE',
      priority: 2,
      weight: 2,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 68,
      capabilities: ['chat', 'streaming'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
    {
      id: 'acct_aihorde_free',
      providerId: 'ai_horde',
      accountLabel: 'AI Horde Community Queue',
      credentialReference: 'vault:no_auth_public',
      accountType: 'free_no_auth',
      status: 'ACTIVE',
      priority: 3,
      weight: 1,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 65,
      capabilities: ['chat', 'coding'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
    {
      id: 'acct_openrouter_free',
      providerId: 'openrouter',
      accountLabel: 'OpenRouter :free Account',
      credentialReference: 'env:OPENROUTER_API_KEY',
      accountType: 'free_key',
      status: 'NEEDS_KEY',
      priority: 4,
      weight: 4,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 86,
      capabilities: ['chat', 'coding', 'tools', 'vision', 'streaming'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
    {
      id: 'acct_groq_free',
      providerId: 'groq',
      accountLabel: 'Groq Free Cloud Account',
      credentialReference: 'env:GROQ_API_KEY',
      accountType: 'free_key',
      status: 'NEEDS_KEY',
      priority: 2,
      weight: 4,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 84,
      capabilities: ['chat', 'coding', 'tools', 'streaming'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
    {
      id: 'acct_ollama_local',
      providerId: 'ollama',
      accountLabel: 'Local Ollama Node',
      credentialReference: 'local:127.0.0.1:11434',
      accountType: 'local',
      status: 'OFFLINE',
      priority: 1,
      weight: 5,
      costPerUnitUsd: 0,
      latencyMs: null,
      qualityScore: 78,
      capabilities: ['chat', 'coding', 'streaming', 'local'],
      cooldownUntil: null,
      createdAt: now,
      verifiedAt: null,
    },
  ];

  // Unknown upstream entitlements strictly stored as limit: null & confidence: 'UNKNOWN'
  buckets = [
    {
      id: 'bkt_pollinations_req',
      providerAccountId: 'acct_pollinations_free',
      resourceType: 'requests',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'daily',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'UNKNOWN',
    },
    {
      id: 'bkt_llm7_req',
      providerAccountId: 'acct_llm7_free',
      resourceType: 'requests',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'daily',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'UNKNOWN',
    },
    {
      id: 'bkt_aihorde_req',
      providerAccountId: 'acct_aihorde_free',
      resourceType: 'requests',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'daily',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'UNKNOWN',
    },
    {
      id: 'bkt_openrouter_req',
      providerAccountId: 'acct_openrouter_free',
      resourceType: 'requests',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'daily',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'UNKNOWN',
    },
    {
      id: 'bkt_groq_tok',
      providerAccountId: 'acct_groq_free',
      resourceType: 'tokens',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'daily',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'UNKNOWN',
    },
    {
      id: 'bkt_ollama_local',
      providerAccountId: 'acct_ollama_local',
      resourceType: 'tokens',
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
      windowType: 'unlimited_local',
      resetTimezone: 'UTC',
      resetAt: null,
      expiresAt: null,
      lastSyncedAt: null,
      confidence: 'authoritative',
    },
  ];
  usageEvents = [];
  reservations.clear();
}

export function loadQuotaLedger(filePath = DEFAULT_LEDGER_FILE): void {
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LedgerSnapshot>;
      if (Array.isArray(raw.accounts) && Array.isArray(raw.buckets)) {
        accounts = raw.accounts;
        buckets = raw.buckets.map((b) => ({
          ...b,
          reserved: 0,
          remaining: computeRemaining({ ...b, reserved: 0 }),
        }));
        usageEvents = Array.isArray(raw.usageEvents) ? raw.usageEvents.slice(0, MAX_USAGE_EVENTS) : [];
        return;
      }
    }
  } catch {
    // Fall back to clean default ledger if file unreadable
  }
  seedDefaultLedger();
}

export function saveQuotaLedger(filePath = DEFAULT_LEDGER_FILE): void {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.tmp`;
    const payload: LedgerSnapshot = {
      accounts,
      buckets,
      usageEvents: usageEvents.slice(0, MAX_USAGE_EVENTS),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    // Keep operating in-memory if filesystem write is restricted
  }
}

loadQuotaLedger();

export function resetQuotaLedgerForTests(): void {
  seedDefaultLedger();
  rrCursor = 0;
}

export function registerProviderAccount(input: {
  id?: string;
  providerId: string;
  accountLabel: string;
  credentialReference: string;
  accountType: ProviderAccount['accountType'];
  status?: AccountStatus;
  priority?: number;
  weight?: number;
  costPerUnitUsd?: number | null;
  qualityScore?: number;
  capabilities?: string[];
}): ProviderAccount {
  const acct: ProviderAccount = {
    id: input.id || `acct_${crypto.randomUUID().slice(0, 8)}`,
    providerId: input.providerId,
    accountLabel: sanitizeLogMessage(input.accountLabel),
    credentialReference: sanitizeLogMessage(input.credentialReference),
    accountType: input.accountType,
    status: input.status ?? (input.accountType === 'free_key' || input.accountType === 'paid' ? 'NEEDS_KEY' : 'ACTIVE'),
    priority: input.priority ?? 10,
    weight: Math.max(1, input.weight ?? 1),
    costPerUnitUsd: input.costPerUnitUsd ?? null,
    latencyMs: null,
    qualityScore: Math.min(100, Math.max(0, input.qualityScore ?? 70)),
    capabilities: input.capabilities ?? ['chat'],
    cooldownUntil: null,
    createdAt: new Date().toISOString(),
    verifiedAt: null,
  };
  accounts.push(acct);
  return acct;
}

export function syncDiscoveredProvider(input: {
  providerId: string;
  accountLabel: string;
  credentialReference: string;
  accountType: ProviderAccount['accountType'];
  requiresApiKey: boolean;
  hasKey: boolean;
  priority?: number;
  capabilities?: string[];
}): ProviderAccount {
  const existing = accounts.find((a) => a.providerId === input.providerId);
  if (existing) {
    existing.accountLabel = sanitizeLogMessage(input.accountLabel);
    existing.credentialReference = sanitizeLogMessage(input.credentialReference);
    existing.accountType = input.accountType;
    if (input.capabilities && input.capabilities.length > 0) {
      existing.capabilities = input.capabilities;
    }
    if (input.requiresApiKey && !input.hasKey && existing.status !== 'AUTH_ERROR') {
      existing.status = 'NEEDS_KEY';
    } else if ((!input.requiresApiKey || input.hasKey) && existing.status === 'NEEDS_KEY') {
      existing.status = 'ACTIVE';
    }
    if (!buckets.some((b) => b.providerAccountId === existing.id)) {
      registerQuotaBucket({
        id: `bkt_${existing.id}`,
        providerAccountId: existing.id,
        resourceType: input.accountType === 'local' ? 'tokens' : 'requests',
        limit: null,
        windowType: input.accountType === 'local' ? 'unlimited_local' : 'daily',
        confidence: input.accountType === 'local' ? 'authoritative' : 'UNKNOWN',
      });
    }
    return existing;
  }

  const acct = registerProviderAccount({
    id: `acct_${input.providerId}`,
    providerId: input.providerId,
    accountLabel: input.accountLabel,
    credentialReference: input.credentialReference,
    accountType: input.accountType,
    status: input.requiresApiKey && !input.hasKey ? 'NEEDS_KEY' : input.accountType === 'local' ? 'OFFLINE' : 'ACTIVE',
    priority: input.priority ?? 10,
    weight: input.accountType === 'local' ? 5 : input.accountType === 'free_no_auth' ? 3 : 2,
    costPerUnitUsd: input.accountType === 'paid' ? null : 0,
    qualityScore: input.accountType === 'local' ? 78 : input.accountType === 'free_no_auth' ? 70 : 80,
    capabilities: input.capabilities ?? ['chat', 'streaming'],
  });
  registerQuotaBucket({
    id: `bkt_${acct.id}`,
    providerAccountId: acct.id,
    resourceType: input.accountType === 'local' ? 'tokens' : 'requests',
    limit: null,
    windowType: input.accountType === 'local' ? 'unlimited_local' : 'daily',
    confidence: input.accountType === 'local' ? 'authoritative' : 'UNKNOWN',
  });
  return acct;
}

const STATIC_SEED_IDS = new Set([
  'acct_pollinations_free',
  'acct_llm7_free',
  'acct_aihorde_free',
  'acct_openrouter_free',
  'acct_groq_free',
  'acct_ollama_local',
]);

export function pruneSeedAccountsNotIn(realProviderIds: Set<string>): void {
  const removedAcctIds = new Set<string>();
  accounts = accounts.filter((a) => {
    if (STATIC_SEED_IDS.has(a.id) && !realProviderIds.has(a.providerId)) {
      removedAcctIds.add(a.id);
      return false;
    }
    return true;
  });
  if (removedAcctIds.size > 0) {
    buckets = buckets.filter((b) => !removedAcctIds.has(b.providerAccountId));
  }
}

export function registerQuotaBucket(input: {
  id?: string;
  providerAccountId: string;
  resourceType: LedgerResourceType;
  limit: number | null;
  windowType: LedgerWindowType;
  resetTimezone?: string;
  resetAt?: string | null;
  expiresAt?: string | null;
  confidence?: QuotaBucket['confidence'];
}): QuotaBucket {
  const bucket: QuotaBucket = {
    id: input.id || `bkt_${crypto.randomUUID().slice(0, 8)}`,
    providerAccountId: input.providerAccountId,
    resourceType: input.resourceType,
    limit: input.windowType === 'unlimited_local' ? null : input.limit,
    used: 0,
    reserved: 0,
    remaining: null,
    windowType: input.windowType,
    resetTimezone: input.resetTimezone || 'UTC',
    resetAt: input.resetAt ?? null,
    expiresAt: input.expiresAt ?? null,
    lastSyncedAt: input.limit !== null ? new Date().toISOString() : null,
    confidence:
      input.confidence ??
      (input.windowType === 'unlimited_local' ? 'authoritative' : input.limit === null ? 'UNKNOWN' : 'estimated'),
  };
  bucket.remaining = computeRemaining(bucket);
  buckets.push(bucket);
  return bucket;
}

function recordUsageEvent(evt: Omit<UsageEvent, 'id' | 'timestamp'>): UsageEvent {
  const record: UsageEvent = {
    ...evt,
    reason: sanitizeLogMessage(evt.reason),
    id: `uevt_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
  };
  usageEvents.unshift(record);
  if (usageEvents.length > MAX_USAGE_EVENTS) usageEvents.length = MAX_USAGE_EVENTS;
  return record;
}

/**
 * Atomic synchronous reservation (JS single-thread turn guarantees zero race overspend
 * across concurrent Promise.all callers).
 */
export function reserveQuota(
  accountId: string,
  resourceType: LedgerResourceType,
  units: number,
  requestId = `req_${crypto.randomUUID().slice(0, 8)}`
): { ok: true; reservationId: string; bucketId: string } | { ok: false; reason: string } {
  if (!Number.isFinite(units) || units < 0) {
    return { ok: false, reason: 'Invalid negative reservation amount.' };
  }
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) return { ok: false, reason: `Unknown account: ${accountId}` };
  if (acct.status === 'AUTH_ERROR') {
    return { ok: false, reason: 'Account blocked by invalid credentials (401/403).' };
  }
  if (acct.cooldownUntil && Date.now() < Date.parse(acct.cooldownUntil)) {
    return { ok: false, reason: `Account cooling down until ${acct.cooldownUntil}.` };
  }

  const bucket = buckets.find((b) => b.providerAccountId === accountId && b.resourceType === resourceType);
  if (!bucket) return { ok: false, reason: `No ${resourceType} bucket for account ${accountId}.` };

  if (bucket.expiresAt && Date.now() >= Date.parse(bucket.expiresAt)) {
    return { ok: false, reason: 'Quota bucket expired.' };
  }

  if (bucket.windowType !== 'unlimited_local' && bucket.limit !== null) {
    const avail = bucket.limit - bucket.used - bucket.reserved;
    if (avail < units) {
      return { ok: false, reason: `Insufficient remaining quota (${avail} < ${units}).` };
    }
  }

  bucket.reserved += units;
  bucket.remaining = computeRemaining(bucket);
  const reservationId = `resv_${crypto.randomUUID().slice(0, 8)}`;
  reservations.set(reservationId, {
    id: reservationId,
    bucketId: bucket.id,
    accountId,
    units,
    createdAt: new Date().toISOString(),
  });
  recordUsageEvent({
    requestId,
    providerId: acct.providerId,
    accountId: acct.id,
    resourceId: bucket.id,
    operation: 'reserve',
    model: 'pending',
    unitsRequested: units,
    unitsConsumed: 0,
    estimatedCost: null,
    actualCost: null,
    status: 'reserved',
    reason: 'Reserved capacity prior to upstream dispatch.',
  });
  return { ok: true, reservationId, bucketId: bucket.id };
}

export function commitQuotaReservation(
  reservationId: string,
  actualUnits?: number,
  meta?: { model?: string; operation?: string; actualCost?: number | null; requestId?: string }
): void {
  const resv = reservations.get(reservationId);
  if (!resv) return;
  reservations.delete(reservationId);
  const bucket = buckets.find((b) => b.id === resv.bucketId);
  const acct = accounts.find((a) => a.id === resv.accountId);
  if (!bucket) return;

  const consumed = Math.max(0, actualUnits ?? resv.units);
  bucket.reserved = Math.max(0, bucket.reserved - resv.units);
  bucket.used += consumed;
  bucket.remaining = computeRemaining(bucket);

  if (acct && bucket.windowType !== 'unlimited_local' && bucket.limit !== null && bucket.used >= bucket.limit) {
    acct.status = 'EXHAUSTED';
  }
  recordUsageEvent({
    requestId: meta?.requestId || reservationId,
    providerId: acct?.providerId || 'unknown',
    accountId: resv.accountId,
    resourceId: bucket.id,
    operation: meta?.operation || 'inference',
    model: meta?.model || 'alo-auto',
    unitsRequested: resv.units,
    unitsConsumed: consumed,
    estimatedCost: acct?.costPerUnitUsd != null ? consumed * acct.costPerUnitUsd : null,
    actualCost: meta?.actualCost ?? null,
    status: 'committed',
    reason: 'Usage committed and reconciled.',
  });
}

export function releaseQuotaReservation(reservationId: string, reason = 'Released without charge.'): void {
  const resv = reservations.get(reservationId);
  if (!resv) return;
  reservations.delete(reservationId);
  const bucket = buckets.find((b) => b.id === resv.bucketId);
  const acct = accounts.find((a) => a.id === resv.accountId);
  if (!bucket) return;
  bucket.reserved = Math.max(0, bucket.reserved - resv.units);
  bucket.remaining = computeRemaining(bucket);
  recordUsageEvent({
    requestId: reservationId,
    providerId: acct?.providerId || 'unknown',
    accountId: resv.accountId,
    resourceId: bucket.id,
    operation: 'release',
    model: 'none',
    unitsRequested: resv.units,
    unitsConsumed: 0,
    estimatedCost: 0,
    actualCost: 0,
    status: 'released',
    reason,
  });
}

/**
 * Explicitly distinguishes credential errors (401/403) from rate limits (429 Retry-After)
 * and upstream outages (5xx/network).
 */
export function recordAccountOutcome(
  accountId: string,
  httpStatus: number,
  options?: { retryAfterSeconds?: number; latencyMs?: number; errorMessage?: string }
): AccountStatus {
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error(`Unknown account: ${accountId}`);
  const now = Date.now();
  if (typeof options?.latencyMs === 'number' && Number.isFinite(options.latencyMs)) {
    acct.latencyMs = Math.max(0, Math.round(options.latencyMs));
  }

  if (httpStatus === 401 || httpStatus === 403) {
    acct.status = 'AUTH_ERROR';
    acct.cooldownUntil = null;
    recordUsageEvent({
      requestId: `auth_${crypto.randomUUID().slice(0, 6)}`,
      providerId: acct.providerId,
      accountId: acct.id,
      resourceId: 'auth',
      operation: 'health_check',
      model: 'none',
      unitsRequested: 0,
      unitsConsumed: 0,
      estimatedCost: 0,
      actualCost: 0,
      status: 'auth_error',
      reason: options?.errorMessage || `HTTP ${httpStatus}: invalid or revoked credentials (NOT quota exhaustion).`,
    });
    return acct.status;
  }

  if (httpStatus === 429) {
    const waitSec = Math.min(3600, Math.max(5, Math.round(options?.retryAfterSeconds ?? 60)));
    acct.status = 'RATE_LIMITED';
    acct.cooldownUntil = new Date(now + waitSec * 1000).toISOString();
    recordUsageEvent({
      requestId: `rl_${crypto.randomUUID().slice(0, 6)}`,
      providerId: acct.providerId,
      accountId: acct.id,
      resourceId: 'rate_limit',
      operation: 'request',
      model: 'none',
      unitsRequested: 0,
      unitsConsumed: 0,
      estimatedCost: 0,
      actualCost: 0,
      status: 'rate_limited',
      reason: `HTTP 429: honoring Retry-After cooldown of ${waitSec}s.`,
    });
    return acct.status;
  }

  if (httpStatus >= 200 && httpStatus < 300) {
    acct.status = 'ACTIVE';
    acct.cooldownUntil = null;
    acct.verifiedAt = new Date(now).toISOString();
    return acct.status;
  }

  acct.status = 'OFFLINE';
  acct.cooldownUntil = new Date(now + 30_000).toISOString();
  recordUsageEvent({
    requestId: `err_${crypto.randomUUID().slice(0, 6)}`,
    providerId: acct.providerId,
    accountId: acct.id,
    resourceId: 'availability',
    operation: 'health_check',
    model: 'none',
    unitsRequested: 0,
    unitsConsumed: 0,
    estimatedCost: 0,
    actualCost: 0,
    status: 'failed',
    reason: options?.errorMessage || `HTTP ${httpStatus}: upstream outage.`,
  });
  return acct.status;
}

/**
 * Resets expired quota windows using explicit resetAt timestamps (never blindly assuming
 * weekly === 7 calendar days when a provider supplies its own resetAt).
 */
export function resetExpiredLedgerBuckets(nowMs = Date.now()): { resetCount: number; clearedCooldowns: number } {
  let resetCount = 0;
  let clearedCooldowns = 0;

  for (const acct of accounts) {
    if (acct.cooldownUntil && nowMs >= Date.parse(acct.cooldownUntil)) {
      acct.cooldownUntil = null;
      if (acct.status === 'RATE_LIMITED' || acct.status === 'OFFLINE') {
        acct.status = 'ACTIVE';
        clearedCooldowns += 1;
      }
    }
  }

  for (const bucket of buckets) {
    if (bucket.windowType === 'unlimited_local' || bucket.windowType === 'lifetime') continue;
    if (bucket.resetAt && nowMs >= Date.parse(bucket.resetAt)) {
      bucket.used = 0;
      bucket.reserved = 0;
      bucket.remaining = computeRemaining(bucket);
      if (bucket.windowType !== 'rolling') {
        const span = WINDOW_FALLBACK_MS[bucket.windowType];
        bucket.resetAt = new Date(nowMs + span).toISOString();
      } else {
        bucket.resetAt = null;
      }
      const acct = accounts.find((a) => a.id === bucket.providerAccountId);
      if (acct && acct.status === 'EXHAUSTED') acct.status = 'ACTIVE';
      resetCount += 1;
    }
  }

  return { resetCount, clearedCooldowns };
}

export function selectBestAccountForTask(input: {
  resourceType: LedgerResourceType;
  mode: RotationMode;
  minUnits?: number;
  requiredCapabilities?: string[];
  nowMs?: number;
}): { account: ProviderAccount | null; bucket: QuotaBucket | null; rejected: Array<{ accountId: string; reason: string }> } {
  const nowMs = input.nowMs ?? Date.now();
  const minUnits = input.minUnits ?? 1;
  const reqCaps = input.requiredCapabilities ?? [];
  const rejected: Array<{ accountId: string; reason: string }> = [];
  const eligible: Array<{ acct: ProviderAccount; bkt: QuotaBucket }> = [];

  for (const acct of accounts) {
    if (acct.status === 'AUTH_ERROR') {
      rejected.push({ accountId: acct.id, reason: 'Invalid credentials (401/403).' });
      continue;
    }
    if (acct.status === 'NEEDS_KEY' || acct.status === 'OFFLINE') {
      rejected.push({ accountId: acct.id, reason: `Account status is ${acct.status}.` });
      continue;
    }
    if (acct.cooldownUntil && nowMs < Date.parse(acct.cooldownUntil)) {
      rejected.push({ accountId: acct.id, reason: `Cooling down until ${acct.cooldownUntil}.` });
      continue;
    }
    if (reqCaps.some((cap) => !acct.capabilities.includes(cap))) {
      rejected.push({ accountId: acct.id, reason: 'Incompatible with required task capabilities.' });
      continue;
    }
    const bkt = buckets.find((b) => b.providerAccountId === acct.id && b.resourceType === input.resourceType);
    if (!bkt) {
      rejected.push({ accountId: acct.id, reason: `No ${input.resourceType} bucket.` });
      continue;
    }
    if (bkt.expiresAt && nowMs >= Date.parse(bkt.expiresAt)) {
      rejected.push({ accountId: acct.id, reason: 'Bucket expired.' });
      continue;
    }
    if (bkt.windowType !== 'unlimited_local' && bkt.limit !== null) {
      const avail = bkt.limit - bkt.used - bkt.reserved;
      if (avail < minUnits) {
        rejected.push({ accountId: acct.id, reason: `Quota exhausted (${avail} remaining).` });
        continue;
      }
    }
    eligible.push({ acct, bkt });
  }

  if (eligible.length === 0) return { account: null, bucket: null, rejected };

  if (input.mode === 'round_robin') {
    const pick = eligible[rrCursor % eligible.length];
    rrCursor += 1;
    return { account: pick.acct, bucket: pick.bkt, rejected };
  }

  eligible.sort((a, b) => {
    switch (input.mode) {
      case 'local_first': {
        const la = a.acct.accountType === 'local' ? 0 : 1;
        const lb = b.acct.accountType === 'local' ? 0 : 1;
        if (la !== lb) return la - lb;
        return a.acct.priority - b.acct.priority;
      }
      case 'free_first': {
        const fa = a.acct.accountType === 'paid' ? 1 : 0;
        const fb = b.acct.accountType === 'paid' ? 1 : 0;
        if (fa !== fb) return fa - fb;
        return a.acct.priority - b.acct.priority;
      }
      case 'least_used':
        return a.bkt.used - b.bkt.used;
      case 'lowest_cost':
        return (a.acct.costPerUnitUsd ?? Number.POSITIVE_INFINITY) - (b.acct.costPerUnitUsd ?? Number.POSITIVE_INFINITY);
      case 'latency':
        return (a.acct.latencyMs ?? Number.POSITIVE_INFINITY) - (b.acct.latencyMs ?? Number.POSITIVE_INFINITY);
      case 'quality':
        return b.acct.qualityScore - a.acct.qualityScore;
      case 'weighted':
        return b.acct.weight - a.acct.weight;
      case 'health':
        return (a.acct.status === 'ACTIVE' ? 0 : 1) - (b.acct.status === 'ACTIVE' ? 0 : 1);
      case 'priority':
      default:
        return a.acct.priority - b.acct.priority;
    }
  });

  return { account: eligible[0].acct, bucket: eligible[0].bkt, rejected };
}

export function getQuotaLedgerSnapshot(): {
  accounts: ProviderAccount[];
  buckets: QuotaBucket[];
  usageEvents: UsageEvent[];
  summary: {
    totalAccounts: number;
    activeAccounts: number;
    authErrorAccounts: number;
    rateLimitedAccounts: number;
    needsKeyAccounts: number;
    unknownLimitBuckets: number;
  };
} {
  return {
    accounts: accounts.map((a) => ({ ...a })),
    buckets: buckets.map((b) => ({ ...b, remaining: computeRemaining(b) })),
    usageEvents: usageEvents.slice(0, 60),
    summary: {
      totalAccounts: accounts.length,
      activeAccounts: accounts.filter((a) => a.status === 'ACTIVE').length,
      authErrorAccounts: accounts.filter((a) => a.status === 'AUTH_ERROR').length,
      rateLimitedAccounts: accounts.filter((a) => a.status === 'RATE_LIMITED').length,
      needsKeyAccounts: accounts.filter((a) => a.status === 'NEEDS_KEY').length,
      unknownLimitBuckets: buckets.filter((b) => b.confidence === 'UNKNOWN' || (b.windowType !== 'unlimited_local' && b.limit === null)).length,
    },
  };
}
