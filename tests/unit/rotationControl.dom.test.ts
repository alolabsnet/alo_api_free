import { after, afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mockFetch, render, settle, click, buttonByName, type Rendered } from "../helpers/dom";
import React from "react";
import RotationControlCenter from "../../src/components/RotationControlCenter";
import type { ProviderAccount, SmartCombo } from "../../src/types";

/**
 * Rotation Control Center workflow tests in a DOM harness (jsdom).
 *
 * These exercise real component state transitions and DOM events against a
 * mocked HTTP layer. They are DOM-level verification, not browser E2E: no
 * browser binary or layout engine is involved.
 */

const now = Date.now();

const account: ProviderAccount = {
  id: "acct-dom",
  provider: "custom",
  label: "DOM Account",
  authType: "api_key",
  keyPreview: "sk-****-dom",
  priority: 1,
  weight: 100,
  rpmLimit: 60,
  dailyTokenQuota: 1_000_000,
  usedTokensToday: 125_000,
  requestsToday: 2,
  successCount: 2,
  errorCount: 0,
  consecutiveErrors: 0,
  healthStatus: "healthy",
  isActive: true,
  createdAt: new Date(now).toISOString(),
  rpmUsedLastMinute: 12,
  reservedTokensToday: 500,
  trustScore: 91
};

const combo = {
  id: "dom-route",
  name: "DOM route",
  description: "",
  targets: [{ provider: "custom", model: "mock", tier: "free" }],
  strategy: "health_based",
  compression: "off",
  loopGuard: true,
  allowPaidFallback: false,
  createdAt: new Date(now).toISOString(),
  requestsCount: 0,
  isActive: true
} as SmartCombo;

function statusPayload(running: boolean, enabledByFlag = false) {
  return {
    success: true,
    status: {
      running,
      enabledByFlag,
      config: {
        enabled: enabledByFlag,
        intervalMs: 120_000,
        staleMs: 300_000,
        initialDelayMs: 5_000,
        maxAccountsPerTick: 25,
        maxEndpointsPerTick: 10,
        concurrency: 3,
        jitterRatio: 0.1
      },
      startedAt: new Date(now - 60_000).toISOString(),
      lastTickAt: new Date(now - 30_000).toISOString(),
      nextTickAt: running ? new Date(now + 90_000).toISOString() : undefined,
      tickCount: 3,
      failureCount: 0,
      skippedDuplicateTicks: 1,
      inFlight: false,
      history: [],
      accountsTracked: 1,
      endpointsTracked: 1
    },
    rotation: {
      lastSweepAt: new Date(now - 30_000).toISOString(),
      endpointHealth: []
    }
  };
}

const reportPayload = {
  success: true,
  report: {
    source: "manual",
    summary: {
      startedAt: new Date(now - 30_000).toISOString(),
      finishedAt: new Date(now - 29_000).toISOString(),
      durationMs: 1000,
      accountsConsidered: 1,
      accountsChecked: 1,
      accountsRecovered: 1,
      accountsCooledDown: 0,
      accountsRequiringReauth: 0,
      accountsUnchanged: 0,
      endpointsChecked: 0,
      endpointsHealthy: 0,
      endpointsUnreachable: 0,
      probesFailed: 0,
      errors: []
    },
    accounts: [
      {
        accountId: account.id,
        provider: "custom",
        label: account.label,
        action: "recover",
        reasonCode: "success",
        previousHealthStatus: "degraded",
        healthStatus: "healthy",
        confidence: 0.9,
        rationale: "Probe succeeded; account recovered.",
        latencyMs: 12,
        statusCode: 200
      }
    ],
    endpoints: []
  }
};

const historyPayload = {
  success: true,
  events: [
    {
      id: "rot-dom-1",
      timestamp: new Date(now - 30_000).toISOString(),
      provider: "custom",
      accountId: account.id,
      accountLabel: account.label,
      action: "recover",
      reasonCode: "success",
      healthStatus: "healthy",
      previousHealthStatus: "degraded",
      confidence: 0.9,
      rationale: "Probe succeeded; account recovered.",
      source: "manual"
    }
  ]
};

let mounted: Rendered | null = null;
let restoreFetch: (() => void) | null = null;

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(async () => {
  if (mounted) await mounted.unmount();
  mounted = null;
  restoreFetch?.();
  restoreFetch = null;
});

after(() => {
  document.body.innerHTML = "";
});

function routes(overrides: Record<string, () => { status?: number; body: unknown }> = {}) {
  return (url: string, init: { method: string }) => {
    const key = `${init.method} ${url.split("?")[0]}`;
    if (overrides[key]) return overrides[key]();
    if (key === "GET /api/gateway/rotation/status") return { body: statusPayload(true) };
    if (key === "GET /api/gateway/rotation/history") return { body: historyPayload };
    if (key === "GET /api/gateway/rotation/agent-report") return { body: reportPayload };
    if (key === "POST /api/gateway/rotation/tick")
      return {
        body: {
          success: true,
          result: { accepted: true, ok: true, report: reportPayload.report },
          status: statusPayload(true).status
        }
      };
    if (key === "POST /api/gateway/rotation/start")
      return { body: { success: true, started: true, status: statusPayload(true).status } };
    if (key === "POST /api/gateway/rotation/stop")
      return { body: { success: true, status: statusPayload(false).status } };
    return { status: 404, body: { success: false, error: `unexpected ${key}` } };
  };
}

function mount(running = true) {
  return render(
    React.createElement(RotationControlCenter, {
      accounts: [account],
      combos: [combo],
      defaultStrategy: "priority_failover" as const
    })
  );
}

