import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RotationControlCenter from "../../src/components/RotationControlCenter";
import type { ProviderAccount, SmartCombo } from "../../src/types";

function account(overrides: Partial<ProviderAccount>): ProviderAccount {
  return {
    id: "acct-render",
    provider: "custom",
    label: "Render Account",
    authType: "api_key",
    keyPreview: "sk-****-must-not-render",
    priority: 1,
    weight: 100,
    rpmLimit: 60,
    dailyTokenQuota: 1_000_000,
    usedTokensToday: 250_000,
    requestsToday: 3,
    successCount: 2,
    errorCount: 1,
    consecutiveErrors: 0,
    healthStatus: "healthy",
    isActive: true,
    createdAt: new Date().toISOString(),
    ...overrides
  };
}

const combo: SmartCombo = {
  id: "free-chat",
  name: "Free chat",
  description: "test route",
  targets: [{ provider: "custom", model: "mock", tier: "free" }],
  strategy: "least_used",
  compression: "off",
  loopGuard: true,
  allowPaidFallback: false,
  createdAt: new Date().toISOString(),
  requestsCount: 0,
  isActive: true
} as SmartCombo;

function render(accounts: ProviderAccount[], combos: SmartCombo[] = [combo]): string {
  return renderToStaticMarkup(
    React.createElement(RotationControlCenter, {
      accounts,
      combos,
      defaultStrategy: "priority_failover"
    })
  );
}

describe("rotation control center — rendered operator surface", () => {
  it("renders the loop controls, guard telemetry and per-account strategy", () => {
    const html = render([
      account({
        rpmUsedLastMinute: 45,
        reservedTokensToday: 1_200,
        cooldownUntil: Date.now() + 90_000,
        trustScore: 82
      })
    ]);

    assert.match(html, /Automated Rotation Loop/);
    assert.match(html, /Run sweep now/);
    assert.match(html, /Start loop/);
    assert.match(html, /flag off \(default\)/, "the feature flag state is visible");
    assert.match(html, /Render Account/);
    assert.match(html, /least used/, "a combo strategy overrides the default");
    assert.match(html, /45\/60/, "RPM usage is shown against the limit");
    assert.match(html, /250,000\/1,000,000/, "daily quota usage is shown");
    assert.match(html, /\+1,200 reserved in flight/, "in-flight reservations are disclosed");
    assert.match(html, /82/, "trust score is shown");
    assert.match(html, /1:30|01:30/, "cooldown countdown is rendered");
    assert.doesNotMatch(html, /sk-\*\*\*\*-must-not-render/, "credential previews never reach the DOM");
  });

  it("shows guard-off and quota-unknown states honestly", () => {
    const html = render([account({ healthStatus: "unverified", dailyTokenQuota: 0, usedTokensToday: 0 })]);
    assert.match(html, /guard off/);
    assert.match(html, /no quota/);
    assert.match(html, /unverified/);
  });

  it("renders the empty-account state while still exposing the endpoint and history panels", () => {
    const html = render([]);
    assert.match(html, /No provider accounts connected/);
    assert.match(html, /Free endpoint health/);
    assert.match(html, /Rotation history/);
  });

  it("is mounted from the gateway console with the rotation nav entry", () => {
    const hub = fs.readFileSync(
      path.join(import.meta.dirname, "../../src/components/UnifiedGatewayHub.tsx"),
      "utf-8"
    );
    assert.match(hub, /import RotationControlCenter from "\.\/RotationControlCenter"/);
    assert.match(hub, /\{ id: "rotation", label: "Rotation Control"/);
    assert.match(hub, /activeSection === "rotation"/);
  });
});
