import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "../helpers/dom";
import { getCsrfToken, installCsrfFetch, resetCsrfFetchForTests } from "../../src/lib/csrf";

/**
 * The console's fetch wrapper must attach the CSRF double-submit header to
 * same-origin mutations only. Verified in the DOM harness because the wrapper
 * reads `document.cookie` and `window.location`.
 */

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

afterEach(() => {
  clearCookies();
  resetCsrfFetchForTests();
});

describe("CSRF fetch wrapper — DOM", () => {
  it("adds the token to same-origin mutations only", async () => {
    document.cookie = "alo_csrf=token-abc";
    assert.equal(getCsrfToken(), "token-abc");
    const mock = mockFetch(() => ({ body: { ok: true } }));
    installCsrfFetch();

    await fetch("/api/gateway/rotation/stop", { method: "POST" });
    await fetch("/api/gateway/state");
    await fetch("https://third-party.example/collect", { method: "POST" });

    const [mutation, read, crossOrigin] = mock.calls;
    assert.equal(mutation.headers["x-alo-csrf"], "token-abc");
    assert.equal(read.headers["x-alo-csrf"], undefined, "safe methods carry no token");
    assert.equal(crossOrigin.headers["x-alo-csrf"], undefined, "tokens never leave the origin");
    mock.restore();
  });

  it("preserves caller headers and adds nothing without a session cookie", async () => {
    const mock = mockFetch(() => ({ body: { ok: true } }));
    installCsrfFetch();

    await fetch("/api/gateway/accounts", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(mock.calls[0].headers["x-alo-csrf"], undefined);
    assert.equal(mock.calls[0].headers["content-type"], "application/json");

    document.cookie = "alo_csrf=fresh";
    await fetch("/api/gateway/accounts", { method: "POST", headers: { "x-alo-csrf": "explicit" }, body: "{}" });
    assert.equal(mock.calls[1].headers["x-alo-csrf"], "explicit", "an explicit token is not overwritten");
    mock.restore();
  });
});
