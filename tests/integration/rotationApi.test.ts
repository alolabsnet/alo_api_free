import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

/**
 * End-to-end control-plane tests for the automated rotation loop.
 *
 * Mock vs live: no provider is contacted. Endpoint probing is disabled with
 * ALO_ROTATION_MAX_ENDPOINTS=0, and there are no provider accounts, so a sweep
 * is a real (empty) scheduling cycle rather than a fabricated health claim.
 */

let server: TestServer;
const url = (p: string) => `${server.baseUrl}${p}`;

describe("rotation loop control plane", () => {
  before(async () => {
    server = await startTestServer({ ALO_ROTATION_MAX_ENDPOINTS: "0" });
  });
  after(async () => {
    await server.stop();
  });

  it("refuses rotation endpoints without admin authorization", async () => {
    for (const [method, path] of [
      ["GET", "/api/gateway/rotation/status"],
      ["GET", "/api/gateway/rotation/history"],
      ["GET", "/api/gateway/rotation/agent-report"],
      ["POST", "/api/gateway/rotation/tick"],
      ["POST", "/api/gateway/rotation/start"],
      ["POST", "/api/gateway/rotation/stop"]
    ] as const) {
      const res = await fetch(url(path), { method });
      assert.equal(res.status, 401, `${method} ${path} must require an admin token`);
    }
  });

  it("reports the loop as configured but stopped by default", async () => {
    const res = await fetch(url("/api/gateway/rotation/status"), { headers: adminHeaders(server) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.status.enabledByFlag, false, "feature flag defaults to off");
    assert.equal(body.status.running, false);
    assert.equal(body.status.config.intervalMs, 120_000);
    assert.equal(body.rotation.events.length, 0);
    assert.equal(body.rotation.endpointHealth.length, 0);
  });

  it("runs a manual sweep and persists the summary", async () => {
    const res = await fetch(url("/api/gateway/rotation/tick"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({})
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true, JSON.stringify(body.result));
    assert.equal(body.result.report.summary.accountsChecked, 0);
    assert.equal(body.result.report.summary.endpointsChecked, 0);
    assert.ok(body.rotation.lastSweepSummary, "the sweep summary is persisted");
    assert.ok(body.status.history.length >= 1);
    assert.equal(body.rotation.events.length, 0, "an empty sweep produces no fabricated rotation events");

    const history = await fetch(url("/api/gateway/rotation/history?limit=5"), {
      headers: adminHeaders(server)
    });
    const historyBody = await history.json();
    assert.equal(historyBody.success, true);
    assert.ok(Array.isArray(historyBody.events));

    const report = await fetch(url("/api/gateway/rotation/agent-report"), {
      headers: adminHeaders(server)
    });
    const reportBody = await report.json();
    assert.equal(reportBody.success, true);
    assert.ok(reportBody.report, "the last agent report is available");
    assert.equal(reportBody.report.summary.accountsChecked, 0);
  });

  it("starts and stops the scheduled loop on demand", async () => {
    const startRes = await fetch(url("/api/gateway/rotation/start"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ runImmediately: false })
    });
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.success, true);
    assert.equal(started.status.running, true);
    assert.ok(started.status.nextTickAt, "the next tick is scheduled");

    const stopRes = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: adminHeaders(server)
    });
    const stopped = await stopRes.json();
    assert.equal(stopped.success, true);
    assert.equal(stopped.status.running, false);
    assert.equal(stopped.status.nextTickAt, undefined);
  });

  it("keeps an audit log entry for manual loop control", async () => {
    const res = await fetch(url("/api/gateway/audit-logs"), { headers: adminHeaders(server) });
    const body = await res.json();
    const actions = body.auditLogs.map((l: any) => l.action);
    assert.ok(actions.includes("rotation.sweep"), "manual sweep is audited");
    assert.ok(actions.includes("rotation.loop_start"), "loop start is audited");
    assert.ok(actions.includes("rotation.loop_stop"), "loop stop is audited");
  });

  it("is reachable with the browser session cookie and returns no credential material", async () => {
    const exchange = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    const exchangeBody = await exchange.json();
    const cookie = (exchange.headers.get("set-cookie") || "").split(";")[0];
    assert.ok(cookie.includes("alo_admin_session="));

    const statusRes = await fetch(url("/api/gateway/rotation/status"), { headers: { cookie } });
    assert.equal(statusRes.status, 200);
    const raw = await statusRes.text();
    for (const forbidden of ["encryptedSecret", "keyPreview", "apiKey", "plaintextKey", "secret"]) {
      assert.equal(raw.includes(forbidden), false, `rotation status leaked ${forbidden}`);
    }

    const tick = await fetch(url("/api/gateway/rotation/tick"), {
      method: "POST",
      headers: { cookie, "x-alo-csrf": exchangeBody.csrfToken, "content-type": "application/json" },
      body: JSON.stringify({ includeNeedsReauth: false })
    });
    assert.equal(tick.status, 200, "the console can trigger a sweep with its session");
  });

  it("rejects an ALO API key (even an admin-scoped one) on the rotation plane", async () => {
    const create = await fetch(url("/api/gateway/keys"), {
      method: "POST",
      headers: { ...adminHeaders(server), "content-type": "application/json" },
      body: JSON.stringify({ name: "rotation-cp-key", scopes: ["admin"] })
    });
    const created = await create.json();
    assert.equal(create.status, 200, JSON.stringify(created));
    const key = created.plaintextKey as string;

    const res = await fetch(url("/api/gateway/rotation/status"), {
      headers: { authorization: `Bearer ${key}` }
    });
    assert.equal(res.status, 401, "API keys never authenticate the admin control plane");
  });
});

describe("rotation loop autostart", () => {
  let autostartServer: TestServer;

  before(async () => {
    autostartServer = await startTestServer({
      ALO_ROTATION_LOOP_ENABLED: "true",
      ALO_ROTATION_MAX_ENDPOINTS: "0",
      ALO_ROTATION_LOOP_INTERVAL_MS: "15000",
      ALO_ROTATION_INITIAL_DELAY_MS: "0"
    });
  });
  after(async () => {
    await autostartServer.stop();
  });

  it("starts automatically when the feature flag is enabled", async () => {
    const res = await fetch(`${autostartServer.baseUrl}/api/gateway/rotation/status`, {
      headers: adminHeaders(autostartServer)
    });
    const body = await res.json();
    assert.equal(body.status.enabledByFlag, true);
    assert.equal(body.status.running, true);
    assert.equal(body.status.config.intervalMs, 15_000);
    assert.ok(body.status.startedAt);
  });
});
