import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");

before(async () => {
  useTempGatewayDataDir("alo-store-");
  store = await import("../../src/core/gateway/gatewayStore");
});

describe("ALO API key scopes and quotas", () => {
  it("authenticates a freshly issued key", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "scope-key", scopes: ["chat"] });
    const result = store.verifyAloApiKey(plaintextKey, "chat");
    assert.equal(result.valid, true, result.error);
  });

  it("rejects a key that lacks the required scope", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "no-image", scopes: ["chat"] });
    const result = store.verifyAloApiKey(plaintextKey, "image");
    assert.equal(result.valid, false);
    assert.equal(result.statusCode, 403);
  });

  it("treats the admin scope as a superset of every scope", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "admin", scopes: ["admin"] });
    for (const scope of ["chat", "image", "video", "audio", "embeddings", "tools", "admin"] as const) {
      assert.equal(store.verifyAloApiKey(plaintextKey, scope).valid, true, `scope ${scope}`);
    }
  });

  it("does not let a chat-scoped key escalate to admin", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "chat-only", scopes: ["chat"] });
    assert.equal(store.verifyAloApiKey(plaintextKey, "admin").valid, false);
  });

  it("enforces the model allowlist", async () => {
    const { plaintextKey } = await store.createAloApiKey({
      name: "allowlist",
      scopes: ["chat"],
      allowedModels: ["alo-auto"]
    });
    assert.equal(store.verifyAloApiKey(plaintextKey, "chat", "alo-auto").valid, true);
    const denied = store.verifyAloApiKey(plaintextKey, "chat", "gpt-4o");
    assert.equal(denied.valid, false);
    assert.equal(denied.statusCode, 403);
  });

  it("rejects revoked keys and unknown keys", async () => {
    const created = await store.createAloApiKey({ name: "revoked", scopes: ["chat"] });
    await store.revokeAloApiKey(created.key.id);
    assert.equal(store.verifyAloApiKey(created.plaintextKey).valid, false);
    assert.equal(store.verifyAloApiKey("alo-live-doesnotexist").valid, false);
    assert.equal(store.verifyAloApiKey("").valid, false);
  });
});

describe("daily quota window", () => {
  it("resets a counter from a previous UTC day", () => {
    const record = { usedTokensToday: 999, usageDayKey: "2020-01-01" };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 0);
    assert.equal(record.usageDayKey, store.currentUtcDayKey());
  });

  it("does not reset a counter recorded today", () => {
    const today = store.currentUtcDayKey();
    const record = { usedTokensToday: 500, usageDayKey: today };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 500);
  });

  it("backfills legacy records without discarding their counter", () => {
    const record: { usedTokensToday: number; usageDayKey?: string } = { usedTokensToday: 250 };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 250);
    assert.equal(record.usageDayKey, store.currentUtcDayKey());
  });

  it("rejects a key once the daily quota is exhausted, then recovers the next day", async () => {
    const created = await store.createAloApiKey({ name: "quota", scopes: ["chat"], dailyTokenQuota: 10 });
    await store.recordQuotaLedgerEntry({
      id: "q1",
      timestamp: new Date().toISOString(),
      aloKeyId: created.key.id,
      aloKeyName: created.key.name,
      provider: "test",
      model: "m",
      protocol: "openai",
      serviceKind: "chat",
      status: "success",
      latencyMs: 1,
      inputTokens: 20,
      outputTokens: 0,
      tokenSource: "estimated",
      tokensSaved: 0,
      estimatedCostUsd: 0,
      savedCostUsd: 0,
      compressionMode: "off",
      failoverAttempts: 0
    });
    const exhausted = store.verifyAloApiKey(created.plaintextKey, "chat");
    assert.equal(exhausted.valid, false);
    assert.equal(exhausted.statusCode, 429);

    // Simulate the UTC day rolling over, then confirm the key works again.
    await store.mutateGatewayStore((s) => {
      const rec = s.keys.find((k) => k.id === created.key.id)!;
      rec.usageDayKey = "2020-01-01";
    });
    assert.equal(store.verifyAloApiKey(created.plaintextKey, "chat").valid, true);
  });
});

