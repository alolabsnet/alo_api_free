import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, type TestServer } from "../helpers/server";

/**
 * Boots the production bundle (dist/server.cjs). Requires `npm run build`
 * (the test:integration script runs it first).
 */
let server: TestServer;
before(async () => {
  server = await startTestServer({ RATE_LIMIT_PER_MIN: "10000" });
});
after(async () => {
  await server?.stop();
});

describe("request correlation over HTTP", () => {
  it("returns X-Request-Id on every response and echoes a safe inbound id", async () => {
    const res = await fetch(`${server.baseUrl}/healthz`, { headers: { "x-request-id": "client-trace-42" } });
    assert.equal(res.headers.get("x-request-id"), "client-trace-42");
  });

  it("replaces an unsafe inbound id instead of reflecting it", async () => {
    const res = await fetch(`${server.baseUrl}/healthz`, { headers: { "x-request-id": "evil id with spaces" } });
    const id = res.headers.get("x-request-id") || "";
    assert.match(id, /^req_[0-9a-f]{24}$/);
  });

  it("mints an id for requests that send none", async () => {
    const res = await fetch(`${server.baseUrl}/healthz`);
    assert.match(res.headers.get("x-request-id") || "", /^req_/);
  });

  it("OpenAI-style error bodies carry the request id for support correlation", async () => {
    const res = await fetch(`${server.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-request-id": "support-7" },
      body: JSON.stringify({ model: "alo-auto", messages: [] })
    });
    assert.equal(res.status, 401, "no ALO key supplied");
    assert.equal(res.headers.get("x-request-id"), "support-7");
  });
});

describe("transport security in production", () => {
  it("sends Strict-Transport-Security when NODE_ENV=production", async () => {
    const res = await fetch(`${server.baseUrl}/healthz`);
    assert.match(res.headers.get("strict-transport-security") || "", /max-age=31536000; includeSubDomains/);
  });

  it("keeps the existing hardening headers", async () => {
    const res = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.ok(res.headers.get("content-security-policy"));
  });
});

describe("admin login brute-force protection", () => {
  it("locks the source after repeated failures and answers 429 with Retry-After", async () => {
    const attempt = (token: string) =>
      fetch(`${server.baseUrl}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ adminToken: token })
      });
    let last: Response | undefined;
    for (let i = 0; i < 10; i++) last = await attempt("wrong-token-" + i);
    assert.equal(last!.status, 401, "tenth failure is still reported as invalid");
    const locked = await attempt(server.adminToken);
    assert.equal(locked.status, 429, "valid token is refused while locked out");
    assert.ok(Number(locked.headers.get("retry-after")) > 0);
  });

  it("a spoofed X-Forwarded-For does not escape the lock when TRUST_PROXY is unset", async () => {
    // Without TRUST_PROXY the client key is the socket address, so rotating the
    // forwarded header cannot reset the counter.
    const res = await fetch(`${server.baseUrl}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    assert.equal(res.status, 429, "still locked: the spoofed header was ignored");
  });
});
