/**
 * Account guard — in-process rate limiting and quota reservations for provider
 * accounts.
 *
 * Two independent guards protect a free-tier credential from being overrun:
 *
 * 1. RPM window: a 60-second sliding window per account. It is checked before a
 *    request is dispatched and consumed only when the request is actually sent,
 *    so a burst cannot exceed the account's configured RPM.
 * 2. Token reservation: an in-flight estimate is added on top of completed
 *    usage, so concurrent requests cannot all pass the "remaining quota" check
 *    and overspend a known daily token quota. Reservations are released when
 *    the request ends and expire on their own (TTL) if a request dies.
 *
 * Both are intentionally process-local, like reserveAloKeyCapacity(): a
 * reservation represents in-flight work, and after a restart nothing is in
 * flight. See docs/operations/SCALABILITY.md (single-process limitation).
 */
import type { RotationReasonCode } from "../../types";

const WINDOW_MS = 60_000;
const DEFAULT_RESERVATION_TTL_MS = 180_000;
const MAX_WINDOWS = 5_000;

/**
 * Operator kill-switches for the two account guards. Both default ON: the
 * guards are correctness protections, not experiments, but every new automatic
 * behaviour stays individually controllable.
 */
export function accountGuardFlags(env: NodeJS.ProcessEnv = process.env): {
  rpmGuard: boolean;
  quotaReservation: boolean;
} {
  const read = (raw: string | undefined, fallback: boolean): boolean => {
    if (raw === undefined || raw.trim() === "") return fallback;
    const value = raw.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(value)) return true;
    if (["0", "false", "no", "off"].includes(value)) return false;
    return fallback;
  };
  return {
    rpmGuard: read(env.ALO_ACCOUNT_RPM_GUARD_ENABLED, true),
    quotaReservation: read(env.ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED, true)
  };
}

export interface AccountRateLimitDecision {
  allowed: boolean;
  /** Configured limit (0 = unknown / not enforced). */
  limit: number;
  /** Requests observed in the current window. */
  used: number;
  /** How long until capacity is expected to free up. */
  retryAfterMs?: number;
}

const rateWindows = new Map<string, number[]>();

function normalizeLimit(limit: number | undefined): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function pruneWindow(timestamps: number[], now: number): number[] {
  const cutoff = now - WINDOW_MS;
  let idx = 0;
  while (idx < timestamps.length && timestamps[idx] <= cutoff) idx += 1;
  return idx > 0 ? timestamps.slice(idx) : timestamps;
}

function boundWindows(): void {
  if (rateWindows.size <= MAX_WINDOWS) return;
  // Drop the least recently touched accounts; a Map preserves insertion order.
  const excess = rateWindows.size - MAX_WINDOWS;
  let removed = 0;
  for (const key of rateWindows.keys()) {
    rateWindows.delete(key);
    removed += 1;
    if (removed >= excess) break;
  }
}

/**
 * Read-only view: would a request be allowed? Never consumes a slot. Used by
 * candidate selection so an account that just hit its RPM is skipped without
 * spending another attempt against it.
 */
export function peekAccountRateLimit(
  accountId: string,
  rpmLimit: number | undefined,
  now = Date.now()
): AccountRateLimitDecision {
  const limit = normalizeLimit(rpmLimit);
  if (!accountId || limit === 0) return { allowed: true, limit: 0, used: 0 };

  const window = pruneWindow(rateWindows.get(accountId) || [], now);
  rateWindows.set(accountId, window);
  const used = window.length;
  if (used < limit) return { allowed: true, limit, used };

  const oldest = window[0] ?? now;
  return {
    allowed: false,
    limit,
    used,
    retryAfterMs: Math.max(0, oldest + WINDOW_MS - now)
  };
}

/** Raw count of timestamps in this process's window (diagnostics/combined views). */
export function getLocalRateWindowUsed(accountId: string, now = Date.now()): number {
  if (!accountId) return 0;
  return pruneWindow(rateWindows.get(accountId) || [], now).length;
}

/**
 * Consumes one request slot when capacity exists. Call this immediately before
 * dispatching, never at candidate-listing time (peek is for that).
 */
export function consumeAccountRateLimit(
  accountId: string,
  rpmLimit: number | undefined,
  now = Date.now()
): AccountRateLimitDecision {
  const decision = peekAccountRateLimit(accountId, rpmLimit, now);
  if (!decision.allowed || decision.limit === 0) return decision;

  const window = rateWindows.get(accountId) || [];
  window.push(now);
  rateWindows.set(accountId, window);
  boundWindows();
  return { ...decision, used: window.length };
}

export type AccountQuotaKind = "local" | "keyless" | "hosted";

/**
 * Unknown hosted token limits fail closed in production. Local/keyless targets
 * and an explicit compatibility override remain available for migrations.
 * This policy does not change the separate, optional RPM guard semantics.
 */
export function failClosedUnknownQuotaPolicy(
  input: { accountType?: AccountQuotaKind; failClosedUnknownQuota?: boolean },
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (input.failClosedUnknownQuota !== undefined) return input.failClosedUnknownQuota;
  if (input.accountType === "local" || input.accountType === "keyless") return false;
  const raw = env.ALO_FAIL_CLOSED_UNKNOWN_QUOTA?.trim().toLowerCase();
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") return true;
  if (raw === "0" || raw === "false" || raw === "no" || raw === "off") return false;
  return env.NODE_ENV === "production";
}

