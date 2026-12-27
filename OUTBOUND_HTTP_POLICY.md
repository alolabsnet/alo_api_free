# Outbound HTTP policy

Status: **implemented and regression-tested** (unit level, mocked upstreams).
Applies to all server-side outbound HTTP in `server.ts` and `src/core/**`.

## Principle

No server code path may validate a URL and then hand it to global `fetch()`.
Validation without pinning leaves a DNS-rebinding window (the name is
re-resolved at connect time) and lets the platform fetch follow redirects to
unvalidated targets while forwarding credentials. All server-side outbound
HTTP therefore goes through the pinned transports in `src/core/security/`:

| Transport | Use |
| --- | --- |
| `outboundFetch` (`outboundTransport.ts`) | Streaming-capable calls: gateway dispatch, model endpoints, search providers, media, fixed-host vendor calls. |
| `safeFetch` (`safeFetch.ts`) | Buffered calls in console routes (`/api/chat/custom`, model-list probes, proxy tests) and chat tools. |

A CI guard (`scripts/check-security-architecture.mjs`, `npm run
check:architecture`, wired into `.github/workflows/pr-check.yml`) fails the
build if server-side code reintroduces raw `fetch()` to non-relative URLs
outside these modules. Browser-only modules that call relative `/api/*`
endpoints are allowlisted by name in the guard; they construct no external
URLs.

## Address classification (`ssrf.ts`)

IPv4 and IPv6 addresses are parsed to bytes by strict parsers (zone IDs and
malformed forms rejected) and classified: loopback, private (RFC1918),
link-local (incl. cloud metadata `169.254.169.254`), CGNAT `100.64.0.0/10`,
multicast, documentation, benchmarking, reserved, unspecified.

IPv6 transition mechanisms that embed an IPv4 address are classified by the
embedded address:

- IPv4-compatible `::a.b.c.d` (deprecated) — embedded IPv4 rules apply.
- IPv4-mapped `::ffff:a.b.c.d` — embedded IPv4 rules apply.
- IPv4-translated `::ffff:0:0:a.b.c.d` — embedded IPv4 rules apply.
- NAT64 well-known `64:ff9b::/96` and local-use `64:ff9b:1::/48` — embedded
  IPv4 rules apply.
- 6to4 `2002::/16` and ISATAP — embedded IPv4 rules apply.

Metadata addresses are blocked **even when private targets are allowed**
(`allowPrivate: true` never unblocks an embedded/link-local metadata target).

## Pinning and redirects (`outboundTransport.ts`)

For every request and every redirect hop:

1. URL syntax is validated (http/https only unless the caller explicitly
   allows http for local providers; no embedded credentials; no metadata
   hostnames such as `metadata.google.internal`).
2. The hostname is resolved **once**; every returned address must pass
   classification under the caller's policy.
3. The connection is dialed directly to a validated IP. For DNS names, TLS
   SNI and `Host` are preserved and certificate verification is **always on**
   (never disabled). Dialing the IP directly also prevents
   `NODE_USE_ENV_PROXY`-style environment proxying from rerouting the request
   to an unvalidated target.
4. Redirects (301/302/303/307/308) are followed manually, max 5 hops (508
   beyond), each hop re-validated, re-resolved and re-pinned from step 1.
   `Authorization`, `x-api-key` and `Cookie` are stripped on cross-origin
   hops. 303 (and 301/302 for POST) rewrite the method to GET per RFC 9110.
5. Bodies are streamed with a hard size cap and an overall timeout (plus an
   idle-stream timeout); the response body handed to callers is the live
   stream, so large media is not buffered whole. `safeFetch` buffers instead
   and is reserved for small JSON/text console calls.

Default limits (`securityPolicy.ts` → `OUTBOUND_LIMITS`): 30 s timeout,
5 redirects, 32 MiB body. Gateway dispatch: 45 s / 32 MiB. Health probes:
12 s (proxy probes 4 s). Streaming chat in the console path: 300 s.

## Who may reach private addresses (`securityPolicy.ts`)

Single source of truth: `providerAllowsPrivate(provider, baseUrl)`.

- **Explicit local-AI providers** — `ollama`, `lmstudio`, `vllm`, `custom`:
  private/loopback allowed (these are operator-run local model servers).
- **Built-in loopback sidecars** — providers whose *registered default*
  endpoint is loopback (e.g. `9router`, `omniroute`, `freellmapi`,
  `cliproxyapi`, `litellm`, …): private/loopback allowed **only** when no
  explicit `baseUrl` overrides the default. An explicit operator-supplied
  public `baseUrl` never inherits the allowance, and vice versa.
- **Everything else** — public addresses only.
- **Console custom-URL routes** (`/api/chat/custom`, model-list fetch,
  proxy tests): private targets only when the operator sets
  `ALO_ALLOW_PRIVATE_UPSTREAM=true`. This is a deployment-level opt-in, never
  a per-request header.
- **Proxy pool nodes** may carry a persisted per-node `allowPrivate`
  (operator-set at creation) so health probes apply the same policy as
  registration; default is `false`.

Fixed public hosts (OpenAI, Anthropic, Google, OpenRouter, Groq, DeepSeek,
Mistral, HuggingFace, DuckDuckGo) need no allowance — they resolve publicly
and are pinned like everything else. User-supplied URLs never gain private
access by naming a local-sounding provider; the allowance follows the
*registered provider configuration*, not request input.

## TLS invariants

- Certificate verification is never disabled, including for local providers.
  (Local providers are reached by IP pinning with SNI/Host preserved; a
  self-signed local endpoint with a mismatched name will fail TLS — that is
  intentional.)
- No fallback from pinned dial to global DNS resolution on error: failures
  surface as errors.

## Evidence

`tests/unit/ssrf.test.ts`, `tests/unit/safeFetch.test.ts`,
`tests/unit/outboundTransport.test.ts` (includes a real TLS certificate
rejection test against a local server with a bogus certificate),
`tests/unit/failover.test.ts` (real local mock upstream). See
`SECURITY_TEST_EVIDENCE.md`.

## Known boundary

Pinning is per-request: each hop resolves fresh and validates before dialing,
so there is no cross-request DNS cache to poison — but also no protection
against a hostname whose *first* resolution is attacker-controlled within
policy (e.g. a public IP the operator chose). The policy governs *where*
traffic may go, not whether a public target is trustworthy.
