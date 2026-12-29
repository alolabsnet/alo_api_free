/**
 * Guard dispatch layer.
 *
 * Request-time checks must be authoritative across processes, while candidate
 * selection and dashboard telemetry need a cheap, synchronous view. This module
 * is the single entry point the engine and store use:
 *
 *  - `durableGuardsMode()` chooses the backend (`durable` by default);
 *  - reservation/RPM *consumption* is async and, in durable mode, coordinated
 *    through the cross-process file lock;
 *  - *peeks* combine the in-process view with the persisted view (max of both),
 *    so a dashboard never under-reports what another process is doing.
 *
 * The legacy in-process guard stays in `accountGuard.ts` and remains the
 * backend when `ALO_ACCOUNT_GUARD_STORE=process` (used for comparison tests and
 * as an operator escape hatch).
 */
import {
  consumeAccountRateLimit,
  getLocalRateWindowUsed,
  getReservedAccountTokens,
  reserveAccountTokens,
  type AccountQuotaReservation
} from "./accountGuard";
import {
  consumeAccountRateLimitDurable,
  durableGuardsMode,
  peekReservedTokensDurable,
  peekRpmUsedDurable,
  reserveAccountTokensDurable,
  type DurableRateDecision,
  type DurableReservationInput,
  type DurableReservationResult
} from "./durableGuards";
import type { RotationReasonCode } from "../../types";

export interface SharedReservation {
  ok: boolean;
  limit: number;
  committed: number;
  reserved: number;
  statusCode?: number;
  reasonCode?: RotationReasonCode;
  error?: string;
  /** Async cleanup. Always present and idempotent. */
  release: () => Promise<void>;
}

export interface SharedRateDecision {
  allowed: boolean;
  limit: number;
  used: number;
  retryAfterMs?: number;
}

function fromLocal(reservation: AccountQuotaReservation): SharedReservation {
  return {
    ok: reservation.ok,
    limit: reservation.limit,
    committed: reservation.committed,
    reserved: reservation.reserved,
    statusCode: reservation.statusCode,
    reasonCode: reservation.reasonCode,
    error: reservation.error,
    release: async () => reservation.release()
  };
}

function fromDurable(reservation: DurableReservationResult): SharedReservation {
  return {
    ok: reservation.ok,
    limit: reservation.limit,
    committed: reservation.committed,
    reserved: reservation.reserved,
    statusCode: reservation.statusCode,
    reasonCode: reservation.reasonCode,
    error: reservation.error,
    release: () => reservation.release()
  };
}

/** Reserves quota with the configured backend. Never throws for lock failures. */
export async function reserveAccountTokensShared(input: DurableReservationInput): Promise<SharedReservation> {
  if (durableGuardsMode() === "process") {
    return fromLocal(
      reserveAccountTokens({
        accountId: input.accountId,
        estimatedTokens: input.estimatedTokens,
        dailyTokenQuota: input.dailyTokenQuota,
        accountType: input.accountType,
        failClosedUnknownQuota: input.failClosedUnknownQuota,
        usedTokensToday: input.usedTokensToday,
        committedTokens: input.committedTokens,
        ttlMs: input.ttlMs,
        now: input.now
      })
    );
  }
  return fromDurable(await reserveAccountTokensDurable(input));
}

/** Consumes one RPM slot with the configured backend. */
export async function consumeAccountRateLimitShared(
  accountId: string,
  rpmLimit: number | undefined,
  now = Date.now()
): Promise<SharedRateDecision> {
  if (!accountId) return { allowed: true, limit: 0, used: 0 };
  if (durableGuardsMode() === "process") {
    const decision = consumeAccountRateLimit(accountId, rpmLimit, now);
    return {
      allowed: decision.allowed,
      limit: decision.limit,
      used: decision.used,
      retryAfterMs: decision.retryAfterMs
    };
  }
  const decision: DurableRateDecision = await consumeAccountRateLimitDurable(accountId, rpmLimit, now);
  return decision;
}

/** Synchronous combined view used by candidate selection and the dashboard. */
export function peekReservedTokensShared(accountId: string, now = Date.now()): number {
  const local = getReservedAccountTokens(accountId, now);
  const durable = durableGuardsMode() === "durable" ? peekReservedTokensDurable(accountId, now) : 0;
  return Math.max(local, durable);
}

/** Synchronous combined RPM view (the larger of the two observations). */
export function peekRpmUsedShared(accountId: string, now = Date.now()): number {
  const durable = durableGuardsMode() === "durable" ? peekRpmUsedDurable(accountId, now) : 0;
  const local = getLocalRateWindowUsed(accountId, now);
  return Math.max(local, durable);
}

/**
 * Would this account be allowed right now? Uses the combined RPM view and the
 * configured limit; unknown/zero limits are never enforced.
 */
export function peekAccountRateLimitShared(
  accountId: string,
  rpmLimit: number | undefined,
  now = Date.now()
): SharedRateDecision {
  const limit = Number.isFinite(Number(rpmLimit)) && Number(rpmLimit) > 0 ? Math.floor(Number(rpmLimit)) : 0;
  if (!accountId || limit === 0) return { allowed: true, limit: 0, used: 0 };
  const used = peekRpmUsedShared(accountId, now);
  if (used < limit) return { allowed: true, limit, used };
  // Without per-entry timestamps from the durable window we cannot promise an
  // exact retry time; report a conservative remaining window.
  return { allowed: false, limit, used, retryAfterMs: 60_000 };
}
