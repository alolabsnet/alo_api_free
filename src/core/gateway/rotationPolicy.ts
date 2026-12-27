/**
 * Rotation policy — deterministic, side-effect-free decision layer for the
 * automated free-endpoint rotation loop.
 *
 * Everything here is pure (time and randomness are injected) so the exact
 * cooldown / fallback semantics can be unit-tested without sockets or a store.
 * The engine and the health agent both read the same decisions, which keeps
 * request-time failover and scheduled health checks consistent:
 *
 *  - 401 / 403 / invalid_grant  -> auth_revoked   (needs reauthorization, never a blind retry)
 *  - 402 / quota-shaped 429     -> quota_exhausted (cool down until reset / long backoff)
 *  - plain 429                  -> rate_limited    (honor Retry-After, short cooldown)
 *  - 5xx / socket failure       -> provider_offline / network_error (exponential backoff)
 *  - 404 / 400 / 422            -> request-scoped (account is NOT poisoned)
 */
import type {
  AccountHealthStatus,
  ConfirmedProviderQuota,
  HealthAction,
  ProviderAccount,
  RotationReasonCode
} from "../../types";

const MINUTE = 60_000;
const DEFAULT_BASE_BACKOFF_MS = 30_000;
const DEFAULT_MAX_BACKOFF_MS = 15 * MINUTE;
const HARD_MAX_RETRY_AFTER_MS = 6 * 60 * MINUTE;

/** Hints that a 429 is actually a quota/billing exhaustion, not a burst limit. */
const QUOTA_HINT =
  /(insufficient[_\s-]?quota|quota[_\s-]?(exceeded|exhausted)|resource[_\s-]?exhausted|out of credits|credit balance|billing hard limit|exceeded your current quota|monthly (token )?limit)/i;

export interface UpstreamOutcome {
  statusCode?: number;
  errorMessage?: string;
  /** Raw `Retry-After` response header, when the upstream sent one. */
  retryAfterHeader?: string | null;
  /** True when no HTTP response was received (DNS, socket, TLS, timeout). */
  networkFailure?: boolean;
}

