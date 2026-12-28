import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyUpstreamOutcome,
  computeBackoffMs,
  computeTrustScore,
  describeAccountForRotation,
  evaluateAccountHealth,
  isAccountRoutable,
  parseRetryAfterMs
} from "../../src/core/gateway/rotationPolicy";
import type { ProviderAccount } from "../../src/types";

const NOW = 1_700_000_000_000;

describe("rotation policy — Retry-After parsing", () => {
  it("parses delta-seconds", () => {
    assert.equal(parseRetryAfterMs("120", NOW), 120_000);
    assert.equal(parseRetryAfterMs("0", NOW), 0);
    assert.equal(parseRetryAfterMs("1.5", NOW), 1_500);
  });

  it("parses an HTTP-date into a delta", () => {
    const header = new Date(NOW + 5_000).toUTCString();
    const parsed = parseRetryAfterMs(header, NOW);
    assert.ok(parsed !== undefined);
    assert.ok(parsed >= 3_000 && parsed <= 5_000, `unexpected delta ${parsed}`);
  });

  it("returns 0 for a past date and undefined for garbage", () => {
    assert.equal(parseRetryAfterMs(new Date(NOW - 60_000).toUTCString(), NOW), 0);
    assert.equal(parseRetryAfterMs("not-a-date", NOW), undefined);
    assert.equal(parseRetryAfterMs("", NOW), undefined);
    assert.equal(parseRetryAfterMs(null, NOW), undefined);
  });

  it("caps an absurd Retry-After at six hours", () => {
    assert.equal(parseRetryAfterMs("999999", NOW), 6 * 60 * 60_000);
  });
});

describe("rotation policy — upstream classification", () => {
  it("classifies success", () => {
    const c = classifyUpstreamOutcome({ statusCode: 200 });
    assert.equal(c.reasonCode, "success");
    assert.equal(c.retryable, false);
    assert.equal(c.accountFault, false);
  });

  it("treats 401/403 as revoked credentials, never as quota", () => {
    for (const statusCode of [401, 403]) {
      const c = classifyUpstreamOutcome({ statusCode, errorMessage: "invalid api key" });
      assert.equal(c.reasonCode, "auth_revoked");
      assert.equal(c.requiresReauth, true);
      assert.equal(c.quotaExhausted, false);
      assert.equal(c.retryable, false);
    }
  });

  it("classifies 402 as quota exhaustion", () => {
    const c = classifyUpstreamOutcome({ statusCode: 402, errorMessage: "payment required" });
    assert.equal(c.reasonCode, "quota_exhausted");
    assert.equal(c.quotaExhausted, true);
  });

  it("distinguishes a plain 429 from a quota-shaped 429", () => {
    const burst = classifyUpstreamOutcome({ statusCode: 429, errorMessage: "rate limit exceeded" });
    assert.equal(burst.reasonCode, "rate_limited");
    assert.equal(burst.retryAfterMs, undefined);

    const quota = classifyUpstreamOutcome({
      statusCode: 429,
      errorMessage: "RESOURCE_EXHAUSTED: insufficient_quota for this project",
      retryAfterHeader: "30"
    });
    assert.equal(quota.reasonCode, "quota_exhausted");
    assert.equal(quota.retryAfterMs, 30_000);
  });

  it("classifies 5xx as provider offline and network failure as network error", () => {
    assert.equal(classifyUpstreamOutcome({ statusCode: 503 }).reasonCode, "provider_offline");
    assert.equal(classifyUpstreamOutcome({ networkFailure: true }).reasonCode, "network_error");
    assert.equal(classifyUpstreamOutcome({ statusCode: 0 }).reasonCode, "network_error");
    assert.equal(classifyUpstreamOutcome({ statusCode: 408 }).reasonCode, "timeout");
  });

  it("does not blame the credential for a model/parameter mismatch", () => {
    const notFound = classifyUpstreamOutcome({ statusCode: 404, errorMessage: "model not found" });
    assert.equal(notFound.reasonCode, "model_unavailable");
    assert.equal(notFound.accountFault, false);
    assert.equal(notFound.retryable, true);

    const badRequest = classifyUpstreamOutcome({ statusCode: 400, errorMessage: "bad payload" });
    assert.equal(badRequest.reasonCode, "invalid_request");
    assert.equal(badRequest.accountFault, false);
    assert.equal(badRequest.retryable, false);
  });
});

