import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");
let guard: typeof import("../../src/core/gateway/accountGuard");

before(async () => {
  useTempGatewayDataDir("alo-rotation-store-");
  store = await import("../../src/core/gateway/gatewayStore");
  guard = await import("../../src/core/gateway/accountGuard");

  // A store written by a previous release has no `rotation` section at all.
  const legacy = {
    version: 2,
    keys: [],
    accounts: [],
    combos: [],
    proxies: [],
    ledger: [],
    auditLogs: [],
    videoJobs: []
  };
  fs.writeFileSync(path.join(store.getGatewayDataDir(), "alo_gateway_store.json"), JSON.stringify(legacy), {
    mode: 0o600
  });
});

describe("rotation store — backward-compatible persistence", () => {
  it("upgrades a legacy store with an empty rotation section", () => {
    const loaded = store.loadGatewayStore();
    assert.deepEqual(loaded.rotation.events, []);
    assert.deepEqual(loaded.rotation.endpointHealth, {});
    const snapshot = store.getPublicGatewaySnapshot();
    assert.ok(snapshot.rotation, "snapshot exposes rotation state");
    assert.deepEqual(snapshot.rotation.events, []);
    assert.deepEqual(snapshot.rotation.endpointHealth, []);
  });

  it("rejects malformed rotation state instead of silently accepting it", () => {
    assert.equal(store.validateStoreShape({ rotation: [] }), '"rotation" must be an object');
    assert.equal(
      store.validateStoreShape({ rotation: { events: "nope" } }),
      '"rotation.events" must be an array'
    );
    assert.equal(
      store.validateStoreShape({ rotation: { endpointHealth: [] } }),
      '"rotation.endpointHealth" must be an object'
    );
    assert.equal(store.validateStoreShape({ rotation: { events: [], endpointHealth: {} } }), null);
  });

  it("persists rotation events newest-first and survives a reload", async () => {
    const first = await store.appendRotationEvent({
      provider: "custom",
      accountId: "acct-1",
      accountLabel: "first",
      action: "cool_down",
      reasonCode: "rate_limited",
      healthStatus: "degraded",
      confidence: 0.9,
      rationale: "first event",
      source: "scheduled_sweep"
    });
    const second = await store.appendRotationEvent({
      provider: "custom",
      accountId: "acct-1",
      accountLabel: "first",
      action: "recover",
      reasonCode: "success",
      healthStatus: "healthy",
      confidence: 0.9,
      rationale: "second event",
      source: "scheduled_sweep"
    });

    const events = store.listRotationEvents(10);
    assert.equal(events[0].id, second.id);
    assert.equal(events[1].id, first.id);

    const reloaded = store.loadGatewayStore().rotation.events;
    assert.equal(reloaded[0].id, second.id, "rotation events are durable");
  });

  it("bounds the event feed", async () => {
    for (let i = 0; i < 205; i += 1) {
      await store.appendRotationEvent({
        provider: "custom",
        action: "keep",
        reasonCode: "success",
        healthStatus: "healthy",
        confidence: 0.5,
        rationale: `event ${i}`,
        source: "manual"
      });
    }
    assert.equal(store.loadGatewayStore().rotation.events.length, 200);
  });

  it("persists endpoint health and the last sweep summary", async () => {
    await store.recordFreeEndpointHealth({
      providerId: "ollama",
      name: "Ollama (Local GPU Server)",
      category: "local_gpu",
      status: "healthy",
      reasonCode: "success",
      lastCheckedAt: new Date().toISOString(),
      latencyMs: 4,
      modelCount: 2,
      detail: "ok"
    });
    await store.recordRotationSweep({
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 10,
      accountsConsidered: 1,
      accountsChecked: 1,
      accountsRecovered: 0,
      accountsCooledDown: 0,
      accountsRequiringReauth: 0,
      accountsUnchanged: 1,
      endpointsChecked: 1,
      endpointsHealthy: 1,
      endpointsUnreachable: 0,
      probesFailed: 0,
      errors: []
    });

    const view = store.getRotationStateView();
    assert.equal(view.endpointHealth.length, 1);
    assert.equal(view.endpointHealth[0].providerId, "ollama");
    assert.equal(view.lastSweepSummary?.accountsChecked, 1);
    assert.ok(view.lastSweepAt);
  });
});

