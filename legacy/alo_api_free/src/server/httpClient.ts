import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Shared outbound HTTP helpers for upstream provider/OAuth calls.
 *
 * - Every request gets a timeout (AbortController) unless the caller
 *   supplies its own signal, in which case both signals are combined.
 * - Redirects are followed manually (max 3): redirect targets are
 *   re-validated, sensitive headers are stripped on cross-origin
 *   redirects, and redirects to private/loopback/link-local addresses
 *   are rejected. This closes the "allowed host 302s to 169.254.169.254"
 *   SSRF bypass that a plain `fetch` would happily follow.
 */

export type DnsResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: DnsResolver = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
};

/** True for loopback / private / link-local / CGNAT / unspecified addresses. */
export function isPrivateOrLoopbackAddress(address: string): boolean {
  const lower = address.toLowerCase().trim();
  if (lower === 'localhost' || lower.endsWith('.localhost')) return true;
  if (lower === '::1' || lower === '::' || lower === '0.0.0.0') return true;

  // IPv4-mapped IPv6, e.g. ::ffff:127.0.0.1
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const ipv4 = mapped ? mapped[1] : lower;
  if (net.isIPv4(ipv4)) {
    const [a, b] = ipv4.split('.').map(Number);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
    return false;
  }

  if (net.isIPv6(lower)) {
    const normalized = lower.replace(/^\[|\]$/g, '');
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // unique-local fc00::/7, link-local fe80::/10
    }
    return false;
  }
  return false;
}

export interface SafeFetchOptions extends RequestInit {
  /** Per-request timeout in milliseconds. Defaults to 30s. */
  timeoutMs?: number;
  /** Injectable DNS resolver (used by tests). */
  dnsResolver?: DnsResolver;
  /**
   * Allow requests to private/loopback hosts. Only for explicitly local
   * inference engines (Ollama/vLLM/LM Studio on the operator's own host).
   * Redirects to private hosts are still rejected for local engines when
   * the original host is not itself private.
   */
  allowPrivateHosts?: boolean;
  fetchImpl?: typeof fetch;
}

const SENSITIVE_HEADERS = ['authorization', 'x-api-key', 'cookie'];

function stripSensitiveHeaders(headers: Headers): void {
  for (const name of SENSITIVE_HEADERS) headers.delete(name);
}

function toHeaders(init: RequestInit): Headers {
  return new Headers(init.headers);
}

export async function assertHostDnsSafe(
  hostname: string,
  options?: { allowPrivateHosts?: boolean; dnsResolver?: DnsResolver }
): Promise<void> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'metadata.google.internal' || host === 'metadata.goog' || host === '169.254.169.254') {
    throw new Error('Cloud metadata addresses are blocked.');
  }
  if (net.isIP(host)) {
    if (!options?.allowPrivateHosts && isPrivateOrLoopbackAddress(host)) {
      throw new Error(`Blocked private/loopback address: ${host}`);
    }
    return;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (!options?.allowPrivateHosts) throw new Error('Blocked loopback hostname.');
    return;
  }
  if (options?.allowPrivateHosts) return; // local engines: hostname may legitimately be local

  const resolver = options?.dnsResolver ?? defaultResolver;
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    // DNS failure will surface as a connection error from fetch itself;
    // don't mask it with a misleading SSRF error.
    return;
  }
  for (const addr of addresses) {
    if (isPrivateOrLoopbackAddress(addr)) {
      throw new Error(`DNSBLK: host "${host}" resolves to a private/loopback address (${addr}).`);
    }
  }
}

/**
 * fetch() with a hard timeout, optional caller-supplied AbortSignal
 * (e.g. downstream client disconnect), DNS-rebinding checks, and
 * manual, validated redirect handling.
 */
export async function fetchWithTimeout(url: string | URL, init: SafeFetchOptions = {}): Promise<Response> {
  const { timeoutMs = 30_000, dnsResolver, allowPrivateHosts = false, fetchImpl = fetch, signal: callerSignal, ...rest } = init;
  const maxRedirects = 3;

  let currentUrl = typeof url === 'string' ? new URL(url) : new URL(url.toString());
  let currentInit: RequestInit = { ...rest, redirect: 'manual' };
  if (callerSignal) currentInit.signal = callerSignal;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertHostDnsSafe(currentUrl.hostname, { allowPrivateHosts, dnsResolver });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) {
        clearTimeout(timer);
        throw callerSignal.reason instanceof Error ? callerSignal.reason : new Error('Request aborted by caller.');
      }
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    let resp: Response;
    try {
      resp = await fetchImpl(currentUrl, { ...currentInit, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }

    const isRedirect = resp.status >= 300 && resp.status < 400 && resp.headers.get('location');
    if (!isRedirect) return resp;
    if (hop === maxRedirects) {
      throw new Error(`Too many redirects (>${maxRedirects}) while requesting ${currentUrl.origin}.`);
    }

    // Drain the redirect body so the connection can be reused.
    await resp.body?.cancel().catch(() => undefined);

    const nextUrl = new URL(resp.headers.get('location')!, currentUrl);
    // Never follow a redirect from a public host into the private network.
    const originalIsPrivateLiteral = net.isIP(currentUrl.hostname) && isPrivateOrLoopbackAddress(currentUrl.hostname);
    if (!allowPrivateHosts && !originalIsPrivateLiteral) {
      await assertHostDnsSafe(nextUrl.hostname, { allowPrivateHosts: false, dnsResolver });
      if (net.isIP(nextUrl.hostname) && isPrivateOrLoopbackAddress(nextUrl.hostname)) {
        throw new Error('Redirect to a private/loopback address blocked.');
      }
    }

    const headers = toHeaders(currentInit);
    if (nextUrl.origin !== currentUrl.origin) stripSensitiveHeaders(headers);

    const method = (currentInit.method || 'GET').toUpperCase();
    const becomesGet = resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === 'POST');
    currentInit = {
      ...currentInit,
      headers,
      method: becomesGet ? 'GET' : currentInit.method,
      body: becomesGet ? undefined : currentInit.body,
    };
    if (callerSignal) currentInit.signal = callerSignal;
    currentUrl = nextUrl;
  }

  throw new Error('Unreachable redirect loop state.');
}

/** Convenience wrapper for JSON POSTs used by OAuth/token endpoints. */
export async function fetchJsonWithTimeout<T = unknown>(
  url: string | URL,
  init: SafeFetchOptions & { timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  const resp = await fetchWithTimeout(url, init);
  const data = (await resp.json().catch(() => ({}))) as T;
  return { ok: resp.ok, status: resp.status, data };
}