describe("Rotation Control Center — DOM workflows", () => {
  it("shows a loading state until the server responds", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => new Promise(() => undefined)) as typeof fetch;
    try {
      mounted = await mount();
      const refresh = buttonByName(mounted.container, "Refresh");
      assert.ok(refresh);
      assert.equal(refresh!.disabled, true, "loading state disables refresh");
      assert.doesNotMatch(mounted.container.textContent || "", /loop running/);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("renders the server's state (never inventing values)", async () => {
    const mock = mockFetch(routes());
    restoreFetch = mock.restore;
    mounted = await mount();
    await settle();

    assert.match(mounted.container.textContent || "", /loop running/);
    assert.match(mounted.container.textContent || "", /2 min/);
    assert.match(mounted.container.textContent || "", /DOM Account/);
    assert.match(mounted.container.textContent || "", /health based/);
    assert.match(mounted.container.textContent || "", /12\/60/);
    assert.match(mounted.container.textContent || "", /125,000\/1,000,000/);
    assert.match(mounted.container.textContent || "", /\+500 reserved in flight/);
    assert.match(mounted.container.textContent || "", /skipped/);
    assert.equal(mock.calls.filter((call) => call.method === "GET").length >= 3, true);
    assert.match(mounted.container.textContent || "", /Probe succeeded; account recovered\./);
  });

  it("runs a sweep from the button and reflects the option checkbox", async () => {
    const mock = mockFetch(routes());
    restoreFetch = mock.restore;
    mounted = await mount();
    await settle();

    const tickButton = buttonByName(mounted.container, "Run sweep now");
    assert.ok(tickButton);
    await click(tickButton!);
    await settle();

    const tickCall = mock.calls.find((call) => call.url.endsWith("/rotation/tick"))!;
    assert.equal(tickCall.method, "POST");
    assert.deepEqual(JSON.parse(tickCall.body || "{}"), { includeNeedsReauth: false });
    assert.ok(mounted.container.textContent?.includes("Sweep complete"), "success is announced");

    // Enable "re-probe re-auth accounts" and repeat.
    const checkbox = mounted.container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await click(checkbox);
    await click(buttonByName(mounted.container, "Run sweep now")!);
    await settle();
    const calls = mock.calls.filter((call) => call.url.endsWith("/rotation/tick"));
    assert.deepEqual(JSON.parse(calls[calls.length - 1].body || "{}"), { includeNeedsReauth: true });
  });

  it("starts and stops the loop through the status-sensitive control", async () => {
    let running = true;
    const dynamicRoutes = (url: string, init: { method: string }) => {
      const key = `${init.method} ${url.split("?")[0]}`;
      if (key === "GET /api/gateway/rotation/status") return { body: statusPayload(running) };
      if (key === "POST /api/gateway/rotation/stop") {
        running = false;
        return { body: { success: true, status: statusPayload(false).status } };
      }
      if (key === "POST /api/gateway/rotation/start") {
        running = true;
        return { body: { success: true, started: true, status: statusPayload(true).status } };
      }
      return routes()(url, init);
    };
    const mock = mockFetch(dynamicRoutes);
    restoreFetch = mock.restore;
    mounted = await mount();
    await settle();

    await click(buttonByName(mounted.container, "Stop loop")!);
    await settle();
    assert.ok(mock.calls.some((call) => call.method === "POST" && call.url.endsWith("/rotation/stop")));
    assert.match(mounted.container.textContent || "", /Rotation loop stopped/);
    assert.ok(buttonByName(mounted.container, "Start loop"), "the control follows the new loop state");

    await click(buttonByName(mounted.container, "Start loop")!);
    await settle();
    const startCall = mock.calls.find((call) => call.url.endsWith("/rotation/start"));
    assert.ok(startCall, "start calls the admin endpoint");
    assert.deepEqual(JSON.parse(startCall!.body || "{}"), { runImmediately: true });
    assert.match(mounted.container.textContent || "", /Rotation loop started/);
  });

  it("surfaces authorization and network failures instead of pretending success", async () => {
    mockFetch(
      routes({
        "GET /api/gateway/rotation/status": () => ({ status: 401, body: { success: false, error: "Unauthorized" } })
      })
    );
    mounted = await mount();
    await settle();
    assert.ok(mounted.container.textContent?.includes("Unauthorized"), "401 is shown to the operator");
    assert.equal(buttonByName(mounted.container, "Start loop")?.disabled, false);
  });

  it("shows a rejected sweep (CSRF/permission) as an error banner", async () => {
    mockFetch(
      routes({
        "POST /api/gateway/rotation/tick": () => ({
          status: 403,
          body: { success: false, error: "CSRF token missing or invalid for this session." }
        })
      })
    );
    mounted = await mount();
    await settle();
    await click(buttonByName(mounted.container, "Run sweep now")!);
    await settle();
    assert.match(mounted.container.textContent || "", /CSRF token missing or invalid/);
    assert.doesNotMatch(mounted.container.textContent || "", /Sweep complete/);
  });

  it("refreshes on demand and re-reads the agent report", async () => {
    const mock = mockFetch(routes());
    restoreFetch = mock.restore;
    mounted = await mount();
    await settle();
    const before = mock.calls.length;
    await click(buttonByName(mounted.container, "Refresh")!);
    await settle();
    const after = mock.calls.slice(before);
    assert.equal(after.filter((call) => call.url.endsWith("/rotation/status")).length, 1);
    assert.equal(after.filter((call) => call.url.endsWith("/rotation/agent-report")).length, 1);
    assert.ok(mounted.container.textContent?.includes("Probe succeeded; account recovered."), "rationale is visible");
  });
});
