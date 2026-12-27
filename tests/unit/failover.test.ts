import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import { useTempGatewayDataDir } from "../helpers/env";

let engine: typeof import("../../src/core/gateway/gatewayEngine");
let store: typeof import("../../src/core/gateway/gatewayStore");
let server: http.Server;
let baseUrl = "";
const calls: Array<{ url: string; model: string; auth?: string }> = [];
type MockMode = "primary500" | "all503" | "all401";
let mode: MockMode = "primary500";
// A real ALO key: the engine refuses to attribute usage to an unknown key id.
let aloKeyId = "";
let keyId_fail = "";
let keyId_401 = "";

before(async () => {
  useTempGatewayDataDir("alo-failover-");
  store = await import("../../src/core/gateway/gatewayStore");
  engine = await import("../../src/core/gateway/gatewayEngine");

  // Real local mock upstream (no global-fetch stubbing): the gateway must
  // reach it through the pinned outbound transport under the local-provider
  // policy ("custom" provider). First account (sk-primary) returns 500,
  // second returns a valid payload.
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c.toString()));
    req.on("end", () => {
      let model = "";
      try {
        model = JSON.parse(body).model;
      } catch {
        /* ignore */
      }
      calls.push({ url: req.url || "/", model, auth: req.headers.authorization });
      const auth = req.headers.authorization || "";
      if (mode === "all503") {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "still down" } }));
        return;
      }
      if (mode === "all401") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "bad key" } }));
        return;
      }
      if (auth.includes("sk-primary")) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "upstream exploded" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "recovered answer" } }],
          usage: { prompt_tokens: 11, completion_tokens: 7 }
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  aloKeyId = (await store.createAloApiKey({ name: "failover-test", scopes: ["chat"] })).key.id;
  keyId_fail = (await store.createAloApiKey({ name: "failover-fail", scopes: ["chat"] })).key.id;
  keyId_401 = (await store.createAloApiKey({ name: "failover-401", scopes: ["chat"] })).key.id;
  await store.upsertProviderAccount({
    provider: "custom",
    label: "primary",
    secretKey: "sk-primary",
    priority: 1,
    baseUrl
  });
  await store.upsertProviderAccount({
    provider: "custom",
    label: "secondary",
    secretKey: "sk-secondary",
    priority: 2,
    baseUrl
  });
});

after(() => {
  server?.close();
});

describe("provider failover accounting", () => {
  it("fails over to the next account and reports it", async () => {
    mode = "primary500";
    calls.length = 0;
    const result = await engine.executeGatewayChat({
      model: "custom:gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: aloKeyId,
      aloKeyName: "test"
    });
    assert.equal(result.success, true, result.error);
    assert.equal(result.content, "recovered answer");
    assert.equal(result.failoverAttempts, 1);
    assert.equal(result.trace.length, 2);
    assert.equal(result.trace[0].status, "error");
    assert.equal(result.trace[1].status, "ok");
    assert.equal(calls.length, 2, "both attempts reached the mock upstream");
  });

  it("records exactly one ledger row per request, marked as failover", async () => {
    const rows = store.loadGatewayStore().ledger.filter((r) => r.aloKeyId === aloKeyId);
    assert.equal(rows.length, 1, "failed retries must not create extra ledger rows");
    assert.equal(rows[0].status, "failover");
    assert.equal(rows[0].failoverAttempts, 1);
    assert.equal(rows[0].tokenSource, "provider_reported");
    assert.equal(rows[0].inputTokens, 11);
    assert.equal(rows[0].outputTokens, 7);
  });

  it("reports a clean failure when every upstream target fails", async () => {
    mode = "all503";
    const result = await engine.executeGatewayChat({
      model: "custom:gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: keyId_fail,
      aloKeyName: "fail"
    });
    assert.equal(result.success, false);
    assert.equal(result.statusCode, 502);
    assert.equal(store.getOutstandingReservations()[keyId_fail], undefined, "failed request released its reservation");
    assert.ok(result.trace.every((t) => t.status === "error"));
    const rows = store.loadGatewayStore().ledger.filter((r) => r.aloKeyId === keyId_fail);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "error");
  });

  it("marks an account unhealthy on 401 so it is skipped afterwards", async () => {
    mode = "all401";
    await engine.executeGatewayChat({
      model: "custom:gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: keyId_401,
      aloKeyName: "401"
    });
    const accounts = store.loadGatewayStore().accounts.filter((a) => a.provider === "custom");
    assert.ok(accounts.some((a) => a.healthStatus === "needs_reauth"));
  });
});