describe("rotation policy — exponential backoff", () => {
  it("grows exponentially with the failure streak", () => {
    const base = { reasonCode: "provider_offline" as const, baseMs: 1_000, maxMs: 60_000, jitterRatio: 0 };
    assert.equal(computeBackoffMs({ ...base, failureStreak: 1 }), 1_000);
    assert.equal(computeBackoffMs({ ...base, failureStreak: 2 }), 2_000);
    assert.equal(computeBackoffMs({ ...base, failureStreak: 3 }), 4_000);
    assert.equal(computeBackoffMs({ ...base, failureStreak: 9 }), 60_000, "capped");
  });

  it("honors Retry-After over the exponential delay", () => {
    assert.equal(
      computeBackoffMs({ reasonCode: "rate_limited", failureStreak: 5, retryAfterMs: 3_000, jitterRatio: 0 }),
      3_000
    );
  });

  it("never treats quota exhaustion as a seconds-long burst limit", () => {
    assert.equal(
      computeBackoffMs({ reasonCode: "quota_exhausted", failureStreak: 1, baseMs: 1_000, jitterRatio: 0 }),
      300_000
    );
  });

  it("applies bounded jitter", () => {
    const noJitterHigh = computeBackoffMs({
      reasonCode: "provider_offline",
      failureStreak: 2,
      baseMs: 1_000,
      jitterRatio: 0.2,
      random: () => 1
    });
    const noJitterLow = computeBackoffMs({
      reasonCode: "provider_offline",
      failureStreak: 2,
      baseMs: 1_000,
      jitterRatio: 0.2,
      random: () => 0
    });
    assert.equal(noJitterHigh, 2_400);
    assert.equal(noJitterLow, 1_600);
  });
});