describe("rotation store — account health decisions", () => {
  it("applies an agent decision and records it, unless events are suppressed", async () => {
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "decision-account",
      secretKey: "sk-decision"
    });
    const beforeLatest = store.listRotationEvents(1)[0]?.id;

    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "degraded",
      cooldownUntil: Date.now() + 60_000,
      action: "cool_down",
      reasonCode: "rate_limited",
      confidence: 0.9,
      rationale: "synthetic cooldown",
      source: "manual"
    });
    const afterDecision = store.listRotationEvents(1)[0];
    assert.notEqual(afterDecision.id, beforeLatest);
    assert.equal(afterDecision.accountId, account.id);
    assert.equal(afterDecision.reasonCode, "rate_limited");

    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "unverified",
      action: "keep",
      reasonCode: "model_unavailable",
      confidence: 0.7,
      rationale: "restore",
      emitEvent: false
    });
    assert.equal(store.listRotationEvents(1)[0].id, afterDecision.id, "suppressed event");

    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.healthStatus, "unverified");
  });

  it("returns a reset cooldown to unverified rather than healthy", async () => {
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "reset-cooldown",
      secretKey: "sk-reset"
    });
    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "degraded",
      cooldownUntil: Date.now() + 60_000,
      action: "cool_down",
      reasonCode: "provider_offline",
      confidence: 0.8,
      rationale: "offline"
    });
    await store.resetAccountCooldown(account.id);
    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.cooldownUntil, undefined);
    assert.equal(stored.healthStatus, "unverified");
  });

  it("explains why no account is eligible", async () => {
    guard.resetAccountGuardState();
    const provider = "custom";
    const account = await store.upsertProviderAccount({
      provider,
      label: "diagnose",
      secretKey: "sk-diagnose",
      dailyTokenQuota: 1_000,
      rpmLimit: 1
    });

    const fresh = store.diagnoseAccountShortfall(provider);
    assert.ok(["cooldown_active", "quota_exhausted", "rate_limited"].includes(fresh.reasonCode));

    const cooldown = await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "degraded",
      cooldownUntil: Date.now() + 60_000,
      action: "cool_down",
      reasonCode: "provider_offline",
      confidence: 0.8,
      rationale: "offline"
    });
    assert.ok(cooldown);
    assert.equal(store.diagnoseAccountShortfall(provider).reasonCode, "cooldown_active");

    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "needs_reauth",
      needsReauth: true,
      clearCooldown: true,
      action: "require_reauth",
      reasonCode: "auth_revoked",
      confidence: 0.99,
      rationale: "revoked"
    });
    assert.equal(store.diagnoseAccountShortfall(provider).reasonCode, "auth_revoked");
  });
});

describe("rotation store — guard lifecycle and usage accounting", () => {
  it("clears a stale re-auth flag after a successful authenticated call", async () => {
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "reauth-clears",
      secretKey: "sk-reauth-clears"
    });
    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "needs_reauth",
      needsReauth: true,
      action: "require_reauth",
      reasonCode: "auth_revoked",
      confidence: 0.99,
      rationale: "revoked"
    });
    assert.equal(store.loadGatewayStore().accounts.find((a) => a.id === account.id)!.needsReauth, true);

    await store.recordAccountOutcome({ accountId: account.id, success: true, tokensUsed: 12 });
    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.needsReauth, false, "a successful call proves the credential works");
    assert.equal(stored.healthStatus, "healthy");
    assert.equal(stored.usedTokensToday, 12);
  });

  it("reports exactly one actionable state for a revoked credential", async () => {
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "revoked-no-cooldown",
      secretKey: "sk-revoked"
    });
    await store.applyAccountHealthDecision({
      accountId: account.id,
      healthStatus: "degraded",
      cooldownUntil: Date.now() + 60_000,
      action: "cool_down",
      reasonCode: "provider_offline",
      confidence: 0.8,
      rationale: "offline"
    });
    await store.recordAccountOutcome({
      accountId: account.id,
      success: false,
      tokensUsed: 0,
      statusCode: 401,
      errorMsg: "invalid api key",
      reasonCode: "auth_revoked"
    });
    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.healthStatus, "needs_reauth");
    assert.equal(stored.needsReauth, true);
    assert.equal(stored.cooldownUntil, undefined, "waiting cannot fix a revoked key");
  });

  it("reads committed usage rolled to the current UTC day without writing", async () => {
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "usage-snapshot",
      secretKey: "sk-usage",
      dailyTokenQuota: 5_000,
      rpmLimit: 11
    });
    await store.mutateGatewayStore((current) => {
      const record = current.accounts.find((a) => a.id === account.id)!;
      record.usedTokensToday = 1_234;
      record.usageDayKey = "2000-01-01";
      return undefined;
    });

    const snapshot = store.getAccountUsageSnapshot(account.id);
    assert.deepEqual(snapshot, {
      found: true,
      usedTokensToday: 0,
      dailyTokenQuota: 5_000,
      rpmLimit: 11
    });
    // A read must not persist the roll.
    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.usedTokensToday, 1_234);
    assert.equal(stored.usageDayKey, "2000-01-01");
    assert.deepEqual(store.getAccountUsageSnapshot("missing-account"), {
      found: false,
      usedTokensToday: 0,
      dailyTokenQuota: 0,
      rpmLimit: 0
    });
  });

  it("exposes live guard telemetry in the public snapshot", async () => {
    guard.resetAccountGuardState();
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "telemetry",
      secretKey: "sk-telemetry",
      dailyTokenQuota: 10_000,
      rpmLimit: 7
    });
    guard.consumeAccountRateLimit(account.id, 7);
    guard.consumeAccountRateLimit(account.id, 7);
    const reservation = guard.reserveAccountTokens({
      accountId: account.id,
      estimatedTokens: 55,
      dailyTokenQuota: 10_000,
      usedTokensToday: 0
    });
    assert.equal(reservation.ok, true);

    const view = store.getPublicGatewaySnapshot().accounts.find((a) => a.id === account.id)!;
    assert.equal(view.rpmUsedLastMinute, 2);
    assert.equal(view.reservedTokensToday, 55);
    reservation.release();
    assert.equal(
      store.getPublicGatewaySnapshot().accounts.find((a) => a.id === account.id)!.reservedTokensToday,
      0
    );
  });
});
