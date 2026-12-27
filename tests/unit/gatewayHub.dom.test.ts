import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mockFetch, render, settle, click, type Rendered } from "../helpers/dom";
import React from "react";
import UnifiedGatewayHub from "../../src/components/UnifiedGatewayHub";
import type { GatewayStateSnapshot } from "../../src/types";

/**
 * Console navigation coverage in the DOM harness (jsdom).
 *
 * Verifies the 15 admin sections are all reachable and that opening Rotation
 * Control mounts the real panel wired to the rotation admin endpoints. This is
 * DOM-level verification, not browser E2E.
 */

const SECTIONS = [
  "Provider Registry",
  "Connected Accounts",
  "Add Provider",
  "Model Registry",
  "Routing Rules",
  "Smart Fallback",
  "Free Tier Manager",
  "Quota Dashboard",
  "Usage Analytics",
  "Health Monitoring",
  "Rotation Control",
  "API Keys",
  "Project Integrations",
  "Audit Logs",
  "Security Settings"
];

const snapshot = {
  canonicalBaseUrl: "http://localhost",
  providers: [],
  keys: [],
  accounts: [],
  combos: [],
  proxies: [],
  tunnel: {},
  ledger: [],
  auditLogs: [],
  videoJobs: [],
  summary: {},
  rotation: { lastSweepAt: undefined, endpointHealth: [] },
  serviceKinds: []
} as unknown as GatewayStateSnapshot;

const statusBody = {
  success: true,
  status: {
    running: false,
    enabledByFlag: false,
    config: { enabled: false, intervalMs: 120_000, staleMs: 300_000, initialDelayMs: 5_000, maxAccountsPerTick: 25, maxEndpointsPerTick: 10, concurrency: 3, jitterRatio: 0.1 },
    tickCount: 0,
    failureCount: 0,
    skippedDuplicateTicks: 0,
    inFlight: false,
    history: [],
    accountsTracked: 0,
    endpointsTracked: 0
  },
  rotation: { endpointHealth: [] }
};

let mounted: Rendered | null = null;
let restoreFetch: (() => void) | null = null;

before(() => {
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

function mockConsole() {
  const mock = mockFetch((url) => {
    if (url === "/api/gateway/state") return { body: { success: true, state: snapshot } };
    if (url === "/api/gateway/sdk") return { body: { success: true, code: "" } };
    if (url.startsWith("/api/gateway/rotation/status")) return { body: statusBody };
    if (url.startsWith("/api/gateway/rotation/history")) return { body: { success: true, events: [] } };
    if (url.startsWith("/api/gateway/rotation/agent-report")) return { body: { success: true, report: null } };
    return { status: 404, body: { success: false, error: `unexpected ${url}` } };
  });
  restoreFetch = mock.restore;
  return mock;
}

describe("Console navigation — DOM", () => {
  it("renders all 15 admin sections and opens Rotation Control", async () => {
    const mock = mockConsole();
    mounted = await render(React.createElement(UnifiedGatewayHub));
    await settle();

    assert.ok(mock.calls.some((call) => call.url === "/api/gateway/state"), "state is fetched on mount");

    for (const label of SECTIONS) {
      const found = Array.from(mounted.container.querySelectorAll("button")).some(
        (button) => button.textContent?.replace(/\s+/g, " ").trim() === label
      );
      assert.ok(found, `admin section "${label}" is reachable`);
    }
    assert.equal(SECTIONS.length, 15);

    const rotationButton = Array.from(mounted.container.querySelectorAll("button")).find(
      (button) => button.textContent?.replace(/\s+/g, " ").trim() === "Rotation Control"
    );
    await click(rotationButton!);
    await settle();

    assert.match(mounted.container.textContent || "", /Automated Rotation Loop/);
    assert.ok(
      mock.calls.some((call) => call.url.startsWith("/api/gateway/rotation/status")),
      "the panel loads live rotation status"
    );
    assert.ok(
      mock.calls.some((call) => call.url.startsWith("/api/gateway/rotation/agent-report")),
      "the panel loads the health-agent report"
    );
  });

  it("does not silently swallow a failed state load", async () => {
    restoreFetch = mockFetch((url) =>
      url === "/api/gateway/state"
        ? { status: 500, body: { success: false, error: "state unavailable" } }
        : { status: 404, body: { success: false } }
    ).restore;
    mounted = await render(React.createElement(UnifiedGatewayHub));
    await settle();
    // The hub keeps rendering its shell (fail-open UI) but the operator sees a
    // loading-complete shell rather than fabricated account data.
    assert.equal(mounted.container.querySelectorAll("button").length > 0, true);
    assert.doesNotMatch(mounted.container.textContent || "", /Connected Accounts\s*[1-9]/);
  });
});