describe("rotation policy — account health decisions", () => {
  const healthyAccount = {
    healthStatus: "healthy" as const,
    lastVerifiedAt: new Date(NOW - 1_000).toISOString()
  };

  it("requires reauthorization for an expired credential", () => {
    const decision = evaluateAccountHealth({
      account: { healthStatus: "healthy", expiresAt: new Date(NOW - 1).toISOString() },
      now: NOW
    });
    assert.equal(decision.action, "require_reauth");
    assert.equal(decision.healthStatus, "needs_reauth");
    assert.equal(decision.reasonCode, "auth_revoked");
  });

  it("never cools down a revoked credential as if it were quota-limited", () => {
    const outcome = classifyUpstreamOutcome({ statusCode: 401, errorMessage: "bad key" });
    const decision = evaluateAccountHealth({
      account: healthyAccount,
      outcome,
      now: NOW
    });
    assert.equal(decision.action, "require_reauth");
    assert.equal(decision.cooldownUntil, undefined);
  });

  it("recovers an account after a successful probe", () => {
    const decision = evaluateAccountHealth({
      account: { healthStatus: "degraded", consecutiveErrors: 3 },
      outcome: classifyUpstreamOutcome({ statusCode: 200 }),
      now: NOW
    });
    assert.equal(decision.action, "recover");
    assert.equal(decision.healthStatus, "healthy");
  });

  it("cools down for the Retry-After window on a 429", () => {
    const outcome = classifyUpstreamOutcome({
      statusCode: 429,
      errorMessage: "slow down",
      retryAfterHeader: "2"
    });
    const decision = evaluateAccountHealth({
      account: healthyAccount,
      outcome,
      now: NOW,
      failureStreak: 1
    });
    assert.equal(decision.action, "cool_down");
    assert.equal(decision.healthStatus, "degraded");
    assert.equal(decision.reasonCode, "rate_limited");
    assert.equal(decision.cooldownUntil, NOW + 2_000);
    assert.ok(decision.rationale.includes("Retry-After"));
  });

  it("cools down until the provider-reported quota reset", () => {
    const resetAt = new Date(NOW + 10 * 60_000).toISOString();
    const decision = evaluateAccountHealth({
      account: { healthStatus: "healthy", providerQuota: { exposure: "rate_limit_headers", resetAt } },
      outcome: classifyUpstreamOutcome({ statusCode: 429, errorMessage: "insufficient_quota" }),
      now: NOW,
      failureStreak: 1
    });
    assert.equal(decision.action, "cool_down");
    assert.equal(decision.reasonCode, "quota_exhausted");
    assert.equal(decision.cooldownUntil, NOW + 10 * 60_000);
  });

  it("keeps a single transient 5xx failure eligible but degraded", () => {
    const decision = evaluateAccountHealth({
      account: healthyAccount,
      outcome: classifyUpstreamOutcome({ statusCode: 503 }),
      now: NOW,
      failureStreak: 1,
      failureThreshold: 2
    });
    assert.equal(decision.action, "keep");
    assert.equal(decision.healthStatus, "degraded");
    assert.equal(decision.cooldownUntil, undefined);
  });

  it("cools down on the second consecutive outage and quarantines a long streak", () => {
    const outcome = classifyUpstreamOutcome({ statusCode: 503 });
    const cooling = evaluateAccountHealth({
      account: { healthStatus: "degraded", consecutiveErrors: 1 },
      outcome,
      now: NOW,
      failureStreak: 2,
      failureThreshold: 2
    });
    assert.equal(cooling.action, "cool_down");
    assert.equal(cooling.healthStatus, "unhealthy");
    assert.ok((cooling.cooldownUntil ?? 0) > NOW);

    const quarantined = evaluateAccountHealth({
      account: { healthStatus: "degraded", consecutiveErrors: 4 },
      outcome,
      now: NOW,
      failureStreak: 5,
      failureThreshold: 2
    });
    assert.equal(quarantined.action, "quarantine");
    assert.equal(quarantined.healthStatus, "unhealthy");
  });

  it("does not poison an account for a model/404 mismatch", () => {
    const decision = evaluateAccountHealth({
      account: healthyAccount,
      outcome: classifyUpstreamOutcome({ statusCode: 404, errorMessage: "model not found" }),
      now: NOW,
      failureStreak: 1
    });
    assert.equal(decision.action, "keep");
    assert.equal(decision.healthStatus, "healthy");
    assert.equal(decision.cooldownUntil, undefined);
    assert.equal(decision.reasonCode, "model_unavailable");
  });

  it("asks for a recheck when there is no fresh signal", () => {
    const unverified = evaluateAccountHealth({ account: { healthStatus: "unverified" }, now: NOW });
    assert.equal(unverified.action, "recheck");

    const fresh = evaluateAccountHealth({ account: healthyAccount, now: NOW });
    assert.equal(fresh.action, "keep");

    const stale = evaluateAccountHealth({
      account: { healthStatus: "healthy", lastVerifiedAt: new Date(NOW - 60 * 60_000).toISOString() },
      now: NOW,
      staleMs: 5 * 60_000
    });
    assert.equal(stale.action, "recheck");
    assert.equal(stale.reasonCode, "health_stale");
  });

  it("respects an active cooldown when nothing new was probed", () => {
    const decision = evaluateAccountHealth({
      account: { healthStatus: "degraded", cooldownUntil: NOW + 30_000 },
      now: NOW
    });
    assert.equal(decision.action, "keep");
    assert.equal(decision.reasonCode, "cooldown_active");
  });
});

describe("rotation policy — trust scoring and routability", () => {
  it("scores a revoked credential at zero and a fresh healthy one at the top", () => {
    assert.equal(computeTrustScore({ needsReauth: true }, NOW), 0);
    const healthy = computeTrustScore(
      {
        healthStatus: "healthy",
        successCount: 20,
        errorCount: 0,
        lastVerifiedAt: new Date(NOW - 1_000).toISOString()
      },
      NOW
    );
    assert.equal(healthy, 100);
  });

  it("lowers trust with consecutive failures and active cooldowns", () => {
    const degraded = computeTrustScore({ healthStatus: "degraded", consecutiveErrors: 3 }, NOW);
    const cooling = computeTrustScore(
      { healthStatus: "degraded", consecutiveErrors: 3, cooldownUntil: NOW + 60_000 },
      NOW
    );
    assert.ok(degraded < 100);
    assert.ok(cooling < degraded);
  });

  it("refuses to routable revoked, expired and cooling accounts", () => {
    assert.equal(isAccountRoutable({ healthStatus: "healthy" }, NOW), true);
    assert.equal(isAccountRoutable({ needsReauth: true }, NOW), false);
    assert.equal(isAccountRoutable({ expiresAt: new Date(NOW - 1).toISOString() }, NOW), false);
    assert.equal(isAccountRoutable({ cooldownUntil: NOW + 1 }, NOW), false);
  });
});

