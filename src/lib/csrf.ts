/**
 * CSRF double-submit helper for the admin console.
 *
 * The console authenticates with a signed HttpOnly session cookie. Every
 * cookie-authenticated mutation must also carry the `x-alo-csrf` header whose
 * value matches the signed session payload. The matching value is exposed in a
 * readable `alo_csrf` cookie (double-submit); it is not a credential by itself.
 *
 * Rather than editing dozens of fetch call sites, install a fetch wrapper once
 * at boot. It only touches same-origin requests and never adds the header to
 * cross-origin calls, so tokens cannot leak to third parties.
 */
const CSRF_COOKIE = "alo_csrf";
const CSRF_HEADER = "x-alo-csrf";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

let installed = false;

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!match) return "";
  try {
    return decodeURIComponent(match.slice(prefix.length));
  } catch {
    return "";
  }
}

/** Current double-submit value (empty when there is no session). */
export function getCsrfToken(): string {
  return readCookie(CSRF_COOKIE);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function isSameOrigin(url: string): boolean {
  if (!url.startsWith("http://") && !url.startsWith("https://")) return true; // relative
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function installCsrfFetch(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // In a browser `window.fetch` and the global `fetch` are the same function.
  // Test DOMs (jsdom) may only define one of them, so keep both in sync and
  // always wrap the current global so the chain never stacks stale wrappers.
  const target = window as unknown as { fetch: typeof fetch };
  const original = globalThis.fetch.bind(globalThis);
  const wrapped = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const method = (init.method || (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    if (SAFE_METHODS.has(method) || !isSameOrigin(requestUrl(input))) {
      return original(input, init);
    }
    const token = getCsrfToken();
    if (!token) return original(input, init);
    const headers = new Headers(init.headers || (typeof input === "object" && "headers" in input ? input.headers : undefined));
    if (!headers.has(CSRF_HEADER)) headers.set(CSRF_HEADER, token);
    return original(input, { ...init, headers });
  };
  target.fetch = wrapped;
  if (globalThis.fetch !== wrapped) globalThis.fetch = wrapped;
}

/** Test-only reset so a suite can re-install against a fresh fetch mock. */
export function resetCsrfFetchForTests(): void {
  installed = false;
}
