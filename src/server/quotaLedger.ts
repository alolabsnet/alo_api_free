import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeLogMessage } from './security.ts';
import { quotaLedgerPersistenceEnabled, withQuotaLedgerFileLock } from './quotaLedgerLock.ts';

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
  /** Increments when a window is reset; old in-flight reservations become stale. */
  generation?: number;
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
  status: 'reserved' | 'committed' | 'released' | 'reconciled' | 'auth_error' | 'rate_limited' | 'failed';
  reason: string;
  timestamp: string;
}

interface QuotaReservation {
  id: string;
  bucketId: string;
  accountId: string;
  units: number;
  createdAt: string;
  requestId: string;
  generation: number;
  /** Reservations expire instead of leaking capacity after a crashed worker. */
  expiresAt?: string;
  /** Non-secret process identity used for diagnostics, never a credential. */
  owner?: string;
}

interface LedgerSnapshot {
  version?: 1;
  accounts: ProviderAccount[];
  buckets: QuotaBucket[];
  usageEvents: UsageEvent[];
  reservations?: QuotaReservation[];
}

function getDefaultLedgerFile(): string {
  const directory = process.env.ALO_GATEWAY_DATA_DIR?.trim() || process.env.GATEWAY_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
  return path.join(path.resolve(directory), 'quota-ledger.json');
}

const MAX_USAGE_EVENTS = 250;
const DEFAULT_RESERVATION_TTL_MS = 180_000;
let loadedLedgerFile = getDefaultLedgerFile();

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
let weightedCursor = 0;
let quotaLedgerLockDepth = 0;

/** Serialize persistent mutations and reload the latest committed snapshot. */
function withLedgerMutation<T>(callback: () => T): T {
  if (!quotaLedgerPersistenceEnabled() || quotaLedgerLockDepth > 0) return callback();
  return withQuotaLedgerFileLock(loadedLedgerFile, () => {
    quotaLedgerLockDepth += 1;
    try {
      if (fs.existsSync(loadedLedgerFile)) loadQuotaLedger(loadedLedgerFile);
      return callback();
    } finally {
      quotaLedgerLockDepth -= 1;
    }
  });
}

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

function preserveCorruptLedger(filePath: string): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const preserved = `${filePath}.corrupt-${process.pid}-${stamp}`;
  try {
    // Leave the original in place. Never replace corrupt accounting evidence
    // with a fresh seed or an atomic write.
    fs.copyFileSync(filePath, preserved, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(preserved, 0o600);
    return preserved;
  } catch {
    return null;
  }
}

function corruptLedgerError(filePath: string, reason: string): Error {
  const preserved = preserveCorruptLedger(filePath);
  return new Error(
    `Quota ledger is corrupt or unreadable; refusing to reseed it: ${reason}. ` +
      `${preserved ? `Diagnostic copy: ${preserved}. ` : ''}Original preserved at: ${filePath}`
  );
}

/** Rebuild reserved totals from live rows and expire crashed-worker holds. */
function reconcileReservationTotals(nowMs = Date.now()): void {
  for (const [id, reservation] of reservations) {
    const bucket = buckets.find((candidate) => candidate.id === reservation.bucketId);
    const expiresAt = reservation.expiresAt ? Date.parse(reservation.expiresAt) : Number.NaN;
    if (!bucket || !Number.isFinite(expiresAt) || expiresAt <= nowMs) {
      reservations.delete(id);
    }
  }
  for (const bucket of buckets) {
    bucket.reserved = [...reservations.values()]
      .filter((reservation) =>
        reservation.bucketId === bucket.id && reservation.generation === (bucket.generation ?? 0)
      )
      .reduce((sum, reservation) => sum + reservation.units, 0);
    bucket.remaining = computeRemaining(bucket);
  }
}