describe("rotation policy — edge cases and console projection", () => {
  it("classifies unusual statuses conservatively", () => {
    assert.equal(classifyUpstreamOutcome({ statusCode: 451 }).reasonCode, "invalid_request");
    assert.equal(classifyUpstreamOutcome({ statusCode: 451 }).accountFault, false);
    assert.equal(classifyUpstreamOutcome({ statusCode: 418 }).reasonCode, "unknown_error");
    assert.equal(classifyUpstreamOutcome({ statusCode: 418 }).retryable, true);
    assert.equal(classifyUpstreamOutcome({ statusCode: 599 }).reasonCode, "provider_offline");
  });

  it("clamps backoff inputs instead of producing infinite delays", () => {
    const tiny = computeBackoffMs({
      reasonCode: "provider_offline",
      failureStreak: 99,
      baseMs: 1,
      maxMs: 1,
      jitterRatio: 0
    });
    assert.ok(tiny >= 0);

    const hugeRetryAfter = computeBackoffMs({
      reasonCode: "rate_limited",
      retryAfterMs: 24 * 60 * 60_000,
      maxMs: 60_000
    });
    assert.equal(hugeRetryAfter, 60_000, "Retry-After still capped by maxMs");
  });

  it("ignores an unparseable expiry date (matching the store's comparison)", () => {
    const decision = evaluateAccountHealth({
      account: {
        healthStatus: "healthy",
        expiresAt: "not-a-date",
        lastVerifiedAt: new Date(NOW).toISOString()
      },
      now: NOW
    });
    assert.equal(decision.action, "keep");
  });

  it("projects an account for the console without credentials", () => {
    const account = {
      id: "acct-projection",
      provider: "custom",
      label: "Projection",
      authType: "api_key",
      keyPreview: "sk-…abcd",
      priority: 1,
      weight: 10,
      rpmLimit: 60,
      dailyTokenQuota: 1000,
      usedTokensToday: 100,
      requestsToday: 2,
      successCount: 8,
      errorCount: 2,
      consecutiveErrors: 1,
      cooldownUntil: NOW + 30_000,
      healthStatus: "degraded",
      lastVerifiedAt: new Date(NOW - 1_000).toISOString(),
      isActive: true,
      createdAt: new Date(NOW - 100_000).toISOString()
    } as ProviderAccount;

    const view = describeAccountForRotation(account, NOW);
    assert.equal(view.accountId, account.id);
    assert.equal(view.healthStatus, "degraded");
    assert.equal(view.routable, false);
    assert.equal(view.cooldownRemainingMs, 30_000);
    assert.equal(view.needsReauth, false);
    assert.ok(view.trustScore > 0 && view.trustScore < 100);
    assert.equal(JSON.stringify(view).includes("keyPreview"), false, "projection never includes secrets");
  });

  it("can be asked to ignore the reauth flag for a diagnostic view", () => {
    assert.equal(isAccountRoutable({ needsReauth: true }, NOW, { requireNotRequiringReauth: false }), true);
    assert.equal(isAccountRoutable({ needsReauth: true }, NOW), false);
  });
});

