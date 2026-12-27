import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  consumeAccountRateLimitDurable,
  durableGuardsMode,
  peekReservedTokensDurable,
  peekRpmUsedDurable,
  releaseDurableReservation,
  reserveAccountTokensDurable,
  resetDurableGuards
} from "../../src/core/gateway/durableGuards";
import {
  consumeAccountRateLimitShared,
  peekAccountRateLimitShared,
  peekReservedTokensShared,
  reserveAccountTokensShared
} from "../../src/core/gateway/accountGuardShared";
import { resetAccountGuardState } from "../../src/core/gateway/accountGuard";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-durable-"));
  process.env.ALO_GATEWAY_DATA_DIR = dir;
  process.env.ALO_FILE_LOCK_DIR = path.join(dir, "locks");
  delete process.env.ALO_ACCOUNT_GUARD_STORE;
  resetDurableGuards();
  resetAccountGuardState();
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.ALO_GATEWAY_DATA_DIR;
  delete process.env.ALO_FILE_LOCK_DIR;
  delete process.env.ALO_ACCOUNT_GUARD_STORE;
});

describe("durable account guard — reservations", () => {
  it("defaults to durable mode and honours the explicit process escape hatch", () => {
    assert.equal(durableGuardsMode({} as NodeJS.ProcessEnv), "durable");
    assert.equal(durableGuardsMode({ ALO_ACCOUNT_GUARD_STORE: "durable" } as NodeJS.ProcessEnv), "durable");
    assert.equal(durableGuardsMode({ ALO_ACCOUNT_GUARD_STORE: "process" } as NodeJS.ProcessEnv), "process");
    assert.equal(durableGuardsMode({ ALO_ACCOUNT_GUARD_STORE: "off" } as NodeJS.ProcessEnv), "process");
  });

  it("admits only what fits and reports live committed usage", async () => {
    const first = await reserveAccountTokensDurable({
      accountId: "acct-fit",
      estimatedTokens: 600,
      dailyTokenQuota: 1000,
      usedTokensToday: 0
    });
    assert.equal(first.ok, true);
    const second = await reserveAccountTokensDurable({
      accountId: "acct-fit",
      estimatedTokens: 500,
      dailyTokenQuota: 1000,
      usedTokensToday: 0,
      committedTokens: () => 300
    });
    assert.equal(second.ok, false);
    assert.equal(second.committed, 300);
    assert.equal(second.reserved, 600);
    assert.equal(second.statusCode, 429);
    assert.match(second.error || "", /in-flight/);

    await first.release();
    await first.release();
    assert.equal(peekReservedTokensDurable("acct-fit"), 0);
  });

  it("serializes twenty concurrent reservations to exactly the quota", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 20 }, () =>
        reserveAccountTokensDurable({
          accountId: "acct-burst",
          estimatedTokens: 100,
          dailyTokenQuota: 1000,
          usedTokensToday: 0,
          ttlMs: 60_000
        })
      )
    );
    const admitted = attempts.filter((attempt) => attempt.ok);
    assert.equal(admitted.length, 10, "ten 100-token reservations fit in 1000 tokens");
    assert.equal(peekReservedTokensDurable("acct-burst"), 1000);
    await Promise.all(admitted.map((attempt) => attempt.release()));
    assert.equal(peekReservedTokensDurable("acct-burst"), 0);
  });

  it("expires reservations from failed processes", async () => {
    const reservation = await reserveAccountTokensDurable({
      accountId: "acct-expiry",
      estimatedTokens: 100,
      dailyTokenQuota: 150,
      usedTokensToday: 0,
      ttlMs: 1_000
    });
    assert.equal(reservation.ok, true);
    const now = Date.now();
    assert.equal(peekReservedTokensDurable("acct-expiry", now + 1_500), 0, "stale row pruned");
    const afterExpiry = await reserveAccountTokensDurable({
      accountId: "acct-expiry",
      estimatedTokens: 100,
      dailyTokenQuota: 150,
      usedTokensToday: 0,
      now: now + 1_500
    });
    assert.equal(afterExpiry.ok, true);
    await afterExpiry.release();
  });

  it("fails safe when the committed-usage getter throws", async () => {
    const decision = await reserveAccountTokensDurable({
      accountId: "acct-getter",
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

  it("does not fabricate a limit for an unknown quota", async () => {
    const decision = await reserveAccountTokensDurable({
      accountId: "acct-unknown",
      estimatedTokens: 999_999,
      dailyTokenQuota: 0,
      usedTokensToday: 0
    });
    assert.equal(decision.ok, true);
    assert.equal(decision.limit, 0);
    await decision.release();
    assert.equal(peekReservedTokensDurable("acct-unknown"), 0);
  });

  it("releasing an already-expired row is harmless", async () => {
    const reservation = await reserveAccountTokensDurable({
      accountId: "acct-late-release",
      estimatedTokens: 50,
      dailyTokenQuota: 100,
      usedTokensToday: 0,
      ttlMs: 1_000
    });
    await releaseDurableReservation("acct-late-release", "does-not-exist");
    await reservation.release();
    assert.equal(peekReservedTokensDurable("acct-late-release"), 0);
  });
});

describe("durable account guard — RPM window", () => {
  it("never lets a cross-process burst exceed the limit", async () => {
    const decisions = await Promise.all(
      Array.from({ length: 8 }, () => consumeAccountRateLimitDurable("acct-rpm", 3))
    );
    assert.equal(decisions.filter((decision) => decision.allowed).length, 3);
    assert.equal(peekRpmUsedDurable("acct-rpm"), 3);
    const blocked = decisions.find((decision) => !decision.allowed)!;
    assert.ok((blocked.retryAfterMs ?? 0) > 0);
  });

  it("advances the window with time and ignores unknown limits", async () => {
    const base = Date.now();
    assert.equal((await consumeAccountRateLimitDurable("acct-window", 1, base)).allowed, true);
    assert.equal((await consumeAccountRateLimitDurable("acct-window", 1, base + 1_000)).allowed, false);
    assert.equal((await consumeAccountRateLimitDurable("acct-window", 1, base + 61_000)).allowed, true);
    assert.equal((await consumeAccountRateLimitDurable("acct-window", 0, base)).allowed, true);
    assert.equal((await consumeAccountRateLimitDurable("acct-window", undefined, base)).allowed, true);
  });
});

describe("shared guard dispatch", () => {
  it("routes to durable state by default and keeps peeks consistent", async () => {
    const reservation = await reserveAccountTokensShared({
      accountId: "acct-shared",
      estimatedTokens: 120,
      dailyTokenQuota: 1000,
      usedTokensToday: 0
    });
    assert.equal(reservation.ok, true);
    assert.equal(peekReservedTokensShared("acct-shared"), 120);

    const rpm = await consumeAccountRateLimitShared("acct-shared", 2);
    assert.equal(rpm.allowed, true);
    assert.equal(peekAccountRateLimitShared("acct-shared", 2).used, 1);
    await consumeAccountRateLimitShared("acct-shared", 2);
    const blocked = peekAccountRateLimitShared("acct-shared", 2);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.used, 2);

    await reservation.release();
    assert.equal(peekReservedTokensShared("acct-shared"), 0);
  });

  it("uses the in-process backend when explicitly configured", async () => {
    process.env.ALO_ACCOUNT_GUARD_STORE = "process";
    const reservation = await reserveAccountTokensShared({
      accountId: "acct-process",
      estimatedTokens: 80,
      dailyTokenQuota: 100,
      usedTokensToday: 0
    });
    assert.equal(reservation.ok, true);
    assert.equal(peekReservedTokensShared("acct-process"), 80);
    await reservation.release();
    assert.equal(peekReservedTokensShared("acct-process"), 0);
  });
});