export interface ClassifiedOutcome {
  reasonCode: RotationReasonCode;
  /** Worth trying another account/provider immediately. */
  retryable: boolean;
  /** The credential itself is unusable until reauthorized. */
  requiresReauth: boolean;
  /** The failure is attributable to this account (cooldown/penalty candidate). */
  accountFault: boolean;
  quotaExhausted: boolean;
  retryAfterMs?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Parses `Retry-After` (delta-seconds or HTTP-date). Returns undefined when the
 * header is absent/unparseable, 0 when the deadline already passed, and never
 * more than six hours (a provider cannot pin an account forever).
 */
export function parseRetryAfterMs(header?: string | null, now = Date.now()): number | undefined {
  if (header === undefined || header === null) return undefined;
  const raw = String(header).trim();
  if (!raw) return undefined;

  if (/^\d+(\.\d+)?$/.test(raw)) {
    return clamp(Math.ceil(Number(raw) * 1000), 0, HARD_MAX_RETRY_AFTER_MS);
  }

  const asDate = Date.parse(raw);
  if (Number.isNaN(asDate)) return undefined;
  return clamp(asDate - now, 0, HARD_MAX_RETRY_AFTER_MS);
}

/** Classifies an upstream response (or transport failure) into rotation semantics. */
export function classifyUpstreamOutcome(outcome: UpstreamOutcome): ClassifiedOutcome {
  const status = outcome.statusCode;
  const message = String(outcome.errorMessage || "");
  const retryAfterMs = parseRetryAfterMs(outcome.retryAfterHeader);

  if (outcome.networkFailure || !status || status <= 0) {
    return {
      reasonCode: "network_error",
      retryable: true,
      requiresReauth: false,
      accountFault: true,
      quotaExhausted: false,
      retryAfterMs
    };
  }

  if (status >= 200 && status < 300) {
    return {
      reasonCode: "success",
      retryable: false,
      requiresReauth: false,
      accountFault: false,
      quotaExhausted: false
    };
  }

  if (status === 401 || status === 403) {
    return {
      reasonCode: "auth_revoked",
      retryable: false,
      requiresReauth: true,
      accountFault: true,
      quotaExhausted: false
    };
  }

  if (status === 402) {
    return {
      reasonCode: "quota_exhausted",
      retryable: false,
      requiresReauth: false,
      accountFault: true,
      quotaExhausted: true,
      retryAfterMs
    };
  }

  if (status === 429) {
    const quotaShaped = QUOTA_HINT.test(message);
    return {
      reasonCode: quotaShaped ? "quota_exhausted" : "rate_limited",
      retryable: true,
      requiresReauth: false,
      accountFault: true,
      quotaExhausted: quotaShaped,
      retryAfterMs
    };
  }

  if (status === 408 || status === 504 || /timed?\s*out|ETIMEDOUT|timeout/i.test(message)) {
    return {
      reasonCode: "timeout",
      retryable: true,
      requiresReauth: false,
      accountFault: true,
      quotaExhausted: false,
      retryAfterMs
    };
  }

  if (status >= 500) {
    return {
      reasonCode: "provider_offline",
      retryable: true,
      requiresReauth: false,
      accountFault: true,
      quotaExhausted: false,
      retryAfterMs
    };
  }

  if (status === 404) {
    return {
      reasonCode: "model_unavailable",
      retryable: true,
      requiresReauth: false,
      accountFault: false,
      quotaExhausted: false
    };
  }

  if (status === 400 || status === 422 || status === 409 || status === 415 || status === 451) {
    return {
      reasonCode: "invalid_request",
      retryable: false,
      requiresReauth: false,
      accountFault: false,
      quotaExhausted: false
    };
  }

  return {
    reasonCode: "unknown_error",
    retryable: true,
    requiresReauth: false,
    accountFault: true,
    quotaExhausted: false,
    retryAfterMs
  };
}

export interface BackoffInput {
  reasonCode: RotationReasonCode;
  /** Consecutive failures including the one being classified (>= 1). */
  failureStreak?: number;
  retryAfterMs?: number;
  baseMs?: number;
  maxMs?: number;
  /** +/- fraction applied to exponential delays (never to Retry-After). */
  jitterRatio?: number;
  random?: () => number;
}

/**
 * Exponential backoff with jitter. Retry-After wins when supplied (the provider
 * states its own reset rule), but is still capped by `maxMs`.
 */
export function computeBackoffMs(input: BackoffInput): number {
  const baseMs = clamp(input.baseMs ?? DEFAULT_BASE_BACKOFF_MS, 250, 10 * MINUTE);
  const maxMs = clamp(input.maxMs ?? DEFAULT_MAX_BACKOFF_MS, baseMs, 12 * 60 * MINUTE);
  const streak = Math.max(1, Math.floor(input.failureStreak ?? 1));

  if (input.retryAfterMs !== undefined) {
    return clamp(Math.round(input.retryAfterMs), 0, maxMs);
  }

  if (input.reasonCode === "quota_exhausted") {
    // A quota exhaustion is not a burst limit: never cool down for seconds.
    return clamp(Math.max(5 * MINUTE, baseMs * Math.pow(2, Math.min(streak - 1, 5)) * 4), 0, maxMs);
  }

  const exponential = Math.min(baseMs * Math.pow(2, Math.min(streak - 1, 6)), maxMs);
  const ratio = clamp(input.jitterRatio ?? 0.2, 0, 0.5);
  const random = input.random ?? Math.random;
  const jitter = 1 + ratio * (2 * clamp(random(), 0, 1) - 1);
  return clamp(Math.round(exponential * jitter), 0, maxMs);
}

export interface HealthAccountSnapshot {
  healthStatus?: AccountHealthStatus;
  needsReauth?: boolean;
  expiresAt?: string;
  cooldownUntil?: number;
  lastVerifiedAt?: string;
  consecutiveErrors?: number;
  successCount?: number;
  errorCount?: number;
  providerQuota?: ConfirmedProviderQuota;
}

export interface AccountHealthInput {
  account: HealthAccountSnapshot;
  /** Classified probe/attempt outcome. Omit for a static (no new signal) evaluation. */
  outcome?: ClassifiedOutcome;
  now?: number;
  /** Failure count including the current one; defaults to consecutiveErrors + 1. */
  failureStreak?: number;
  /** Consecutive failures required before an account cools down. */
  failureThreshold?: number;
  /** Failures required for an extended quarantine (default threshold + 3). */
  quarantineThreshold?: number;
  staleMs?: number;
  maxCooldownMs?: number;
  baseBackoffMs?: number;
  random?: () => number;
}

export interface HealthDecision {
  action: HealthAction;
  healthStatus: AccountHealthStatus;
  cooldownUntil?: number;
  reasonCode: RotationReasonCode;
  rationale: string;
  /** 0..1 — how strongly the signal supports the action (shown in the console). */
  confidence: number;
}

function parseFutureDeadline(value: string | undefined, now: number): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed) || parsed <= now) return undefined;
  return parsed;
}

/**
 * The health agent's decision for one account. Deterministic and explainable:
 * every decision carries a reason code plus a human-readable rationale that is
 * safe to display (no secrets, no upstream URLs).
 */