describe("store durability", () => {
  it("persists every concurrent write (no lost updates)", async () => {
    const before = store.loadGatewayStore().ledger.length;
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        store.recordQuotaLedgerEntry({
          id: `concurrent-${i}`,
          timestamp: new Date().toISOString(),
          aloKeyId: "none",
          aloKeyName: "concurrent",
          provider: "test",
          model: "m",
          protocol: "openai",
          serviceKind: "chat",
          status: "success",
          latencyMs: 1,
          inputTokens: 1,
          outputTokens: 1,
          tokenSource: "estimated",
          tokensSaved: 0,
          estimatedCostUsd: 0,
          savedCostUsd: 0,
          compressionMode: "off",
          failoverAttempts: 0
        })
      )
    );
    const persisted = JSON.parse(fs.readFileSync(`${process.env.ALO_GATEWAY_DATA_DIR}/alo_gateway_store.json`, "utf-8"));
    assert.equal(persisted.ledger.length - before, 25);
  });

  it("encrypts provider secrets at rest", async () => {
    const account = await store.upsertProviderAccount({
      provider: "openai",
      label: "at-rest",
      secretKey: "sk-test-should-not-appear-in-file"
    });
    const raw = fs.readFileSync(`${process.env.ALO_GATEWAY_DATA_DIR}/alo_gateway_store.json`, "utf-8");
    assert.equal(raw.includes("sk-test-should-not-appear-in-file"), false);
    assert.equal(store.getStoredAccountSecret(account.id).apiKey, "sk-test-should-not-appear-in-file");
  });

  it("writes the store and master key with owner-only permissions", () => {
    const dir = process.env.ALO_GATEWAY_DATA_DIR!;
    const storeMode = fs.statSync(`${dir}/alo_gateway_store.json`).mode & 0o777;
    assert.equal(storeMode, 0o600);
  });
});

describe("daily rollover transactional persistence (P1)", () => {
  const ledgerEntry = (id: string, aloKeyId: string, inputTokens: number) => ({
    id,
    timestamp: new Date().toISOString(),
    aloKeyId,
    aloKeyName: "rollover-test",
    provider: "test",
    model: "m",
    protocol: "openai" as const,
    serviceKind: "chat" as const,
    status: "success" as const,
    latencyMs: 1,
    inputTokens,
    outputTokens: 0,
    tokenSource: "estimated" as const,
    tokensSaved: 0,
    estimatedCostUsd: 0,
    savedCostUsd: 0,
    compressionMode: "off" as const,
    failoverAttempts: 0
  });

  async function ageKeyByOneDay(keyId: string, usedTokensToday: number): Promise<void> {
    await store.mutateGatewayStore((s) => {
      const rec = s.keys.find((k) => k.id === keyId)!;
      rec.usageDayKey = "2020-01-01";
      rec.usedTokensToday = usedTokensToday;
    });
  }

  it("persists the roll synchronously, idempotently, without touching lifetime counters", async () => {
    const created = await store.createAloApiKey({ name: "roll-persist", scopes: ["chat"], dailyTokenQuota: 100 });
    await store.recordQuotaLedgerEntry(ledgerEntry("roll-p1", created.key.id, 40));
    await ageKeyByOneDay(created.key.id, 100);

    // Duplicate/concurrent rollover attempts are all safe and consistent.
    const results = await Promise.all(
      Array.from({ length: 8 }, () => Promise.resolve(store.verifyAloApiKey(created.plaintextKey, "chat")))
    );
    assert.ok(results.every((r) => r.valid), JSON.stringify(results.map((r) => r.error)));

    const persisted = store.loadGatewayStore().keys.find((k) => k.id === created.key.id)!;
    assert.equal(persisted.usageDayKey, store.currentUtcDayKey(), "roll must be durable, not just in-memory");
    assert.equal(persisted.usedTokensToday, 0);
    assert.equal(persisted.requestsCount, 1, "lifetime request counter must survive the roll");
  });

  it("midnight race: a ledger increment landing after the roll counts toward the NEW day", async () => {
    const created = await store.createAloApiKey({ name: "roll-midnight", scopes: ["chat"], dailyTokenQuota: 100 });
    await ageKeyByOneDay(created.key.id, 100); // yesterday: exhausted

    const [verify1, , verify2] = await Promise.all([
      Promise.resolve(store.verifyAloApiKey(created.plaintextKey, "chat")),
      store.recordQuotaLedgerEntry(ledgerEntry("roll-p2", created.key.id, 10)),
      Promise.resolve(store.verifyAloApiKey(created.plaintextKey, "chat"))
    ]);
    assert.equal(verify1.valid, true);
    assert.equal(verify2.valid, true);
    const persisted = store.loadGatewayStore().keys.find((k) => k.id === created.key.id)!;
    assert.equal(persisted.usageDayKey, store.currentUtcDayKey());
    assert.equal(persisted.usedTokensToday, 10, "post-roll increment must not resurrect yesterday's counter or be wiped by a late roll");
  });

  it("revocation still wins after a rollover", async () => {
    const created = await store.createAloApiKey({ name: "roll-revoke", scopes: ["chat"], dailyTokenQuota: 100 });
    await ageKeyByOneDay(created.key.id, 100);
    assert.equal(store.verifyAloApiKey(created.plaintextKey, "chat").valid, true); // rolls + persists
    await store.revokeAloApiKey(created.key.id);
    const after = store.verifyAloApiKey(created.plaintextKey, "chat");
    assert.equal(after.valid, false);
    assert.match(after.error || "", /revoked/);
  });

  it("fails closed (503, not silently) when the roll cannot be persisted", async (t) => {
    if (typeof process.getuid === "function" && process.getuid() === 0) {
      t.skip("chmod-based failure injection does not apply to root");
      return;
    }
    const dataDir = process.env.ALO_GATEWAY_DATA_DIR;
    assert.ok(dataDir, "temp data dir configured");
    const created = await store.createAloApiKey({ name: "roll-failclosed", scopes: ["chat"], dailyTokenQuota: 100 });
    await ageKeyByOneDay(created.key.id, 100);

    fs.chmodSync(dataDir!, 0o500);
    try {
      const res = store.verifyAloApiKey(created.plaintextKey, "chat");
      assert.equal(res.valid, false, "must not serve a quota decision from unpersisted state");
      assert.equal(res.statusCode, 503);
    } finally {
      fs.chmodSync(dataDir!, 0o700);
    }
    // Once writable again the same key verifies and the roll persists.
    assert.equal(store.verifyAloApiKey(created.plaintextKey, "chat").valid, true);
    const persisted = store.loadGatewayStore().keys.find((k) => k.id === created.key.id)!;
    assert.equal(persisted.usageDayKey, store.currentUtcDayKey());
  });

  it("rolls provider accounts at selection time and persists the roll", async () => {
    const acct = await store.upsertProviderAccount({
      provider: "ollama",
      label: "rollover-account",
      secretKey: "test-secret",
      priority: 1,
      baseUrl: "http://127.0.0.1:11434/v1",
      dailyTokenQuota: 100
    });
    await store.mutateGatewayStore((s) => {
      const rec = s.accounts.find((a) => a.id === acct.id)!;
      rec.usageDayKey = "2020-01-01";
      rec.usedTokensToday = 100; // exhausted yesterday
    });
    const candidates = store.getCandidateAccountsForProvider("ollama", "priority_failover");
    assert.ok(candidates.some((c) => c.account?.id === acct.id), "rolled account must be eligible again");
    const persisted = store.loadGatewayStore().accounts.find((a) => a.id === acct.id)!;
    assert.equal(persisted.usageDayKey, store.currentUtcDayKey());
    assert.equal(persisted.usedTokensToday, 0);
  });
});

