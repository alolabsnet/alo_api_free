import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, type TestServer } from "../helpers/server";

/**
 * Unified ALO API surface (master prompt §7): /v1/responses routing,
 * GET /v1/models/:id, GET /v1/key, the alo-embedding alias, /v1/videos,
 * and honest 501s for endpoints with no backing implementation.
 *
 * No provider credentials are configured in the test server, so inference
 * routes resolve to the pipeline's honest "no compatible model" 503 — which
 * still proves the route is wired (a missing route would be a JSON 404).
 */

let server: TestServer;
let apiKey = "";
let adminSession = "";
const url = (p: string) => `${server.baseUrl}${p}`;
const keyHeaders = () => ({ authorization: `Bearer ${apiKey}`, "content-type": "application/json" });

before(async () => {
  server = await startTestServer({ ALO_ADMIN_PASSCODE: "unified-it-passcode-0123456789" });
  const login = await fetch(url("/api/auth/login"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "unified-it-passcode-0123456789" }),
  });
  assert.equal(login.status, 200, `admin login failed: ${login.status}`);
  adminSession = ((await login.json()) as { token: string }).token;
  assert.match(adminSession, /^alo_sess_/);

  const create = await fetch(url("/admin/keys"), {
    method: "POST",
    headers: { authorization: `Bearer ${adminSession}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "unified-it", ownerLabel: "Integration Test" }),
  });
  const createText = await create.text();
  assert.equal(create.status, 201, `key creation failed: ${create.status} ${createText}`);
  const created = JSON.parse(createText) as { secret: string };
  apiKey = created.secret;
  assert.match(apiKey, /^sk-alo-ai-/);
});

after(async () => {
  await server.stop();
});

describe("GET /v1/models/:id", () => {
  it("returns an alias object for a known alias", async () => {
    const res = await fetch(url("/v1/models/alo-auto"), { headers: keyHeaders() });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { id: string; object: string };
    assert.equal(body.id, "alo-auto");
    assert.equal(body.object, "model_alias");
  });

  it("returns alo-embedding as a registered alias", async () => {
    const res = await fetch(url("/v1/models/alo-embedding"), { headers: keyHeaders() });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { id: string; object: string };
    assert.equal(body.id, "alo-embedding");
    assert.equal(body.object, "model_alias");
  });

  it("returns an honest 404 for an unknown model", async () => {
    const res = await fetch(url("/v1/models/model-that-does-not-exist"), { headers: keyHeaders() });
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: { type: string } };
    assert.equal(body.error.type, "model_not_found");
  });

  it("does not shadow GET /v1/models/availability", async () => {
    const res = await fetch(url("/v1/models/availability"), { headers: keyHeaders() });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { models: unknown[] };
    assert.ok(Array.isArray(body.models));
  });

  it("rejects anonymous model metadata", async () => {
    const res = await fetch(url("/v1/models/alo-auto"));
    assert.equal(res.status, 401);
  });

  it("allows an authenticated caller to read discovery routes", async () => {
    const res = await fetch(url("/v1/sectors"), { headers: keyHeaders() });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { sectors: unknown[] };
    assert.ok(Array.isArray(body.sectors));
  });
});

describe("GET /v1/key", () => {
  it("requires authentication", async () => {
    const res = await fetch(url("/v1/key"));
    assert.equal(res.status, 401);
  });

  it("returns sanitized key metadata without secrets", async () => {
    const res = await fetch(url("/v1/key"), { headers: keyHeaders() });
    assert.equal(res.status, 200);
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    assert.equal(body.object, "api_key");
    assert.equal(body.name, "unified-it");
    assert.ok(!("keyHash" in body), "key hash must never be exposed");
    assert.ok(!text.includes(apiKey), "raw secret must never be echoed back");
  });
});

describe("POST /v1/responses is wired into the inference pipeline", () => {
  it("unknown model yields pipeline 503, not route 404", async () => {
    const res = await fetch(url("/v1/responses"), {
      method: "POST",
      headers: keyHeaders(),
      body: JSON.stringify({ model: "model-that-does-not-exist", input: "hello" }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(body.error.message, /No compatible available model/);
  });

  it("requires a valid API key", async () => {
    const res = await fetch(url("/v1/responses"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "alo-auto", input: "hello" }),
    });
    assert.equal(res.status, 401);
  });
});

describe("honest unsupported capability endpoints", () => {
  const cases: Array<[string, string]> = [
    ["POST", "/v1/batches"],
    ["GET", "/v1/batches/batch_missing"],
    ["DELETE", "/v1/batches/batch_missing"],
    ["POST", "/v1/images/edits"],
    ["POST", "/v1/audio/translations"],
    ["GET", "/v1/videos/video_missing"],
  ];
  for (const [method, path] of cases) {
    it(`${method} ${path} -> 401 when unauthenticated, 501 when authenticated`, async () => {
      const anon = await fetch(url(path), { method });
      assert.equal(anon.status, 401, `${method} ${path} anon`);
      const res = await fetch(url(path), {
        method,
        headers: keyHeaders(),
        body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify({ model: "alo-auto" }),
      });
      assert.equal(res.status, 501, `${method} ${path} authed`);
      const body = (await res.json()) as { error: { type: string } };
      assert.equal(body.error.type, "not_implemented");
    });
  }

  it("POST /v1/videos behaves like video generation (503 with no video model registered)", async () => {
    const res = await fetch(url("/v1/videos"), {
      method: "POST",
      headers: keyHeaders(),
      body: JSON.stringify({ model: "alo-video", prompt: "a red cube" }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(body.error.message, /video/);
  });
});