export function evaluateAccountHealth(input: AccountHealthInput): HealthDecision {
  const now = input.now ?? Date.now();
  const account = input.account;
  const previous: AccountHealthStatus = account.healthStatus ?? "unverified";
  const streak = Math.max(1, Math.floor(input.failureStreak ?? (account.consecutiveErrors ?? 0) + 1));
  const threshold = Math.max(1, Math.floor(input.failureThreshold ?? 2));
  const quarantineAt = Math.max(threshold + 3, Math.floor(input.quarantineThreshold ?? threshold + 3));
  const maxCooldownMs = clamp(input.maxCooldownMs ?? 6 * 60 * MINUTE, MINUTE, 24 * 60 * MINUTE);
  const staleMs = clamp(input.staleMs ?? 5 * MINUTE, 15_000, 24 * 60 * MINUTE);
  const cooldownUntil = (ms: number) => now + clamp(ms, 0, maxCooldownMs);

  const expiryTs = account.expiresAt ? Date.parse(account.expiresAt) : NaN;
  if (Number.isFinite(expiryTs) && expiryTs <= now) {
    return {
      action: "require_reauth",
      healthStatus: "needs_reauth",
      reasonCode: "auth_revoked",
      confidence: 0.99,
      rationale: "Credential expiry date has passed; reauthorize before routing traffic here."
    };
  }

  if (account.needsReauth) {
    return {
      action: "require_reauth",
      healthStatus: "needs_reauth",
      reasonCode: "auth_revoked",
      confidence: 0.98,
      rationale:
        "Account is flagged for reauthorization; automatic rotation skips it until it is reconnected."
    };
  }

  const outcome = input.outcome;

  if (!outcome) {
    if (account.cooldownUntil && account.cooldownUntil > now) {
      return {
        action: "keep",
        healthStatus: previous,
        cooldownUntil: account.cooldownUntil,
        reasonCode: "cooldown_active",
        confidence: 0.6,
        rationale: "Cooldown is still active; no new health signal was requested."
      };
    }
    if (previous === "healthy") {
      const verifiedAt = account.lastVerifiedAt ? Date.parse(account.lastVerifiedAt) : NaN;
      if (Number.isFinite(verifiedAt) && now - verifiedAt <= staleMs) {
        return {
          action: "keep",
          healthStatus: "healthy",
          reasonCode: "success",
          confidence: 0.7,
          rationale: "Account is healthy and was verified within the staleness window."
        };
      }
      return {
        action: "recheck",
        healthStatus: previous,
        reasonCode: "health_stale",
        confidence: 0.55,
        rationale:
          "Last successful verification is older than the staleness window; re-probe before relying on it."
      };
    }
    return {
      action: "recheck",
      healthStatus: previous,
      reasonCode: "health_stale",
      confidence: 0.6,
      rationale: "Account health is unverified or degraded; a probe is required before it regains trust."
    };
  }

  if (outcome.requiresReauth) {
    return {
      action: "require_reauth",
      healthStatus: "needs_reauth",
      reasonCode: "auth_revoked",
      confidence: 0.98,
      rationale:
        "Upstream rejected the credential (401/403). This is an authorization failure, not quota exhaustion; retrying is disabled."
    };
  }

  if (outcome.reasonCode === "success") {
    if (previous !== "healthy") {
      return {
        action: "recover",
        healthStatus: "healthy",
        reasonCode: "success",
        rationale: `Recovered from "${previous}" after a successful probe; cooldown cleared.`,
        confidence: 0.9
      };
    }
    return {
      action: "keep",
      healthStatus: "healthy",
      reasonCode: "success",
      rationale: "Probe succeeded; account remains healthy.",
      confidence: 0.9
    };
  }

  if (!outcome.accountFault) {
    return {
      action: "keep",
      healthStatus: previous,
      reasonCode: outcome.reasonCode,
      confidence: 0.75,
      rationale:
        "Request-scoped failure (model/capability mismatch or invalid payload). The credential is not marked unhealthy, but this target is skipped for the current request."
    };
  }

  if (outcome.quotaExhausted) {
    const resetDeadline = parseFutureDeadline(account.providerQuota?.resetAt, now);
    const backoff = computeBackoffMs({
      reasonCode: "quota_exhausted",
      failureStreak: streak,
      retryAfterMs: outcome.retryAfterMs,
      baseMs: input.baseBackoffMs,
      maxMs: maxCooldownMs,
      random: input.random
    });
    const until = resetDeadline
      ? Math.min(resetDeadline, cooldownUntil(maxCooldownMs))
      : cooldownUntil(backoff);
    return {
      action: "cool_down",
      healthStatus: "degraded",
      cooldownUntil: until,
      reasonCode: "quota_exhausted",
      confidence: 0.92,
      rationale: resetDeadline
        ? "Provider reports this account's quota as exhausted; cooled down until the provider-reported reset time."
        : "Provider reports this account's quota as exhausted; cooled down with a long backoff until usage resets."
    };
  }

  const backoffMs = computeBackoffMs({
    reasonCode: outcome.reasonCode,
    failureStreak: streak,
    retryAfterMs: outcome.retryAfterMs,
    baseMs: input.baseBackoffMs,
    maxMs: maxCooldownMs,
    random: input.random
  });

  if (outcome.reasonCode === "rate_limited") {
    return {
      action: "cool_down",
      healthStatus: "degraded",
      cooldownUntil: cooldownUntil(backoffMs),
      reasonCode: "rate_limited",
      confidence: 0.92,
      rationale:
        outcome.retryAfterMs !== undefined
          ? "Upstream returned 429 with Retry-After; cooldown follows the provider's stated reset rule."
          : "Upstream returned 429; cooled down with exponential backoff before this account is retried."
    };
  }

  if (!outcome.retryable) {
    return {
      action: "cool_down",
      healthStatus: "degraded",
      cooldownUntil: cooldownUntil(backoffMs),
      reasonCode: outcome.reasonCode,
      confidence: 0.6,
      rationale: "Upstream failure is attributable to this account; a short cooldown prevents hammering it."
    };
  }

  if (streak >= quarantineAt) {
    return {
      action: "quarantine",
      healthStatus: "unhealthy",
      cooldownUntil: cooldownUntil(backoffMs),
      reasonCode: outcome.reasonCode,
      confidence: 0.9,
      rationale: `${streak} consecutive transport failures; account quarantined with an extended exponential backoff.`
    };
  }

  if (streak >= threshold) {
    return {
      action: "cool_down",
      healthStatus: "unhealthy",
      cooldownUntil: cooldownUntil(backoffMs),
      reasonCode: outcome.reasonCode,
      confidence: 0.85,
      rationale: `${streak} consecutive unavailable responses; account cooled down while the provider recovers.`
    };
  }

  return {
    action: "keep",
    healthStatus: "degraded",
    cooldownUntil: undefined,
    reasonCode: outcome.reasonCode,
    confidence: 0.5,
    rationale:
      "Single transient upstream failure; account marked degraded but stays eligible, with the failure recorded."
  };
}

