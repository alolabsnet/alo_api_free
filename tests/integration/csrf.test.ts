import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

/**
 * CSRF protection for cookie-authenticated administrative mutations.
 *
 * The console uses a signed HttpOnly SameSite=Strict session cookie plus a
 * double-submit header bound to that session. Header credentials (admin token /
 * Bearer) are immune to CSRF by construction and must keep working unchanged.
 */

let server: TestServer;
const url = (p: string) => `${server.baseUrl}${p}`;

interface Session {
  cookie: string;
  csrf: string;
}

async function createSession(): Promise<Session> {
  const res = await fetch(url("/api/session"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminToken: server.adminToken })
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  const setCookies = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") || ""];
  const joined = setCookies.join("; ");
  assert.match(joined, /alo_admin_session=/);
  assert.match(joined, /alo_csrf=/);
  assert.doesNotMatch(joined.split("alo_admin_session=")[1].split(";")[0], /alo_csrf/, "sanity");
  const cookie = setCookies
    .map((value: string) => value.split(";")[0])
    .filter((value: string) => value.startsWith("alo_admin_session=") || value.startsWith("alo_csrf="))
    .join("; ");
  assert.ok(body.csrfToken);
  return { cookie, csrf: body.csrfToken };
}

before(async () => {
  server = await startTestServer({ ALO_ROTATION_MAX_ENDPOINTS: "0" });
});

after(async () => {
  await server.stop();
});

describe("CSRF — cookie-authenticated mutations", () => {
  it("issues a signed session plus a bound double-submit token", async () => {
    const session = await createSession();
    assert.equal(session.csrf.length >= 16, true);
    const check = await fetch(url("/api/session"), { headers: { cookie: session.cookie } });
    assert.equal((await check.json()).authenticated, true);
  });

  it("allows a cookie-authenticated mutation with the matching token", async () => {
    const session = await createSession();
    const res = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: { cookie: session.cookie, "x-alo-csrf": session.csrf }
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).success, true);
  });

  it("rejects a cookie-authenticated mutation without a token", async () => {
    const session = await createSession();
    const res = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: { cookie: session.cookie }
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /CSRF/);
  });

  it("rejects a forged or tampered token", async () => {
    const session = await createSession();
    for (const forged of ["A".repeat(session.csrf.length), `${session.csrf}x`, "deadbeef"]) {
      const res = await fetch(url("/api/gateway/rotation/tick"), {
        method: "POST",
        headers: { cookie: session.cookie, "x-alo-csrf": forged, "content-type": "application/json" },
        body: JSON.stringify({})
      });
      assert.equal(res.status, 403, `forged token ${forged.slice(0, 12)}… must be rejected`);
    }
  });

  it("rejects a cross-origin mutation even with a valid token", async () => {
    const session = await createSession();
    const forgedOrigin = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: {
        cookie: session.cookie,
        "x-alo-csrf": session.csrf,
        origin: "https://evil.example"
      }
    });
    assert.equal(forgedOrigin.status, 403);
    assert.match((await forgedOrigin.json()).error, /Cross-origin/);

    const forgedReferer = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: {
        cookie: session.cookie,
        "x-alo-csrf": session.csrf,
        referer: "https://evil.example/admin"
      }
    });
    assert.equal(forgedReferer.status, 403);

    const sameOrigin = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: {
        cookie: session.cookie,
        "x-alo-csrf": session.csrf,
        origin: server.baseUrl
      }
    });
    assert.equal(sameOrigin.status, 200, "a same-origin browser request is accepted");

    const sameOriginReferer = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: {
        cookie: session.cookie,
        "x-alo-csrf": session.csrf,
        referer: `${server.baseUrl}/admin`
      }
    });
    assert.equal(sameOriginReferer.status, 200);
  });

  it("leaves cookie GETs and header-authenticated mutations unchanged", async () => {
    const session = await createSession();
    const read = await fetch(url("/api/gateway/rotation/status"), {
      headers: { cookie: session.cookie, origin: "https://evil.example" }
    });
    assert.equal(read.status, 200, "safe methods do not require a CSRF token");

    const headerAuth = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: adminHeaders(server)
    });
    assert.equal(headerAuth.status, 200, "admin-token callers never need CSRF");
  });

  it("does not accept a token minted for a different session", async () => {
    const first = await createSession();
    const second = await createSession();
    assert.notEqual(first.csrf, second.csrf, "each session gets its own token");
    const res = await fetch(url("/api/gateway/rotation/stop"), {
      method: "POST",
      headers: { cookie: first.cookie, "x-alo-csrf": second.csrf }
    });
    assert.equal(res.status, 403);
  });
});