export function loadQuotaLedger(filePath = getDefaultLedgerFile()): void {
  const resolved = path.resolve(filePath);
  loadedLedgerFile = resolved;
  if (!fs.existsSync(resolved)) {
    seedDefaultLedger();
    return;
  }

  let raw: Partial<LedgerSnapshot>;
  try {
    raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<LedgerSnapshot>;
  } catch (error) {
    throw corruptLedgerError(resolved, error instanceof Error ? error.message : 'invalid JSON');
  }
  if (!raw || !Array.isArray(raw.accounts) || !Array.isArray(raw.buckets)) {
    throw corruptLedgerError(resolved, 'accounts and buckets must be arrays');
  }
  if (raw.reservations !== undefined && !Array.isArray(raw.reservations)) {
    throw corruptLedgerError(resolved, 'reservations must be an array when present');
  }
  if (raw.accounts.some((account) => !account || typeof account.id !== 'string' || typeof account.providerId !== 'string')) {
    throw corruptLedgerError(resolved, 'invalid account row');
  }
  if (raw.buckets.some((bucket) =>
    !bucket || typeof bucket.id !== 'string' || typeof bucket.providerAccountId !== 'string' ||
    !Number.isFinite(bucket.used) || !Number.isFinite(bucket.reserved)
  )) {
    throw corruptLedgerError(resolved, 'invalid bucket row');
  }

  const storedReserved = new Map(raw.buckets.map((bucket) => [bucket.id, Math.max(0, bucket.reserved)]));
  const nextBuckets = raw.buckets.map((bucket) => ({
    ...bucket,
    generation: Number.isFinite(bucket.generation) ? bucket.generation : 0,
    reserved: 0,
    remaining: computeRemaining({ ...bucket, reserved: 0 }),
  }));
  const nextReservations = new Map<string, QuotaReservation>();
  const now = Date.now();

  for (const candidate of raw.reservations || []) {
    if (
      !candidate || typeof candidate.id !== 'string' || typeof candidate.bucketId !== 'string' ||
      typeof candidate.accountId !== 'string' || !Number.isFinite(candidate.units) || candidate.units < 0
    ) {
      throw corruptLedgerError(resolved, 'invalid reservation row');
    }
    const bucket = nextBuckets.find((entry) => entry.id === candidate.bucketId);
    if (!bucket) throw corruptLedgerError(resolved, `reservation ${candidate.id} references a missing bucket`);
    const createdMs = Date.parse(candidate.createdAt);
    const expiresMs = candidate.expiresAt
      ? Date.parse(candidate.expiresAt)
      : Number.isFinite(createdMs) ? createdMs + DEFAULT_RESERVATION_TTL_MS : now + DEFAULT_RESERVATION_TTL_MS;
    if (!Number.isFinite(expiresMs)) throw corruptLedgerError(resolved, `reservation ${candidate.id} has an invalid expiry`);
    const generation = Number.isFinite(candidate.generation) ? candidate.generation : bucket.generation ?? 0;
    if (expiresMs > now) {
      nextReservations.set(candidate.id, {
        ...candidate,
        generation,
        expiresAt: new Date(expiresMs).toISOString(),
        owner: candidate.owner || 'recovered',
      });
    }
  }

  accounts = raw.accounts;
  buckets = nextBuckets;
  usageEvents = Array.isArray(raw.usageEvents) ? raw.usageEvents.slice(0, MAX_USAGE_EVENTS) : [];
  reservations.clear();
  for (const [id, reservation] of nextReservations) reservations.set(id, reservation);

  // Older snapshots stored only an aggregate reserved number. Keep that
  // capacity as an expiring, attributable recovery row instead of forgetting
  // in-flight work. New snapshots contain explicit rows, so this is additive.
  for (const bucket of buckets) {
    const tracked = [...reservations.values()]
      .filter((reservation) =>
        reservation.bucketId === bucket.id && reservation.generation === (bucket.generation ?? 0)
      )
      .reduce((sum, reservation) => sum + reservation.units, 0);
    const stored = storedReserved.get(bucket.id) || 0;
    if (stored > tracked) {
      const id = `recovered_${bucket.id}_${crypto.randomUUID().slice(0, 8)}`;
      reservations.set(id, {
        id,
        bucketId: bucket.id,
        accountId: bucket.providerAccountId,
        units: stored - tracked,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + DEFAULT_RESERVATION_TTL_MS).toISOString(),
        requestId: 'recovered_legacy_reservation',
        generation: bucket.generation ?? 0,
        owner: 'legacy-snapshot',
      });
    }
  }
  reconcileReservationTotals(now);
}