export interface AccountQuotaReservationInput {
  accountId: string;
  /** Conservative estimate of tokens the request may consume. */
  estimatedTokens: number;
  /** Known daily token quota; zero means that the provider limit is unknown. */
  dailyTokenQuota: number;
  accountType?: AccountQuotaKind;
  /** Explicit per-call override for the unknown-limit policy. */
  failClosedUnknownQuota?: boolean;
  /** Tokens already consumed today (rolled to the current UTC day by the caller). */
  usedTokensToday: number;
  /**
   * Authoritative read of completed usage, evaluated at reservation time.
   *
   * The caller reads the account from a snapshot taken before dispatch, so by
   * the time a late attempt reserves, other attempts may already have committed
   * tokens and the stale `usedTokensToday` would under-count them. A getter that
   * re-reads the committed counter closes that race. Falls back to
   * `usedTokensToday` when absent or when the getter throws.
   */
  committedTokens?: () => number;
  now?: number;
  ttlMs?: number;
}

export interface AccountQuotaReservation {
  ok: boolean;
  limit: number;
  committed: number;
  reserved: number;
  statusCode?: number;
  reasonCode?: RotationReasonCode;
  error?: string;
  /** Idempotent. Always present when ok, safe to call for a rejected reservation. */
  release: () => void;
}

interface ReservationEntry {
  id: string;
  tokens: number;
  expiresAt: number;
}

const reservations = new Map<string, ReservationEntry[]>();
let nextReservationId = 1;

function pruneReservations(accountId: string, now: number): ReservationEntry[] {
  const entries = reservations.get(accountId);
  if (!entries) return [];
  const live = entries.filter((e) => e.expiresAt > now);
  if (live.length === 0) reservations.delete(accountId);
  else reservations.set(accountId, live);
  return live;
}

/** Tokens currently held by in-flight requests for this account. */
export function getReservedAccountTokens(accountId: string, now = Date.now()): number {
  return pruneReservations(accountId, now).reduce((sum, e) => sum + e.tokens, 0);
}

/**
 * Atomically admits (or rejects) an estimated token spend for an account.
 * The check and the insert happen in one synchronous block, so two concurrent
 * requests in this process cannot both pass when only one fits.
 */
export function reserveAccountTokens(input: AccountQuotaReservationInput): AccountQuotaReservation {
  const now = input.now ?? Date.now();
  const limit = normalizeLimit(input.dailyTokenQuota);
  const estimated = Math.max(0, Math.ceil(Number(input.estimatedTokens) || 0));
  let committedRaw = Number(input.usedTokensToday) || 0;
  if (input.committedTokens) {
    try {
      committedRaw = Number(input.committedTokens());
    } catch {
      // A read failure must not silently admit the request against stale
      // numbers; keep the caller-provided value (fail safe, not open).
    }
  }
  const committed = Math.max(0, committedRaw);
  const noopRelease = () => undefined;

  if (!input.accountId) {
    return { ok: true, limit: 0, committed, reserved: 0, release: noopRelease };
  }
  if (limit === 0) {
    if (failClosedUnknownQuotaPolicy(input)) {
      return {
        ok: false,
        limit: 0,
        committed,
        reserved: 0,
        statusCode: 429,
        reasonCode: "quota_exhausted",
        error: "Daily token quota is unknown; the request was rejected rather than risking unbounded provider usage.",
        release: noopRelease
      };
    }
    // Compatibility mode: no quota is claimed, so no reservation is fabricated.
    return { ok: true, limit: 0, committed, reserved: 0, release: noopRelease };
  }

  const live = pruneReservations(input.accountId, now);
  const reserved = live.reduce((sum, e) => sum + e.tokens, 0);

  if (committed + reserved + estimated > limit) {
    return {
      ok: false,
      limit,
      committed,
      reserved,
      statusCode: 429,
      reasonCode: "quota_exhausted",
      error: `Daily token quota for this provider account would be exceeded by completed, in-flight and requested usage (${committed} used + ${reserved} reserved + ${estimated} requested > ${limit}).`,
      release: noopRelease
    };
  }

  const entry: ReservationEntry = {
    id: `res-${nextReservationId++}`,
    tokens: estimated,
    expiresAt: now + Math.max(1_000, input.ttlMs ?? DEFAULT_RESERVATION_TTL_MS)
  };
  reservations.set(input.accountId, [...live, entry]);

  let released = false;
  return {
    ok: true,
    limit,
    committed,
    reserved: reserved + estimated,
    release: () => {
      if (released) return;
      released = true;
      const current = reservations.get(input.accountId);
      if (!current) return;
      const next = current.filter((e) => e.id !== entry.id);
      if (next.length === 0) reservations.delete(input.accountId);
      else reservations.set(input.accountId, next);
    }
  };
}

/** Diagnostic/test view of outstanding account reservations (no secrets). */
export function getOutstandingAccountReservations(): Record<string, number> {
  const now = Date.now();
  const out: Record<string, number> = {};
  for (const accountId of reservations.keys()) {
    const tokens = getReservedAccountTokens(accountId, now);
    out[accountId] = tokens;
  }
  return out;
}

/**
 * Clears all in-process guard state. Only for tests, or for an operator who has
 * just changed an account's limits and wants the new limits to apply at once.
 */
export function resetAccountGuardState(): void {
  rateWindows.clear();
  reservations.clear();
}