/**
 * 0..100 trust score used for ranking and console display. It deliberately
 * ignores model identity (unknown = neutral) and never reports a secret.
 */
export function computeTrustScore(
  account: HealthAccountSnapshot & { lastFailureAt?: string },
  now = Date.now()
): number {
  if (account.needsReauth || account.healthStatus === "needs_reauth") return 0;
  if (account.expiresAt && Date.parse(account.expiresAt) <= now) return 0;

  let score = 100;
  const consecutive = Math.max(0, account.consecutiveErrors ?? 0);
  score -= Math.min(45, consecutive * 15);

  const successes = Math.max(0, account.successCount ?? 0);
  const errors = Math.max(0, account.errorCount ?? 0);
  const total = successes + errors;
  if (total >= 5) {
    const successRate = successes / total;
    score -= Math.round((1 - successRate) * 30);
  }

  if (account.cooldownUntil && account.cooldownUntil > now) score -= 35;

  if (account.healthStatus === "unhealthy") score -= 25;
  else if (account.healthStatus === "degraded") score -= 10;
  else if (!account.healthStatus || account.healthStatus === "unverified") score -= 5;

  if (account.lastVerifiedAt) {
    const age = now - Date.parse(account.lastVerifiedAt);
    if (Number.isFinite(age) && age > 30 * MINUTE) score -= 10;
  }

  return clamp(Math.round(score), 0, 100);
}

/** Convenience predicate: can this account receive a request right now? */
export function isAccountRoutable(
  account: HealthAccountSnapshot,
  now = Date.now(),
  opts: { requireNotRequiringReauth?: boolean } = {}
): boolean {
  if (account.needsReauth && opts.requireNotRequiringReauth !== false) return false;
  if (account.expiresAt && Date.parse(account.expiresAt) <= now) return false;
  if (account.cooldownUntil && account.cooldownUntil > now) return false;
  if (account.healthStatus === "needs_reauth") return false;
  return true;
}

/** Snapshot used by the console/agent report: exposes only derived facts. */
export function describeAccountForRotation(
  account: ProviderAccount,
  now = Date.now()
): {
  accountId: string;
  provider: string;
  label: string;
  healthStatus: AccountHealthStatus;
  trustScore: number;
  routable: boolean;
  cooldownRemainingMs?: number;
  needsReauth: boolean;
} {
  return {
    accountId: account.id,
    provider: String(account.provider),
    label: account.label,
    healthStatus: account.healthStatus ?? "unverified",
    trustScore: computeTrustScore(account, now),
    routable: isAccountRoutable(account, now),
    cooldownRemainingMs:
      account.cooldownUntil && account.cooldownUntil > now ? account.cooldownUntil - now : undefined,
    needsReauth: Boolean(account.needsReauth || account.healthStatus === "needs_reauth")
  };
}