export function saveQuotaLedger(filePath = loadedLedgerFile): void {
  const target = path.resolve(filePath);
  loadedLedgerFile = target;
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload: LedgerSnapshot = {
    version: 1,
    accounts,
    buckets,
    usageEvents: usageEvents.slice(0, MAX_USAGE_EVENTS),
    reservations: [...reservations.values()],
  };
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(payload, null, 2), { encoding: 'utf8' });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    try {
      if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.bak`);
    } catch {
      // The atomic rename below is the commit; backup is best-effort.
    }
    fs.renameSync(tmp, target);
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* best effort */ }
    }
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort cleanup */ }
    throw new Error(`Unable to persist quota ledger: ${error instanceof Error ? error.message : 'unknown filesystem error'}`);
  }
}

function persistQuotaLedgerIfEnabled(): void {
  if (quotaLedgerPersistenceEnabled()) saveQuotaLedger(loadedLedgerFile);
}

loadQuotaLedger();

export function resetQuotaLedgerForTests(): void {
  seedDefaultLedger();
  rrCursor = 0;
  weightedCursor = 0;
}

function registerProviderAccountInMemory(input: {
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
  persistQuotaLedgerIfEnabled();
  return acct;
}

export function registerProviderAccount(
  input: Parameters<typeof registerProviderAccountInMemory>[0]
): ProviderAccount {
  return withLedgerMutation(() => registerProviderAccountInMemory(input));
}

function syncDiscoveredProviderInMemory(input: {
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
    persistQuotaLedgerIfEnabled();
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

export function syncDiscoveredProvider(
  input: Parameters<typeof syncDiscoveredProviderInMemory>[0]
): ProviderAccount {
  return withLedgerMutation(() => syncDiscoveredProviderInMemory(input));
}

const STATIC_SEED_IDS = new Set([
  'acct_pollinations_free',
  'acct_llm7_free',
  'acct_aihorde_free',
  'acct_openrouter_free',
  'acct_groq_free',
  'acct_ollama_local',
]);

function pruneSeedAccountsNotInInMemory(realProviderIds: Set<string>): void {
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
    for (const [id, reservation] of reservations) {
      if (removedAcctIds.has(reservation.accountId)) reservations.delete(id);
    }
    reconcileReservationTotals();
    persistQuotaLedgerIfEnabled();
  }
}

export function pruneSeedAccountsNotIn(realProviderIds: Set<string>): void {
  withLedgerMutation(() => pruneSeedAccountsNotInInMemory(realProviderIds));
}

function defaultResetAt(windowType: LedgerWindowType, fromMs = Date.now()): string | null {
  const span = WINDOW_FALLBACK_MS[windowType as Exclude<LedgerWindowType, 'rolling' | 'lifetime' | 'unlimited_local'>];
  return span ? new Date(fromMs + span).toISOString() : null;
}

function registerQuotaBucketInMemory(input: {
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
    resetAt: input.resetAt === undefined ? defaultResetAt(input.windowType) : input.resetAt,
    expiresAt: input.expiresAt ?? null,
    lastSyncedAt: input.limit !== null ? new Date().toISOString() : null,
    confidence:
      input.confidence ??
      (input.windowType === 'unlimited_local' ? 'authoritative' : input.limit === null ? 'UNKNOWN' : 'estimated'),
    generation: 0,
  };
  bucket.remaining = computeRemaining(bucket);
  buckets.push(bucket);
  persistQuotaLedgerIfEnabled();
  return bucket;
}

export function registerQuotaBucket(
  input: Parameters<typeof registerQuotaBucketInMemory>[0]
): QuotaBucket {
  return withLedgerMutation(() => registerQuotaBucketInMemory(input));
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
function reserveQuotaInMemory(
  accountId: string,
  resourceType: LedgerResourceType,
  units: number,
  requestId = `req_${crypto.randomUUID().slice(0, 8)}`
): { ok: true; reservationId: string; bucketId: string } | { ok: false; reason: string } {
  if (!Number.isFinite(units) || units < 0) {
    return { ok: false, reason: 'Invalid negative reservation amount.' };
  }
  reconcileReservationTotals();
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) return { ok: false, reason: `Unknown account: ${accountId}` };
  if (acct.status === 'AUTH_ERROR') {
    return { ok: false, reason: 'Account blocked by invalid credentials (401/403).' };
  }
  if (acct.status === 'NEEDS_KEY' || acct.status === 'OFFLINE' || acct.status === 'EXHAUSTED' || acct.status === 'RATE_LIMITED') {
    return { ok: false, reason: `Account is not eligible for reservation (${acct.status}).` };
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
  const createdAt = new Date().toISOString();
  reservations.set(reservationId, {
    id: reservationId,
    bucketId: bucket.id,
    accountId,
    units,
    createdAt,
    expiresAt: new Date(Date.now() + DEFAULT_RESERVATION_TTL_MS).toISOString(),
    owner: `${process.pid}`,
    requestId,
    generation: bucket.generation ?? 0,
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
  persistQuotaLedgerIfEnabled();
  return { ok: true, reservationId, bucketId: bucket.id };
}

export function reserveQuota(
  accountId: string,
  resourceType: LedgerResourceType,
  units: number,
  requestId?: string
): ReturnType<typeof reserveQuotaInMemory> {
  return withLedgerMutation(() => reserveQuotaInMemory(accountId, resourceType, units, requestId));
}

function commitQuotaReservationInMemory(
  reservationId: string,
  actualUnits?: number,
  meta?: { model?: string; operation?: string; actualCost?: number | null; requestId?: string }
): void {
  reconcileReservationTotals();
  const resv = reservations.get(reservationId);
  if (!resv) return;
  if (actualUnits !== undefined && (!Number.isFinite(actualUnits) || actualUnits < 0)) {
    throw new Error('Actual quota usage must be a finite, non-negative number.');
  }
  reservations.delete(reservationId);
  const bucket = buckets.find((b) => b.id === resv.bucketId);
  const acct = accounts.find((a) => a.id === resv.accountId);
  const consumed = actualUnits ?? resv.units;

  // A reset starts a new accounting generation. A late response from the old
  // window must never decrement the new window's reservations or add its usage
  // to it. Keep an audit event so the operator can reconcile the upstream bill.
  if (!bucket || (bucket.generation ?? 0) !== resv.generation) {
    recordUsageEvent({
      requestId: meta?.requestId || resv.requestId || reservationId,
      providerId: acct?.providerId || 'unknown',
      accountId: resv.accountId,
      resourceId: resv.bucketId,
      operation: meta?.operation || 'inference',
      model: meta?.model || 'alo-auto',
      unitsRequested: resv.units,
      unitsConsumed: consumed,
      estimatedCost: acct?.costPerUnitUsd != null ? consumed * acct.costPerUnitUsd : null,
      actualCost: meta?.actualCost ?? null,
      status: 'reconciled',
      reason: 'Late reservation belonged to an expired quota window; no new-window usage was applied.',
    });
    persistQuotaLedgerIfEnabled();
    return;
  }

  bucket.reserved = Math.max(0, bucket.reserved - resv.units);
  bucket.used += consumed;
  bucket.remaining = computeRemaining(bucket);

  if (acct && bucket.windowType !== 'unlimited_local' && bucket.limit !== null && bucket.used >= bucket.limit) {
    acct.status = 'EXHAUSTED';
  }
  recordUsageEvent({
    requestId: meta?.requestId || resv.requestId || reservationId,
    providerId: acct?.providerId || 'unknown',
    accountId: resv.accountId,
    resourceId: bucket.id,
    operation: meta?.operation || 'inference',
    model: meta?.model || 'alo-auto',
    unitsRequested: resv.units,
    unitsConsumed: consumed,
    estimatedCost: acct?.costPerUnitUsd != null ? consumed * acct.costPerUnitUsd : null,
    actualCost: meta?.actualCost ?? null,
    status: consumed > resv.units ? 'reconciled' : 'committed',
    reason: consumed > resv.units
      ? `Provider reported ${consumed - resv.units} unit(s) above the reservation; usage recorded without hiding the overage.`
      : 'Usage committed and reconciled.',
  });
  persistQuotaLedgerIfEnabled();
}

export function commitQuotaReservation(
  reservationId: string,
  actualUnits?: number,
  meta?: { model?: string; operation?: string; actualCost?: number | null; requestId?: string }
): void {
  withLedgerMutation(() => commitQuotaReservationInMemory(reservationId, actualUnits, meta));
}

function releaseQuotaReservationInMemory(reservationId: string, reason = 'Released without charge.'): void {
  reconcileReservationTotals();
  const resv = reservations.get(reservationId);
  if (!resv) return;
  reservations.delete(reservationId);
  const bucket = buckets.find((b) => b.id === resv.bucketId);
  const acct = accounts.find((a) => a.id === resv.accountId);
  if (!bucket) return;
  if ((bucket.generation ?? 0) !== resv.generation) {
    recordUsageEvent({
      requestId: resv.requestId || reservationId,
      providerId: acct?.providerId || 'unknown',
      accountId: resv.accountId,
      resourceId: bucket.id,
      operation: 'release',
      model: 'none',
      unitsRequested: resv.units,
      unitsConsumed: 0,
      estimatedCost: 0,
      actualCost: 0,
      status: 'reconciled',
      reason: 'Expired-window reservation released without touching the current window.',
    });
    persistQuotaLedgerIfEnabled();
    return;
  }
  bucket.reserved = Math.max(0, bucket.reserved - resv.units);
  bucket.remaining = computeRemaining(bucket);
  recordUsageEvent({
    requestId: resv.requestId || reservationId,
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
  persistQuotaLedgerIfEnabled();
}

export function releaseQuotaReservation(reservationId: string, reason = 'Released without charge.'): void {
  withLedgerMutation(() => releaseQuotaReservationInMemory(reservationId, reason));
}

/**
 * Explicitly distinguishes credential errors (401/403) from rate limits (429 Retry-After)
 * and upstream outages (5xx/network).
 */
function recordAccountOutcomeInMemory(
  accountId: string,
  httpStatus: number,
  options?: { retryAfterSeconds?: number; retryAt?: string; latencyMs?: number; errorMessage?: string }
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

  if (httpStatus === 402) {
    acct.status = 'EXHAUSTED';
    acct.cooldownUntil = options?.retryAt && !Number.isNaN(Date.parse(options.retryAt))
      ? new Date(options.retryAt).toISOString()
      : null;
    recordUsageEvent({
      requestId: `quota_${crypto.randomUUID().slice(0, 6)}`,
      providerId: acct.providerId,
      accountId: acct.id,
      resourceId: 'quota',
      operation: 'request',
      model: 'none',
      unitsRequested: 0,
      unitsConsumed: 0,
      estimatedCost: 0,
      actualCost: 0,
      status: 'rate_limited',
      reason: options?.errorMessage || 'HTTP 402: provider quota or payment limit exhausted.',
    });
    return acct.status;
  }

  if (httpStatus === 429) {
    const waitSec = Math.min(3600, Math.max(5, Math.round(options?.retryAfterSeconds ?? 60)));
    const retryAtMs = options?.retryAt ? Date.parse(options.retryAt) : Number.NaN;
    const cooldownMs = Number.isFinite(retryAtMs) && retryAtMs > now
      ? retryAtMs - now
      : waitSec * 1000;
    acct.status = 'RATE_LIMITED';
    acct.cooldownUntil = new Date(now + cooldownMs).toISOString();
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

  // Client-shape errors are not evidence that a credential or provider is
  // down. Keep the account routable and record the failed request instead.
  if (httpStatus >= 400 && httpStatus < 500) {
    acct.cooldownUntil = null;
    recordUsageEvent({
      requestId: `client_${crypto.randomUUID().slice(0, 6)}`,
      providerId: acct.providerId,
      accountId: acct.id,
      resourceId: 'request',
      operation: 'request',
      model: 'none',
      unitsRequested: 0,
      unitsConsumed: 0,
      estimatedCost: 0,
      actualCost: 0,
      status: 'failed',
      reason: options?.errorMessage || `HTTP ${httpStatus}: request rejected by the provider; account health unchanged.`,
    });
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

export function recordAccountOutcome(
  accountId: string,
  httpStatus: number,
  options?: { retryAfterSeconds?: number; retryAt?: string; latencyMs?: number; errorMessage?: string }
): AccountStatus {
  return withLedgerMutation(() => {
    const status = recordAccountOutcomeInMemory(accountId, httpStatus, options);
    persistQuotaLedgerIfEnabled();
    return status;
  });
}

/**
 * Resets expired quota windows using explicit resetAt timestamps (never blindly assuming
 * weekly === 7 calendar days when a provider supplies its own resetAt).
 */
function resetExpiredLedgerBucketsInMemory(nowMs = Date.now()): { resetCount: number; clearedCooldowns: number } {
  reconcileReservationTotals(nowMs);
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
    const resetAtMs = bucket.resetAt ? Date.parse(bucket.resetAt) : Number.NaN;
    if (!Number.isFinite(resetAtMs) || nowMs < resetAtMs) continue;

    bucket.generation = (bucket.generation ?? 0) + 1;
    bucket.used = 0;
    bucket.reserved = 0;
    bucket.remaining = computeRemaining(bucket);
    if (bucket.windowType !== 'rolling') {
      const span = WINDOW_FALLBACK_MS[bucket.windowType as Exclude<LedgerWindowType, 'rolling' | 'lifetime' | 'unlimited_local'>];
      if (span) {
        // Advance from the provider/previous boundary, not from the sweep
        // time, so repeated ticks cannot drift the normalized window.
        const periods = Math.max(1, Math.floor((nowMs - resetAtMs) / span) + 1);
        bucket.resetAt = new Date(resetAtMs + periods * span).toISOString();
      } else {
        bucket.resetAt = null;
      }
    } else {
      bucket.resetAt = null;
    }
    const acct = accounts.find((a) => a.id === bucket.providerAccountId);
    if (acct && acct.status === 'EXHAUSTED') acct.status = 'ACTIVE';
    resetCount += 1;
  }

  reconcileReservationTotals(nowMs);
  persistQuotaLedgerIfEnabled();
  return { resetCount, clearedCooldowns };
}

export function resetExpiredLedgerBuckets(nowMs = Date.now()): { resetCount: number; clearedCooldowns: number } {
  return withLedgerMutation(() => resetExpiredLedgerBucketsInMemory(nowMs));
}

function selectBestAccountForTaskInMemory(input: {
  resourceType: LedgerResourceType;
  mode: RotationMode;
  minUnits?: number;
  requiredCapabilities?: string[];
  nowMs?: number;
}): { account: ProviderAccount | null; bucket: QuotaBucket | null; rejected: Array<{ accountId: string; reason: string }> } {
  reconcileReservationTotals();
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
    if (acct.status === 'NEEDS_KEY' || acct.status === 'OFFLINE' || acct.status === 'EXHAUSTED' || acct.status === 'RATE_LIMITED') {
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

  if (input.mode === 'weighted') {
    const weighted = eligible.map((entry) => ({
      ...entry,
      weight: Math.max(1, Math.round(entry.acct.weight || 1)),
    }));
    const totalWeight = weighted.reduce((sum, entry) => sum + entry.weight, 0);
    const tick = totalWeight > 0 ? weightedCursor % totalWeight : 0;
    weightedCursor = totalWeight > 0 ? (weightedCursor + 1) % totalWeight : 0;
    let cumulative = 0;
    const pick = weighted.find((entry) => {
      cumulative += entry.weight;
      return tick < cumulative;
    }) || weighted[0];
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

export function selectBestAccountForTask(
  input: Parameters<typeof selectBestAccountForTaskInMemory>[0]
): ReturnType<typeof selectBestAccountForTaskInMemory> {
  return withLedgerMutation(() => {
    const result = selectBestAccountForTaskInMemory(input);
    persistQuotaLedgerIfEnabled();
    return result;
  });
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
  // Atomic rename makes this a safe read without taking the mutation lock.
  // Reload so a snapshot in one process observes another process's commit.
  if (quotaLedgerPersistenceEnabled() && quotaLedgerLockDepth === 0 && fs.existsSync(loadedLedgerFile)) {
    loadQuotaLedger(loadedLedgerFile);
  }
  reconcileReservationTotals();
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