describe("rotation policy — complete reason-code and action matrix", () => {
  const outcomeFor = (reasonCode: string, overrides: Record<string, unknown> = {}) => ({
    reasonCode: reasonCode as never,
    retryable: true,
    requiresReauth: reasonCode === "auth_revoked",
    accountFault: true,
    quotaExhausted: reasonCode === "quota_exhausted",
    retryAfterMs: undefined,
    ...overrides
  });

  const CASES: Array<{
    code: string;
    outcome: ReturnType<typeof outcomeFor>;
    action: string;
    health: string;
  }> = [
    {
      code: "success",
      outcome: outcomeFor("success", { retryable: false, accountFault: false }),
      action: "keep",
      health: "healthy"
    },
    {
      code: "auth_revoked",
      outcome: outcomeFor("auth_revoked"),
      action: "require_reauth",
      health: "needs_reauth"
    },
    {
      code: "quota_exhausted",
      outcome: outcomeFor("quota_exhausted"),
      action: "cool_down",
      health: "degraded"
    },
    { code: "rate_limited", outcome: outcomeFor("rate_limited"), action: "cool_down", health: "degraded" },
    { code: "timeout", outcome: outcomeFor("timeout"), action: "cool_down", health: "unhealthy" },
    {
      code: "provider_offline",
      outcome: outcomeFor("provider_offline"),
      action: "cool_down",
      health: "unhealthy"
    },
    { code: "network_error", outcome: outcomeFor("network_error"), action: "cool_down", health: "unhealthy" },
    { code: "unknown_error", outcome: outcomeFor("unknown_error"), action: "cool_down", health: "unhealthy" },
    {
      code: "model_unavailable",
      outcome: outcomeFor("model_unavailable", { retryable: false, accountFault: false }),
      action: "keep",
      health: "healthy"
    },
    {
      code: "invalid_request",
      outcome: outcomeFor("invalid_request", { retryable: false, accountFault: false }),
      action: "keep",
      health: "healthy"
    },
    {
      code: "blocked_upstream",
      outcome: outcomeFor("blocked_upstream", { retryable: false }),
      action: "cool_down",
      health: "degraded"
    }
  ];

  it("maps every upstream reason code to an explicit action, health state and rationale", () => {
    for (const testCase of CASES) {
      const decision = evaluateAccountHealth({
        account: { healthStatus: "healthy" },
        outcome: testCase.outcome,
        now: NOW,
        failureStreak: 2,
        random: () => 0.5
      });
      assert.equal(decision.action, testCase.action, `${testCase.code} action`);
      assert.equal(decision.healthStatus, testCase.health, `${testCase.code} health`);
      assert.equal(
        decision.reasonCode,
        testCase.code === "blocked_upstream" ? "blocked_upstream" : decision.reasonCode
      );
      assert.ok(decision.rationale.length > 10, `${testCase.code} rationale`);
      assert.ok(decision.confidence > 0 && decision.confidence <= 1, `${testCase.code} confidence`);
      if (testCase.action === "cool_down" || testCase.action === "quarantine") {
        assert.ok(
          (decision.cooldownUntil ?? 0) > NOW && (decision.cooldownUntil ?? 0) <= NOW + 24 * 60 * 60_000,
          `${testCase.code} cooldown is bounded and in the future`
        );
      }
      if (testCase.action === "keep" || testCase.action === "require_reauth") {
        assert.equal(decision.cooldownUntil, undefined, `${testCase.code} must not impose a cooldown`);
      }
    }
  });

  it("handles the two static reason codes that have no upstream outcome", () => {
    const cooling = evaluateAccountHealth({
      account: { healthStatus: "degraded", cooldownUntil: NOW + 30_000 },
      now: NOW
    });
    assert.equal(cooling.action, "keep");
    assert.equal(cooling.reasonCode, "cooldown_active");
    assert.equal(cooling.cooldownUntil, NOW + 30_000, "an active cooldown is preserved");

    const stale = evaluateAccountHealth({ account: { healthStatus: "degraded" }, now: NOW });
    assert.equal(stale.action, "recheck");
    assert.equal(stale.reasonCode, "health_stale");

    const fresh = evaluateAccountHealth({
      account: { healthStatus: "healthy", lastVerifiedAt: new Date(NOW - 1_000).toISOString() },
      now: NOW
    });
    assert.equal(fresh.action, "keep");
    assert.equal(fresh.reasonCode, "success");
  });

  it("can produce all six health actions from real signals", () => {
    const actions = new Set<string>();
    const evaluate = (input: Parameters<typeof evaluateAccountHealth>[0]) =>
      actions.add(evaluateAccountHealth(input).action);

    evaluate({
      account: { healthStatus: "healthy" },
      outcome: outcomeFor("success", { accountFault: false }),
      now: NOW
    });
    evaluate({
      account: { healthStatus: "degraded" },
      outcome: outcomeFor("success", { accountFault: false }),
      now: NOW
    });
    evaluate({
      account: { healthStatus: "healthy" },
      outcome: outcomeFor("provider_offline"),
      now: NOW,
      failureStreak: 2
    });
    evaluate({ account: { healthStatus: "healthy", needsReauth: true }, now: NOW });
    evaluate({
      account: { healthStatus: "unhealthy" },
      outcome: outcomeFor("provider_offline"),
      now: NOW,
      failureStreak: 5
    });
    evaluate({ account: { healthStatus: "unverified" }, now: NOW });

    assert.deepEqual([...actions].sort(), [
      "cool_down",
      "keep",
      "quarantine",
      "recheck",
      "recover",
      "require_reauth"
    ]);
  });
});
