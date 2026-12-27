import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import {
  registerSessionCsrfValidator,
  registerSessionValidator,
  requireAdminOrSession
} from "../../src/core/security/auth";

/**
 * CSRF / origin policy for the cookie-authenticated console.
 *
 * Requires both rejection tests (forged token, cross-origin, missing token) and
 * authorized-success tests (same-origin token, approved origin, header token).
 */

const TOKEN = "a".repeat(64);
const previousToken = process.env.ALO_ADMIN_TOKEN;

function req(overrides: Partial<Request> = {}): Request {
  return {
    method: "POST",
    headers: { host: "admin.example.test" },
    ...overrides
  } as unknown as Request;
}

function response() {
  const result = { status: 0, body: undefined as any };
  const res = {
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: unknown) {
      result.body = body;
      return this;
    }
  } as unknown as Response;
  return { res, result };
}

function call(request: Request): { next: boolean; status: number; body: any } {
  let next = false;
  const { res, result } = response();
  requireAdminOrSession(request, res, (() => {
    next = true;
  }) as NextFunction);
  return { next, status: result.status, body: result.body };
}

before(() => {
  process.env.ALO_ADMIN_TOKEN = TOKEN;
});

after(() => {
  if (previousToken === undefined) delete process.env.ALO_ADMIN_TOKEN;
  else process.env.ALO_ADMIN_TOKEN = previousToken;
  delete process.env.ALO_ALLOWED_ADMIN_ORIGINS;
});

beforeEach(() => {
  registerSessionValidator(() => true);
  registerSessionCsrfValidator((request) => request.headers["x-alo-csrf"] === "csrf-ok");
});

describe("Cookie-session CSRF policy", () => {
  it("accepts a same-origin mutation carrying the session token", () => {
    const outcome = call(req({ headers: { host: "admin.example.test", origin: "https://admin.example.test", "x-alo-csrf": "csrf-ok" } }));
    assert.equal(outcome.next, true);
    assert.equal(outcome.status, 0);
  });

  it("accepts a matching Referer and an explicitly allowed origin", () => {
    assert.equal(
      call(req({ headers: { host: "admin.example.test", referer: "https://admin.example.test/hub", "x-alo-csrf": "csrf-ok" } })).next,
      true
    );
    process.env.ALO_ALLOWED_ADMIN_ORIGINS = "https://console.example.test, https://other.test";
    assert.equal(
      call(req({ headers: { host: "admin.example.test", origin: "https://console.example.test", "x-alo-csrf": "csrf-ok" } })).next,
      true
    );
    delete process.env.ALO_ALLOWED_ADMIN_ORIGINS;
  });

  it("rejects a missing or foreign CSRF token", () => {
    for (const token of [undefined, "forged", "csrf-ok "]) {
      const headers: Record<string, string> = { host: "admin.example.test", origin: "https://admin.example.test" };
      if (token !== undefined) headers["x-alo-csrf"] = token;
      const outcome = call(req({ headers }));
      assert.equal(outcome.next, false, `token ${token} must fail`);
      assert.equal(outcome.status, 403);
      assert.match(outcome.body.error, /CSRF/);
    }
  });

  it("rejects cross-origin and malformed origins even with a valid token", () => {
    for (const origin of ["https://evil.example", "null", "not-a-url"]) {
      const outcome = call(
        req({ headers: { host: "admin.example.test", origin, "x-alo-csrf": "csrf-ok" } })
      );
      assert.equal(outcome.next, false, `origin ${origin} must fail`);
      assert.equal(outcome.status, 403);
      assert.match(outcome.body.error, /Cross-origin/);
    }
    const referer = call(
      req({ headers: { host: "admin.example.test", referer: "https://evil.example/x", "x-alo-csrf": "csrf-ok" } })
    );
    assert.equal(referer.status, 403);
  });

  it("does not require CSRF for safe methods", () => {
    assert.equal(call(req({ method: "GET", headers: { host: "admin.example.test", origin: "https://evil.example" } })).next, true);
    assert.equal(call(req({ method: "HEAD", headers: { host: "admin.example.test" } })).next, true);
  });

  it("lets header-token callers mutate without CSRF", () => {
    const outcome = call(
      req({ headers: { host: "admin.example.test", origin: "https://evil.example", "x-alo-admin-token": TOKEN } })
    );
    assert.equal(outcome.next, true);
    const bearer = call(req({ headers: { host: "admin.example.test", authorization: `Bearer ${TOKEN}` } }));
    assert.equal(bearer.next, true);
  });

  it("fails closed when no session validator accepts the request", () => {
    registerSessionValidator(() => false);
    const outcome = call(req({ headers: { host: "admin.example.test", "x-alo-csrf": "csrf-ok" } }));
    assert.equal(outcome.next, false);
    assert.equal(outcome.status, 401, "falls through to the admin-token requirement");
  });

  it("fails closed when no CSRF validator is registered", () => {
    registerSessionCsrfValidator(() => false);
    const outcome = call(req({ headers: { host: "admin.example.test", "x-alo-csrf": "csrf-ok" } }));
    assert.equal(outcome.status, 403);
    assert.match(outcome.body.error, /CSRF/);
  });
});
