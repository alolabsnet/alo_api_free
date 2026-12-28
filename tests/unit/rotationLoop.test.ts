import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { useTempGatewayDataDir } from "../helpers/env";
import { peekReservedTokensShared } from "../../src/core/gateway/accountGuardShared";

type Engine = typeof import("../../src/core/gateway/gatewayEngine");
type Store = typeof import("../../src/core/gateway/gatewayStore");
type Guard = typeof import("../../src/core/gateway/accountGuard");
type Health = typeof import("../../src/core/gateway/healthAgent");
type Loop = typeof import("../../src/core/gateway/rotationLoop");

let engine: Engine;
let store: Store;
let guard: Guard;
let health: Health;
let loop: Loop;

let upstream: http.Server;
let baseUrl = "";
let mode: "ok" | "slow" | "429" | "401" | "500" | "404" = "ok";
const calls: Array<{ path: string; auth?: string }> = [];

before(async () => {
  useTempGatewayDataDir("alo-rotation-");
  store = await import("../../src/core/gateway/gatewayStore");
  engine = await import("../../src/core/gateway/gatewayEngine");
  guard = await import("../../src/core/gateway/accountGuard");
  health = await import("../../src/core/gateway/healthAgent");
  loop = await import("../../src/core/gateway/rotationLoop");

  upstream = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      calls.push({ path: req.url || "/", auth: req.headers.authorization });
      const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(payload));
      };

      if (mode === "slow") {
        return setTimeout(
          () =>
            send(200, {
              choices: [{ message: { role: "assistant", content: "slow-rotation-ok" } }],
              usage: { prompt_tokens: 11, completion_tokens: 7 }
            }),
          150
        );
      }
      if (mode === "429") {
        return send(429, { error: { message: "rate limit exceeded" } }, { "retry-after": "2" });
      }
      if (mode === "401") {
        return send(401, { error: { message: "invalid api key" } });
      }
      if (mode === "500") {
        return send(503, { error: { message: "upstream unavailable" } });
      }
      if (mode === "404") {
        return send(404, { error: { message: "model not found" } });
      }
      if ((req.url || "").includes("/models")) {
        return send(200, { data: [{ id: "mock-model" }] });
      }
      return send(200, {
        choices: [{ message: { role: "assistant", content: "rotation-ok" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 }
      });
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`;
});

after(async () => {
  loop?.resetRotationLoopForTests();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

beforeEach(() => {
  guard.resetAccountGuardState();
});

/**
 * Each scenario gets its own gateway data directory. Every account in a test
 * shares the "custom" provider (the only provider allowed to target the
 * loopback mock), so without isolation an account from a previous test would
 * legitimately serve as fallback and mask the behaviour under test.
 */
function useIsolatedDataDir(label: string): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `alo-rot-${label}-`));
  process.env.ALO_GATEWAY_DATA_DIR = dir;
  guard.resetAccountGuardState();
}

async function makeAccount(opts: { label: string; quota?: number; rpm?: number }) {
  return store.upsertProviderAccount({
    provider: "custom",
    label: opts.label,
    secretKey: `sk-${opts.label}`,
    baseUrl,
    priority: 1,
    dailyTokenQuota: opts.quota ?? 1_000_000,
    rpmLimit: opts.rpm ?? 60
  });
}

async function makeKey(name: string) {
  const created = await store.createAloApiKey({
    name,
    scopes: ["chat"],
    dailyTokenQuota: 10_000_000
  });
  return created.key.id;
}

function chat(keyId: string, maxTokens = 100) {
  return engine.executeGatewayChat({
    model: "custom:mock-model",
    messages: [{ role: "user", content: "hello rotation" }],
    maxTokens,
    protocol: "openai",
    aloKeyId: keyId,
    aloKeyName: "rotation-test"
  });
}

function findAccount(id: string) {
  const account = store.loadGatewayStore().accounts.find((a) => a.id === id);
  assert.ok(account, `account ${id} not found`);
  return account!;
}

describe("rotation loop — quota reservations under concurrency", () => {
  it("never lets concurrent requests overspend a known account quota", async () => {
    useIsolatedDataDir("concurrent");
    // A slow upstream keeps all ten attempts in flight together, so the burst
    // really exercises reservation admission instead of serialising on latency.
    mode = "slow";
    const account = await makeAccount({ label: "concurrent-quota", quota: 500, rpm: 100 });
    const keyId = await makeKey("rotation-concurrent");

    const results = await Promise.all(Array.from({ length: 10 }, () => chat(keyId, 100)));
    mode = "ok";
    const stored = findAccount(account.id);

    assert.ok(stored.usedTokensToday <= 500, `account overspent: ${stored.usedTokensToday} > 500`);

    const successes = results.filter((r) => r.success);
    assert.ok(successes.length >= 1, "at least one request should fit in the quota");
    assert.ok(successes.length <= 4, `too many requests admitted: ${successes.length}`);
    assert.ok(
      results.some((r) => !r.success && r.trace.some((t) => t.reasonCode === "quota_exhausted")),
      "rejected requests must carry an explicit quota_exhausted reason"
    );
    assert.ok(
      results.filter((r) => !r.success).every((r) => r.statusCode === 429),
      "quota rejections surface as 429"
    );
    assert.deepEqual(guard.getOutstandingAccountReservations(), {}, "reservations released");
  });

  it("releases the reservation when the request ends, so later work can proceed", async () => {
    useIsolatedDataDir("release");
    mode = "ok";
    const account = await makeAccount({ label: "concurrent-release", quota: 1_000, rpm: 100 });
    const keyId = await makeKey("rotation-release");
    const first = await chat(keyId, 100);
    assert.equal(first.success, true, first.error);
    assert.equal(guard.getReservedAccountTokens(account.id), 0);
    const second = await chat(keyId, 100);
    assert.equal(second.success, true, second.error);
  });
});

describe("rotation loop — per-account RPM guard", () => {
  it("stops dispatching once the 60s window is full", async () => {
    useIsolatedDataDir("rpm");
    mode = "ok";
    const account = await makeAccount({ label: "rpm-guard", quota: 1_000_000, rpm: 2 });
    const keyId = await makeKey("rotation-rpm");
    const before = calls.length;

    const r1 = await chat(keyId, 20);
    const r2 = await chat(keyId, 20);
    const r3 = await chat(keyId, 20);

    assert.equal(r1.success, true, r1.error);
    assert.equal(r2.success, true, r2.error);
    assert.equal(r3.success, false);
    assert.equal(r3.statusCode, 429);
    assert.equal(calls.length - before, 2, "the third request was never dispatched");
    assert.ok(
      r3.trace.some((t) => t.reasonCode === "rate_limited"),
      `expected rate_limited, got ${JSON.stringify(r3.trace.map((t) => t.reasonCode))}`
    );
    assert.equal(account.rpmLimit, 2);
  });

  it("reports a retry hint from the local RPM decision", () => {
    const first = guard.consumeAccountRateLimit("acct-rpm-unit", 1, 1_000);
    const second = guard.consumeAccountRateLimit("acct-rpm-unit", 1, 1_500);
    assert.equal(first.allowed, true);
    assert.equal(second.allowed, false);
    assert.equal(second.retryAfterMs, 59_500);
    const peek = guard.peekAccountRateLimit("acct-rpm-unit", 1, 1_500);
    assert.equal(peek.allowed, false);
    // An unknown limit is not enforced and never reported as a limit.
    assert.equal(guard.peekAccountRateLimit("acct-unknown", 0).limit, 0);
  });
});

describe("rotation loop — upstream failure semantics", () => {
  it("honors Retry-After for a 429 and cools the account down", async () => {
    useIsolatedDataDir("retry-after");
    mode = "429";
    const account = await makeAccount({ label: "retry-after", quota: 1_000_000, rpm: 100 });
    const keyId = await makeKey("rotation-retry-after");
    const before = Date.now();

    const result = await chat(keyId, 50);
    assert.equal(result.success, false);
    assert.equal(result.statusCode, 429);

    const stored = findAccount(account.id);
    assert.equal(stored.healthStatus, "degraded");
    assert.equal(stored.needsReauth, false);
    assert.ok(stored.cooldownUntil !== undefined, "cooldown must be set");
    assert.ok(
      stored.cooldownUntil! >= before + 1_000 && stored.cooldownUntil! <= before + 3_000,
      `Retry-After was not honored (cooldown=${stored.cooldownUntil! - before}ms)`
    );

    const events = store.listRotationEvents(50).filter((e) => e.accountId === account.id);
    assert.ok(
      events.some((e) => e.reasonCode === "rate_limited" && e.action === "cool_down"),
      "a rotation event records the rate limit decision"
    );

    const hitsBefore = calls.length;
    const second = await chat(keyId, 50);
    assert.equal(calls.length, hitsBefore, "a cooling account is not retried");
    assert.equal(second.success, false);
    assert.equal(second.statusCode, 429);
  });

  it("treats 401 as revoked credentials, not quota exhaustion", async () => {
    useIsolatedDataDir("revoked");
    mode = "401";
    const account = await makeAccount({ label: "revoked", quota: 1_000_000, rpm: 100 });
    const keyId = await makeKey("rotation-401");

    const result = await chat(keyId, 50);
    assert.equal(result.success, false);

    const stored = findAccount(account.id);
    assert.equal(stored.needsReauth, true);
    assert.equal(stored.healthStatus, "needs_reauth");
    assert.equal(stored.cooldownUntil, undefined, "auth failures must not masquerade as a cooldown");

    const events = store.listRotationEvents(50).filter((e) => e.accountId === account.id);
    assert.ok(events.some((e) => e.reasonCode === "auth_revoked" && e.action === "require_reauth"));

    const hitsBefore = calls.length;
    const second = await chat(keyId, 50);
    assert.equal(calls.length, hitsBefore, "a revoked credential is never retried");
    assert.equal(second.statusCode, 401);
  });

  it("does not poison an account for a 404 model mismatch", async () => {
    useIsolatedDataDir("404");
    mode = "404";
    const account = await makeAccount({ label: "model-mismatch", quota: 1_000_000, rpm: 100 });
    const keyId = await makeKey("rotation-404");

    const result = await chat(keyId, 50);
    assert.equal(result.success, false);
    assert.ok(result.trace.some((t) => t.reasonCode === "model_unavailable"));

    const stored = findAccount(account.id);
    assert.equal(stored.needsReauth, false);
    assert.equal(stored.cooldownUntil, undefined);
    assert.equal(stored.healthStatus, "unverified");
    assert.equal(stored.consecutiveErrors, 0);
  });
});

describe("health agent — agentic sweep decisions", () => {
  it("probes due accounts and keyless endpoints, applying explainable decisions", async () => {
    useIsolatedDataDir("sweep");
    const accounts = {
      ok: await makeAccount({ label: "sweep-ok" }),
      limited: await makeAccount({ label: "sweep-limited" }),
      revoked: await makeAccount({ label: "sweep-revoked" }),
      offline: await makeAccount({ label: "sweep-offline" }),
      mismatch: await makeAccount({ label: "sweep-mismatch" })
    };
    const probeCounts = new Map<string, number>();
    const now = Date.now();

    const result = await health.runHealthSweep({
      accountIds: Object.values(accounts).map((a) => a.id),
      source: "manual",
      maxAccounts: 10,
      maxEndpoints: 2,
      concurrency: 2,
      now: () => now,
      probeAccount: async (accountId) => {
        probeCounts.set(accountId, (probeCounts.get(accountId) || 0) + 1);
        if (accountId === accounts.ok.id) return { ok: true, statusCode: 200, latencyMs: 12 };
        if (accountId === accounts.limited.id) {
          return {
            ok: false,
            statusCode: 429,
            latencyMs: 9,
            retryAfterMs: 120_000,
            error: "rate limit exceeded"
          };
        }
        if (accountId === accounts.revoked.id) {
          return { ok: false, statusCode: 401, latencyMs: 5, error: "invalid api key" };
        }
        if (accountId === accounts.offline.id) {
          return { ok: false, statusCode: 503, latencyMs: 20, error: "upstream unavailable" };
        }
        return { ok: false, statusCode: 404, latencyMs: 7, error: "model not found" };
      },
      probeEndpoint: async (target) =>
        target.providerId === "9router"
          ? { ok: true, statusCode: 200, latencyMs: 3, modelCount: 4 }
          : { ok: false, statusCode: 0, latencyMs: 2, error: "connect ECONNREFUSED" }
    });

    assert.equal(result.summary.accountsChecked, 5);
    assert.equal(result.summary.probesFailed, 4);
    assert.equal(result.summary.accountsRecovered, 1);
    assert.equal(result.summary.accountsCooledDown, 2);
    assert.equal(result.summary.accountsRequiringReauth, 1);
    assert.equal(result.summary.endpointsChecked, 2);

    const byId = new Map(result.accounts.map((a) => [a.accountId, a]));
    assert.equal(byId.get(accounts.ok.id)!.healthStatus, "healthy");
    assert.equal(byId.get(accounts.ok.id)!.action, "recover");
    assert.equal(byId.get(accounts.revoked.id)!.action, "require_reauth");
    assert.equal(byId.get(accounts.revoked.id)!.healthStatus, "needs_reauth");
    assert.equal(byId.get(accounts.mismatch.id)!.action, "keep");
    assert.equal(byId.get(accounts.mismatch.id)!.healthStatus, "unverified");
    assert.ok(byId.get(accounts.limited.id)!.rationale.includes("Retry-After"));

    const limited = findAccount(accounts.limited.id);
    assert.ok(limited.cooldownUntil !== undefined);
    assert.ok(
      Math.abs((limited.cooldownUntil ?? 0) - (now + 120_000)) <= 2,
      "cooldown follows the provider Retry-After"
    );
    assert.equal(limited.healthStatus, "degraded");

    const offline = findAccount(accounts.offline.id);
    assert.ok((offline.cooldownUntil ?? 0) > now);
    assert.equal(offline.healthStatus, "unhealthy");

    const mismatch = findAccount(accounts.mismatch.id);
    assert.equal(mismatch.cooldownUntil, undefined);
    assert.equal(mismatch.healthStatus, "unverified", "404 restored the pre-probe health");

    const revoked = findAccount(accounts.revoked.id);
    assert.equal(revoked.needsReauth, true);
    assert.equal(revoked.cooldownUntil, undefined);

    const rotation = store.getRotationStateView();
    assert.ok(rotation.events.length >= 5, "a rotation event is recorded per decision");
    assert.equal(rotation.lastSweepSummary?.accountsChecked, 5);
    assert.equal(rotation.endpointHealth.length, 2);
    const endpointStatuses = rotation.endpointHealth.map((e) => e.status).sort();
    assert.deepEqual(endpointStatuses, ["healthy", "unhealthy"]);

    // Second sweep in the same window must not re-probe a healthy account, a
    // cooling account, or a revoked one (unless explicitly requested).
    const before = new Map(probeCounts);
    const endpointsFirst = rotation.endpointHealth.map((e) => e.providerId).sort();
    const second = await health.runHealthSweep({
      accountIds: Object.values(accounts).map((a) => a.id),
      source: "manual",
      maxAccounts: 10,
      maxEndpoints: 2,
      concurrency: 2,
      now: () => now + 5_000,
      probeAccount: async (accountId) => {
        probeCounts.set(accountId, (probeCounts.get(accountId) || 0) + 1);
        return { ok: true, statusCode: 200, latencyMs: 5 };
      },
      probeEndpoint: async () => ({ ok: true, statusCode: 200, latencyMs: 2, modelCount: 1 })
    });

    assert.equal(
      probeCounts.get(accounts.ok.id),
      before.get(accounts.ok.id),
      "healthy account was not re-probed"
    );
    assert.equal(
      probeCounts.get(accounts.revoked.id),
      before.get(accounts.revoked.id),
      "revoked account skipped"
    );
    assert.equal(
      probeCounts.get(accounts.mismatch.id),
      (before.get(accounts.mismatch.id) || 0) + 1,
      "unverified account re-probed"
    );
    assert.equal(second.summary.accountsChecked, 1);
    const endpointsSecond = second.endpoints.map((e) => e.providerId).sort();
    assert.notDeepEqual(endpointsSecond, endpointsFirst, "endpoint rotation advances to the next targets");
  });
});

describe("health agent — keyless endpoint health", () => {
  it("maps endpoint probe outcomes to explicit health states", async () => {
    useIsolatedDataDir("endpoints");
    const statuses = [401, 429, 503];
    let index = 0;

    const report = await health.runHealthSweep({
      source: "manual",
      maxAccounts: 0,
      maxEndpoints: 3,
      concurrency: 3,
      probeEndpoint: async () => {
        const status = statuses[index++ % statuses.length];
        return { ok: false, statusCode: status, latencyMs: 3, error: `HTTP ${status}` };
      }
    });

    assert.equal(report.summary.accountsChecked, 0);
    assert.equal(report.summary.endpointsChecked, 3);
    assert.deepEqual(
      report.endpoints.map((e) => e.status).sort(),
      ["degraded", "unhealthy", "unverified"],
      "401 -> unverified (credentials required), 429 -> degraded, 5xx -> unhealthy"
    );

    const stored = store.getRotationStateView().endpointHealth;
    assert.equal(stored.length, 3);
    assert.ok(
      store.listRotationEvents(10).some((e) => e.provider && e.accountLabel?.includes("keyless endpoint")),
      "an endpoint status change is recorded as a rotation event"
    );
  });

  it("keeps worker output ordered while bounding concurrency", async () => {
    const ordered = await health.mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 2);
    assert.deepEqual(ordered, [2, 4, 6, 8, 10]);
    assert.deepEqual(await health.mapWithConcurrency([], 3, async () => 1), []);
  });
});

describe("rotation loop — scheduler", () => {
  it("clamps configuration from the environment", () => {
    const config = loop.readRotationLoopConfig({
      ALO_ROTATION_LOOP_ENABLED: "true",
      ALO_ROTATION_LOOP_INTERVAL_MS: "1000",
      ALO_ROTATION_CONCURRENCY: "99",
      ALO_ROTATION_MAX_ACCOUNTS: "0"
    } as NodeJS.ProcessEnv);
    assert.equal(config.enabled, true);
    assert.equal(config.intervalMs, 15_000, "interval clamped to the floor");
    assert.equal(config.concurrency, 8, "concurrency clamped to the ceiling");
    assert.equal(config.maxAccountsPerTick, 1, "account cap clamped to 1");

    const defaults = loop.readRotationLoopConfig({} as NodeJS.ProcessEnv);
    assert.equal(defaults.enabled, false, "feature flag defaults to OFF");
    assert.equal(defaults.intervalMs, 120_000);
  });

  it("starts, runs a single-flight tick, and stops cleanly", async () => {
    useIsolatedDataDir("scheduler");
    loop.resetRotationLoopForTests();
    const started = loop.startRotationLoop({
      force: true,
      config: {
        intervalMs: 60_000,
        initialDelayMs: 60_000,
        maxAccountsPerTick: 3,
        maxEndpointsPerTick: 0,
        concurrency: 2
      }
    });
    assert.equal(started.started, true);
    assert.equal(started.status.running, true);
    assert.ok(started.status.nextTickAt);

    const p1 = loop.runRotationTickNow({ source: "manual" });
    const p2 = loop.runRotationTickNow({ source: "manual" });
    assert.equal(p1, p2, "overlapping ticks share one in-flight sweep");

    const result = await p1;
    assert.equal(result.accepted, true);
    assert.equal(result.ok, true, result.error);
    assert.ok(result.report);

    const status = loop.getRotationLoopStatus();
    assert.ok(status.tickCount >= 1);
    assert.equal(status.history.length, 1);
    assert.equal(status.lastTick?.ok, true);
    assert.ok(status.lastReport);

    const stopped = loop.stopRotationLoop();
    assert.equal(stopped.running, false);
    assert.equal(stopped.nextTickAt, undefined);

    const refused = await loop.runRotationTickNow();
    assert.equal(refused.accepted, false);
    assert.equal(refused.reason, "loop_stopped");
  });

  it("does not autostart when the feature flag is off", () => {
    useIsolatedDataDir("flag");
    loop.resetRotationLoopForTests();
    const started = loop.startRotationLoop();
    assert.equal(started.started, false);
    assert.equal(started.reason, "disabled");
  });
});

describe("rotation loop — scheduled tick lease", () => {
  it("lets exactly one of two simultaneous scheduled ticks sweep", async () => {
    useIsolatedDataDir("lease");
    const previous = process.env.ALO_ROTATION_MAX_ENDPOINTS;
    process.env.ALO_ROTATION_MAX_ENDPOINTS = "0";
    try {
      loop.resetRotationLoopForTests();
      loop.startRotationLoop({
        force: true,
        config: { intervalMs: 120_000, initialDelayMs: 120_000 }
      });
      const [first, second] = await Promise.all([
        loop.runScheduledTickWithLease(),
        loop.runScheduledTickWithLease()
      ]);
      const results = [first, second];
      assert.equal(results.filter((result) => result.accepted).length, 1);
      const skipped = results.find((result) => !result.accepted) as { reason?: string };
      assert.equal(skipped.reason, "already_running");
      const status = loop.getRotationLoopStatus();
      assert.equal(status.skippedDuplicateTicks, 1);
      assert.ok(status.lastLeaseSkippedAt);

      // The lease is released after the tick, so the next interval can sweep.
      const next = await loop.runScheduledTickWithLease();
      assert.equal(next.accepted, true);
      loop.stopRotationLoop();
    } finally {
      if (previous === undefined) delete process.env.ALO_ROTATION_MAX_ENDPOINTS;
      else process.env.ALO_ROTATION_MAX_ENDPOINTS = previous;
    }
  });

  it("runs a startup sweep immediately when the operator asks for one", async () => {
    useIsolatedDataDir("startup-immediate");
    const previous = process.env.ALO_ROTATION_MAX_ENDPOINTS;
    process.env.ALO_ROTATION_MAX_ENDPOINTS = "0";
    try {
      loop.resetRotationLoopForTests();
      const started = loop.startRotationLoop({
        force: true,
        runImmediately: true,
        config: { intervalMs: 60_000, initialDelayMs: 60_000 }
      });
      assert.equal(started.started, true);
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline && loop.getRotationLoopStatus().tickCount === 0) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const status = loop.getRotationLoopStatus();
      assert.ok(status.tickCount >= 1, "runImmediately performed a sweep before the first interval");
      assert.equal(status.running, true);
      assert.ok(status.nextTickAt, "the regular schedule continues after the startup sweep");
      loop.stopRotationLoop();
    } finally {
      if (previous === undefined) delete process.env.ALO_ROTATION_MAX_ENDPOINTS;
      else process.env.ALO_ROTATION_MAX_ENDPOINTS = previous;
    }
  });
});

describe("rotation loop — forced manual tick", () => {
  it("runs a tick while the scheduler is stopped when forced", async () => {
    useIsolatedDataDir("forced");
    const previous = process.env.ALO_ROTATION_MAX_ENDPOINTS;
    process.env.ALO_ROTATION_MAX_ENDPOINTS = "0";
    try {
      loop.resetRotationLoopForTests();
      const result = await loop.runRotationTickNow({ source: "manual", force: true });
      assert.equal(result.accepted, true);
      assert.equal(result.ok, true, result.error);
      assert.equal(loop.isRotationLoopRunning(), false, "a forced tick does not start the scheduler");

      const status = loop.getRotationLoopStatus();
      assert.equal(status.accountsTracked, 0);
      assert.equal(status.endpointsTracked, 0);
      assert.ok(status.history.length >= 1);
    } finally {
      if (previous === undefined) delete process.env.ALO_ROTATION_MAX_ENDPOINTS;
      else process.env.ALO_ROTATION_MAX_ENDPOINTS = previous;
      loop.resetRotationLoopForTests();
    }
  });
});

describe("rotation loop — reservation lifecycle during a live attempt", () => {
  it("holds the estimate until completed usage is committed, then releases it", async () => {
    useIsolatedDataDir("hold");
    mode = "slow";
    try {
      const account = await makeAccount({ label: "hold-reservation", quota: 100_000, rpm: 100 });
      const keyId = await makeKey("rotation-hold");

      const pending = chat(keyId, 100);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.ok(
        peekReservedTokensShared(account.id) > 0,
        "in-flight attempt must hold a quota reservation"
      );
      assert.equal(findAccount(account.id).usedTokensToday, 0, "nothing is committed before the call ends");

      const result = await pending;
      assert.equal(result.success, true, result.error);
      assert.equal(peekReservedTokensShared(account.id), 0, "reservation released after commit");
      assert.equal(findAccount(account.id).usedTokensToday, 18, "provider-reported usage committed");
    } finally {
      mode = "ok";
    }
  });
});

describe("rotation loop — scheduler failure containment and lifecycle", () => {
  it("counts a failed sweep, keeps ticking, and clears the failure on recovery", async () => {
    useIsolatedDataDir("tick-failure");
    loop.resetRotationLoopForTests();
    const dir = process.env.ALO_GATEWAY_DATA_DIR!;
    assert.ok(dir, "isolated data dir");

    fs.chmodSync(dir, 0o500);
    try {
      const failed = await loop.runRotationTickNow({ force: true });
      assert.equal(failed.ok, false, "a write failure must surface as a failed tick");
      assert.ok(failed.error, "failure is explained");
    } finally {
      fs.chmodSync(dir, 0o700);
    }

    const afterFailure = loop.getRotationLoopStatus();
    assert.equal(afterFailure.failureCount, 1);
    assert.equal(afterFailure.tickCount, 1);
    assert.equal(afterFailure.history[0].ok, false);
    assert.ok(afterFailure.lastError);

    const recovered = await loop.runRotationTickNow({ force: true });
    assert.equal(recovered.ok, true, recovered.error);
    const afterRecovery = loop.getRotationLoopStatus();
    assert.equal(afterRecovery.failureCount, 1, "failure history is preserved");
    assert.equal(afterRecovery.tickCount, 2);
    assert.equal(afterRecovery.lastError, undefined, "a good tick clears the error");
  });

  it("coalesces concurrent ticks instead of running overlapping sweeps", async () => {
    useIsolatedDataDir("single-flight");
    loop.resetRotationLoopForTests();

    const first = loop.runRotationTickNow({ force: true });
    const second = loop.runRotationTickNow({ force: true });
    assert.equal(first, second, "the second caller receives the in-flight promise");

    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.accepted, true);
    assert.equal(a.ok, b.ok);
    assert.equal(loop.getRotationLoopStatus().tickCount, 1, "one sweep, not two");
    assert.equal(loop.getRotationLoopStatus().inFlight, false);
  });

  it("starts, refuses a duplicate start, stops and restarts without stacking timers", () => {
    useIsolatedDataDir("lifecycle");
    loop.resetRotationLoopForTests();

    const started = loop.startRotationLoop({
      force: true,
      config: { initialDelayMs: 120_000, intervalMs: 120_000 }
    });
    assert.equal(started.started, true);
    assert.equal(started.status.running, true);
    assert.ok(started.status.nextTickAt, "a next tick is scheduled");

    const duplicate = loop.startRotationLoop({ force: true });
    assert.equal(duplicate.started, false);
    assert.equal(duplicate.reason, "already_running");
    const onceStopped = loop.stopRotationLoop();
    assert.equal(onceStopped.running, false);
    assert.equal(onceStopped.nextTickAt, undefined);

    const restarted = loop.startRotationLoop({
      force: true,
      config: { initialDelayMs: 120_000, intervalMs: 120_000 }
    });
    assert.equal(restarted.started, true);
    assert.equal(restarted.status.tickCount, 0, "a restart starts from a clean tick counter");
    loop.stopRotationLoop();
    assert.equal(loop.getRotationLoopStatus().running, false);
  });

  it("keeps a revoked account out of rotation without flooding the audit log", async () => {
    useIsolatedDataDir("revoked-audit");
    mode = "401";
    try {
      const account = await makeAccount({ label: "revoked-scheduled" });
      const auditBefore = store.loadGatewayStore().auditLogs.length;

      const report = await health.runHealthSweep({
        source: "scheduled_sweep",
        maxAccounts: 5,
        maxEndpoints: 0,
        concurrency: 1
      });
      assert.equal(report.summary.accountsChecked, 1);
      assert.equal(report.summary.accountsRequiringReauth, 1);
      assert.equal(findAccount(account.id).needsReauth, true);
      assert.equal(
        store.loadGatewayStore().auditLogs.length,
        auditBefore,
        "an unattended sweep must not write admin audit entries"
      );
      assert.equal(store.getCandidateAccountsForProvider("custom", "round_robin").length, 0);

      const recheck = await health.runHealthSweep({
        source: "manual",
        maxAccounts: 5,
        maxEndpoints: 0,
        concurrency: 1,
        includeNeedsReauth: true
      });
      assert.equal(recheck.summary.accountsChecked, 1, "explicit recheck includes revoked accounts");
      assert.equal(findAccount(account.id).needsReauth, true);
    } finally {
      mode = "ok";
    }
  });
});

describe("health agent — endpoint classification matrix", () => {
  it("classifies every endpoint outcome and emits events only when the state changes", async () => {
    useIsolatedDataDir("endpoint-matrix");
    const expected: Record<string, { status: string; probe: () => Promise<any> }> = {
      "9router": {
        status: "healthy",
        probe: async () => ({ ok: true, statusCode: 200, latencyMs: 2, modelCount: 3 })
      },
      omniroute: {
        status: "unverified",
        probe: async () => ({ ok: false, statusCode: 401, latencyMs: 2, error: "invalid api key" })
      },
      ollama: {
        status: "degraded",
        probe: async () => ({ ok: false, statusCode: 402, latencyMs: 2, error: "insufficient quota" })
      },
      vllm: {
        status: "unverified",
        probe: async () => ({ ok: false, statusCode: 404, latencyMs: 2, error: "not found" })
      },
      lmstudio: {
        status: "unhealthy",
        probe: async () => ({ ok: false, statusCode: 503, latencyMs: 2, error: "unavailable" })
      },
      custom: {
        status: "unhealthy",
        probe: async () => ({ ok: false, statusCode: 0, latencyMs: 2, error: "ECONNREFUSED" })
      }
    };
    const probeEndpoint = async (target: { providerId: string }) => {
      const entry = expected[target.providerId];
      assert.ok(entry, `unexpected endpoint candidate ${target.providerId}`);
      return entry.probe();
    };

    const first = await health.runHealthSweep({
      source: "manual",
      maxAccounts: 0,
      maxEndpoints: 6,
      concurrency: 2,
      probeEndpoint
    });
    assert.equal(first.summary.endpointsChecked, 6);
    assert.equal(first.summary.endpointsHealthy, 1);
    assert.equal(first.summary.endpointsUnreachable, 2, "unavailable + network failures");
    const statusById = new Map(first.endpoints.map((e) => [e.providerId, e.status]));
    for (const [providerId, entry] of Object.entries(expected)) {
      assert.equal(statusById.get(providerId), entry.status, `${providerId} status`);
    }

    const endpointEvents = () =>
      store.loadGatewayStore().rotation.events.filter((e) => e.accountId === undefined).length;
    const eventsAfterFirst = endpointEvents();
    assert.ok(eventsAfterFirst >= 6, "each first-time endpoint decision is recorded");

    const second = await health.runHealthSweep({
      source: "manual",
      maxAccounts: 0,
      maxEndpoints: 6,
      concurrency: 2,
      probeEndpoint
    });
    assert.equal(second.summary.endpointsChecked, 6);
    assert.equal(endpointEvents(), eventsAfterFirst, "unchanged endpoints do not spam rotation history");
  });
});

describe("health agent — sweep selection boundaries", () => {
  it("skips a cooling account until the cooldown expires and never probes an inactive account", async () => {
    useIsolatedDataDir("cooldown-boundary");
    const cooling = await makeAccount({ label: "cooling-boundary" });
    const inactive = await store.upsertProviderAccount({
      provider: "custom",
      label: "inactive-boundary",
      secretKey: "sk-inactive-boundary",
      baseUrl,
      isActive: false
    });
    await store.applyAccountHealthDecision({
      accountId: cooling.id,
      healthStatus: "degraded",
      cooldownUntil: 10_000,
      action: "cool_down",
      reasonCode: "rate_limited",
      confidence: 0.9,
      rationale: "test cooldown"
    });

    const probed: string[] = [];
    const probeAccount = async (accountId: string) => {
      probed.push(accountId);
      return { ok: true, statusCode: 200, latencyMs: 1 };
    };

    const duringCooldown = await health.runHealthSweep({
      source: "manual",
      accountIds: [cooling.id, inactive.id],
      maxAccounts: 5,
      maxEndpoints: 0,
      concurrency: 1,
      now: () => 5_000,
      probeAccount
    });
    assert.equal(duringCooldown.summary.accountsChecked, 0);
    assert.deepEqual(probed, []);

    const afterCooldown = await health.runHealthSweep({
      source: "manual",
      accountIds: [cooling.id, inactive.id],
      maxAccounts: 5,
      maxEndpoints: 0,
      concurrency: 1,
      now: () => 20_000,
      probeAccount
    });
    assert.equal(afterCooldown.summary.accountsChecked, 1);
    assert.deepEqual(probed, [cooling.id], "inactive account is never probed");
  });

  it("caps a sweep at maxAccounts while reporting the backlog it considered", async () => {
    useIsolatedDataDir("sweep-cap");
    const accounts = [
      await makeAccount({ label: "cap-1" }),
      await makeAccount({ label: "cap-2" }),
      await makeAccount({ label: "cap-3" })
    ];
    const report = await health.runHealthSweep({
      source: "manual",
      accountIds: accounts.map((a) => a.id),
      maxAccounts: 2,
      maxEndpoints: 0,
      concurrency: 2,
      probeAccount: async () => ({ ok: true, statusCode: 200, latencyMs: 1 })
    });
    assert.equal(report.summary.accountsConsidered, 3);
    assert.equal(report.summary.accountsChecked, 2);

    // The remaining account is picked up on the next sweep (no starvation).
    const next = await health.runHealthSweep({
      source: "manual",
      accountIds: accounts.map((a) => a.id),
      maxAccounts: 5,
      maxEndpoints: 0,
      concurrency: 2,
      probeAccount: async () => ({ ok: true, statusCode: 200, latencyMs: 1 })
    });
    assert.equal(next.summary.accountsChecked, 1);
  });

  it("contains a throwing probe as a failed probe instead of failing the sweep", async () => {
    useIsolatedDataDir("probe-throws");
    const account = await makeAccount({ label: "probe-throws" });
    const report = await health.runHealthSweep({
      source: "manual",
      accountIds: [account.id],
      maxAccounts: 5,
      maxEndpoints: 0,
      concurrency: 1,
      probeAccount: async () => {
        throw new Error("socket hang up");
      }
    });
    assert.equal(report.summary.accountsChecked, 1);
    assert.equal(report.summary.probesFailed, 1);
    assert.equal(report.accounts[0].action, "cool_down");
    assert.equal(findAccount(account.id).healthStatus, "unhealthy");
  });
});

describe("health agent — probe target safety", () => {
  it("refuses unsafe endpoint probe targets before any network call", async () => {
    const targets = [
      "http://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      "http://127.0.0.1:11434/v1/models",
      "http://[::1]:8080/v1/models"
    ];
    for (const modelsEndpoint of targets) {
      const result = await health.defaultProbeFreeEndpoint({
        providerId: "unsafe",
        name: "unsafe",
        category: "test",
        modelsEndpoint,
        allowPrivate: false
      });
      assert.equal(result.ok, false, `${modelsEndpoint} must not be probed`);
      assert.match(String(result.error), /Blocked|unsafe|Invalid/i, `${modelsEndpoint} is explained`);
    }
  });

  it("allows an explicitly registered local endpoint only when private access is granted", async () => {
    // The registry marks the local/self-hosted runners as allowPrivate; the
    // same loopback target is rejected for every other provider (asserted above).
    const target = new URL(baseUrl);
    const result = await health.defaultProbeFreeEndpoint({
      providerId: "custom",
      name: "loopback",
      category: "local_gpu",
      modelsEndpoint: `${target.origin}/v1/models`,
      allowPrivate: true
    });
    assert.equal(result.ok, true, result.error);
  });
});
