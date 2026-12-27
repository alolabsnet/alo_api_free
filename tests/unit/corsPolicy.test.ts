import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCorsPolicy, isOriginAllowed, corsAllowOriginValue } from "../../src/core/security/corsPolicy";

/**
 * P1 CORS hardening: production must never default to or accept "*",
 * must validate configured origins, and must not reflect arbitrary origins.
 * Development keeps explicit localhost allowances.
 */

describe("CORS policy (production)", () => {
  it("missing env var disables CORS instead of opening wildcard", () => {
    const p = parseCorsPolicy(undefined, "production");
    assert.equal(p.wildcard, false);
    assert.deepEqual(p.origins, []);
    assert.equal(isOriginAllowed(p, "https://app.example.com"), false);
    assert.ok(p.warnings.length > 0);
  });

  it("wildcard config is rejected in production with a warning", () => {
    const p = parseCorsPolicy("*", "production");
    assert.equal(p.wildcard, false);
    assert.equal(isOriginAllowed(p, "https://app.example.com"), false);
    assert.match(p.warnings.join(" "), /\*/);
  });

  it("allows only explicitly approved origins (no reflection of others)", () => {
    const p = parseCorsPolicy("https://app.example.com, https://admin.example.org", "production");
    assert.equal(isOriginAllowed(p, "https://app.example.com"), true);
    assert.equal(isOriginAllowed(p, "https://admin.example.org"), true);
    assert.equal(isOriginAllowed(p, "https://evil.example.com"), false);
    assert.equal(isOriginAllowed(p, "http://app.example.com"), false); // scheme matters
    assert.equal(isOriginAllowed(p, undefined), false);
    // The allow value is the approved origin itself, never an arbitrary echo.
    assert.equal(corsAllowOriginValue(p, "https://app.example.com"), "https://app.example.com");
  });

  it("drops malformed origins and warns", () => {
    const p = parseCorsPolicy("not a url, ftp://x.example, https://ok.example.com/path, https://good.example.com", "production");
    assert.deepEqual(p.origins, ["https://good.example.com"]);
    assert.ok(p.warnings.some((w) => w.includes("malformed")));
    assert.equal(isOriginAllowed(p, "https://ok.example.com"), false);
  });

  it("accepts a trailing-slash origin entry as its canonical origin", () => {
    const p = parseCorsPolicy("https://app.example.com/", "production");
    assert.deepEqual(p.origins, ["https://app.example.com"]);
  });
});

describe("CORS policy (development)", () => {
  it("defaults to local Vite/server origins when unconfigured", () => {
    const p = parseCorsPolicy(undefined, "development");
    assert.equal(p.wildcard, false);
    assert.equal(isOriginAllowed(p, "http://localhost:5173"), true);
    assert.equal(isOriginAllowed(p, "http://127.0.0.1:3000"), true);
    assert.equal(isOriginAllowed(p, "https://evil.example.com"), false);
  });

  it("honours an explicitly configured wildcard in development only", () => {
    const p = parseCorsPolicy("*", "development");
    assert.equal(p.wildcard, true);
    assert.equal(isOriginAllowed(p, "https://anything.example"), true);
    assert.equal(corsAllowOriginValue(p, "https://anything.example"), "*");
  });

  it("honours an explicit localhost allowlist in development", () => {
    const p = parseCorsPolicy("http://localhost:5173", "test");
    assert.deepEqual(p.origins, ["http://localhost:5173"]);
    assert.equal(isOriginAllowed(p, "http://localhost:9999"), false);
  });
});