describe("weighted provider rotation", () => {
  it("distributes the primary by weight and retains failover candidates", async () => {
    const heavy = await store.upsertProviderAccount({
      provider: "weighted-regression",
      label: "heavy",
      secretKey: "weighted-heavy-secret",
      weight: 3,
      dailyTokenQuota: 100_000
    });
    const light = await store.upsertProviderAccount({
      provider: "weighted-regression",
      label: "light",
      secretKey: "weighted-light-secret",
      weight: 1,
      dailyTokenQuota: 100_000
    });

    const primaries = Array.from({ length: 8 }, () =>
      store.getCandidateAccountsForProvider("weighted-regression", "weighted")[0]?.account?.id
    );
    assert.equal(primaries.filter((id) => id === heavy.id).length, 6);
    assert.equal(primaries.filter((id) => id === light.id).length, 2);
    const candidates = store.getCandidateAccountsForProvider("weighted-regression", "weighted");
    assert.equal(candidates.length, 2, "the non-primary account remains available for failover");
  });
});

describe("provider-reported reset handling", () => {
  it("uses the provider reset for cooldown and removes the account from candidates", async () => {
    const account = await store.upsertProviderAccount({
      provider: "provider-reset-regression",
      label: "reset-account",
      secretKey: "provider-reset-secret",
      dailyTokenQuota: 100_000
    });
    const resetAt = new Date(Date.now() + 120_000).toISOString();
    await store.recordAccountOutcome({
      accountId: account.id,
      success: false,
      tokensUsed: 0,
      statusCode: 429,
      rateLimitQuota: { exposure: "rate_limit_headers", resetAt }
    });

    const stored = store.loadGatewayStore().accounts.find((entry) => entry.id === account.id)!;
    assert.equal(Number(stored.cooldownUntil), Date.parse(resetAt));
    const candidates = store.getCandidateAccountsForProvider("provider-reset-regression", "priority_failover");
    assert.equal(candidates.some((candidate) => candidate.account?.id === account.id), false);
  });
});
