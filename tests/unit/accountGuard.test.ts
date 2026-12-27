import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  accountGuardFlags,
  consumeAccountRateLimit,
  getOutstandingAccountReservations,
  getReservedAccountTokens,
  peekAccountRateLimit,
  reserveAccountTokens,
  resetAccountGuardState
} from "../../src/core/gateway/accountGuard";

describe("account guard — token reservations", () => {
  beforeEach(() => resetAccountGuardState());

  it("admits only what fits and explains a rejection", () => {
    const first = reserveAccountTokens({
      accountId: "acct-res",
      estimatedTokens: 60,
      dailyTokenQuota: 100,
      usedTokensToday: 20
    });
    assert.equal(first.ok, true);
    assert.equal(first.limit, 100);
    assert.equal(first.reserved, 60);

    const second = reserveAccountTokens({
      accountId: "acct-res",
      estimatedTokens: 30,
      dailyTokenQuota: 100,
      usedTokensToday: 20
    });
    assert.equal(second.ok, false);
    assert.equal(second.statusCode, 429);
    assert.equal(second.reasonCode, "quota_exhausted");
    assert.match(second.error || "", /in-flight/);
    assert.equal(getReservedAccountTokens("acct-res"), 60);
  });

  it("returns capacity exactly once on release", () => {
    const first = reserveAccountTokens({
      accountId: "acct-release",
      estimatedTokens: 100,
      dailyTokenQuota: 100,
      usedTokensToday: 0
    });
    assert.equal(first.ok, true);
    first.release();
    first.release();
    assert.equal(getReservedAccountTokens("acct-release"), 0);
    assert.equal(
      reserveAccountTokens({
        accountId: "acct-release",
        estimatedTokens: 100,
        dailyTokenQuota: 100,
        usedTokensToday: 0
      }).ok,
      true
    );
  });

  it("never fabricates a limit for an unknown quota", () => {
    const reservation = reserveAccountTokens({
      accountId: "acct-unknown-quota",
      estimatedTokens: 999_999,
      dailyTokenQuota: 0,
      usedTokensToday: 0
    });
    assert.equal(reservation.ok, true);
    assert.equal(reservation.limit, 0);
    assert.deepEqual(getOutstandingAccountReservations(), {});
    reservation.release();
  });

  it("expires a reservation that was never released", () => {
    const reservation = reserveAccountTokens({
      accountId: "acct-ttl",
      estimatedTokens: 100,
      dailyTokenQuota: 100,
      usedTokensToday: 0,
      now: 1_000,
      ttlMs: 5_000
    });
    assert.equal(reservation.ok, true);
    assert.equal(getReservedAccountTokens("acct-ttl", 1_000), 100);
    assert.equal(getReservedAccountTokens("acct-ttl", 7_000), 0, "stale reservation pruned");
    assert.equal(
      reserveAccountTokens({
        accountId: "acct-ttl",
        estimatedTokens: 100,
        dailyTokenQuota: 100,
        usedTokensToday: 0,
        now: 7_000
      }).ok,
      true
    );
    // The late release of the expired entry must not remove the new one.
    reservation.release();
    assert.equal(getReservedAccountTokens("acct-ttl", 7_000), 100);
  });

  it("re-reads committed usage at reservation time instead of trusting a stale snapshot", () => {
    // Regression: a late failover attempt carried the account object loaded
    // before earlier attempts completed, so it reserved against usage that was
    // already spent and overspent the daily quota.
    const staleSnapshotUsed = 0;
    const liveCommitted = 900;
    const decision = reserveAccountTokens({
      accountId: "acct-stale-snapshot",
      estimatedTokens: 200,
      dailyTokenQuota: 1000,
      usedTokensToday: staleSnapshotUsed,
      committedTokens: () => liveCommitted
    });
    assert.equal(decision.ok, false);
    assert.equal(decision.committed, 900, "rejection must report live usage");
    assert.equal(decision.reasonCode, "quota_exhausted");
    assert.deepEqual(getOutstandingAccountReservations(), {});
  });

  it("re-evaluates the committed getter for every attempt", () => {
    let committed = 0;
    const input = {
      accountId: "acct-live-getter",
      estimatedTokens: 50,
      dailyTokenQuota: 1000,
      usedTokensToday: 0,
      committedTokens: () => committed
    };
    const first = reserveAccountTokens(input);
    assert.equal(first.ok, true);
    assert.equal(first.committed, 0);
    committed = 960;
    const second = reserveAccountTokens(input);
    assert.equal(second.ok, false, "live committed usage must be respected on retry");
    first.release();
    assert.equal(getReservedAccountTokens("acct-live-getter"), 0);
  });

  it("fails safe to the provided usage when the committed read throws", () => {
    const decision = reserveAccountTokens({
      accountId: "acct-getter-throws",
      estimatedTokens: 300,
      dailyTokenQuota: 1000,
      usedTokensToday: 800,
      committedTokens: () => {
        throw new Error("store unavailable");
      }
    });
    assert.equal(decision.ok, false);
    assert.equal(decision.committed, 800);
  });
});

describe("account guard — RPM window", () => {
  beforeEach(() => resetAccountGuardState());

  it("prunes the window as time advances", () => {
    const base = 1_000_000;
    const a = consumeAccountRateLimit("acct-window", 1, base);
    assert.equal(a.allowed, true);
    assert.equal(consumeAccountRateLimit("acct-window", 1, base + 1_000).allowed, false);
    // 60s after the first call the slot has aged out.
    assert.equal(consumeAccountRateLimit("acct-window", 1, base + 60_001).allowed, true);
  });

  it("does not enforce an unknown limit", () => {
    const decision = peekAccountRateLimit("acct-no-limit", undefined);
    assert.equal(decision.allowed, true);
    assert.equal(decision.limit, 0);
    assert.equal(consumeAccountRateLimit("acct-no-limit", -5).allowed, true);
  });
});

describe("account guard — feature flags", () => {
  it("defaults both guards on and accepts explicit off values", () => {
    assert.deepEqual(accountGuardFlags({} as NodeJS.ProcessEnv), {
      rpmGuard: true,
      quotaReservation: true
    });
    assert.deepEqual(
      accountGuardFlags({
        ALO_ACCOUNT_RPM_GUARD_ENABLED: "false",
        ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED: "0"
      } as NodeJS.ProcessEnv),
      { rpmGuard: false, quotaReservation: false }
    );
    assert.deepEqual(
      accountGuardFlags({
        ALO_ACCOUNT_RPM_GUARD_ENABLED: "1",
        ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED: "on"
      } as NodeJS.ProcessEnv),
      { rpmGuard: true, quotaReservation: true }
    );
    assert.deepEqual(
      accountGuardFlags({ ALO_ACCOUNT_RPM_GUARD_ENABLED: "banana" } as NodeJS.ProcessEnv),
      { rpmGuard: true, quotaReservation: true },
      "unrecognised values fall back to the safe default"
    );
  });
});
