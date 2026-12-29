# Security model

This document describes what ALO AI protects, how, and what remains an
operator's responsibility.

## Trust boundaries

```
Untrusted                    │ Boundary                    │ Trusted
─────────────────────────────┼─────────────────────────────┼──────────────────────
/v1 callers with an ALO key  │ scope + quota + allowlist   │ gateway engine
console users                │ admin session / admin token │ /api routes
user-supplied URLs           │ SSRF guard + pinned transport│ outbound fetch
generated code               │ node --permission + sandbox │ host
workspace file paths         │ realpath containment        │ repository files
browser console              │ never holds credentials     │ server vault
```

## Authentication

**Public API (`/v1`)** — an active ALO key in `Authorization: Bearer sk-alo-ai-…` or
`x-api-key`. Legacy `alo-live-*` issuance in `gatewayRouter.ts` is not the active
key path. Keys are compared by SHA-256 hash, so the store never contains a
usable plaintext key. Each key carries:

- `scopes` — `chat`, `image`, `video`, `audio`, `embeddings`, `tools`, `admin`.
  `admin` implies all; nothing else implies `admin`. Keys created without scopes
  receive the legacy inference/models/usage defaults; an explicitly empty list
  grants no capability.
- `allowedModels` — optional exact-match allowlist.
- `rpmLimit` and `dailyTokenQuota` — enforced per key. The UTC daily window
  rolls transactionally: the roll and its persistence are one synchronous
  unit, concurrent verifications are idempotent, and if the roll cannot be
  persisted the key fails closed with 503 instead of serving a quota decision
  from unrecorded state. Lifetime counters are never reset by a roll.
- `isActive` — revocation is immediate.

Query-string credentials are rejected. This is deliberate: URLs end up in access
logs, proxy logs, `Referer` headers and browser history.

**Console (`/api`)** — either the `x-alo-admin-token` header or an
`alo_admin_session` cookie obtained from `POST /api/session`. The cookie is:

- `HttpOnly` — not readable by JavaScript, so XSS cannot exfiltrate it;
- `SameSite=Strict` — not sent on cross-site requests, so CSRF is structurally
  blocked;
- `Secure` when `NODE_ENV=production`;
- HMAC-SHA256 signed over an expiry with the admin token as the key, so it cannot
  be forged or extended, and rotating `ALO_ADMIN_TOKEN` invalidates every session.

If `ALO_ADMIN_TOKEN` is unset in production, admin routes return **503** — a
misconfigured server fails closed rather than running open.

The gateway control plane (`/api/gateway/*`) accepts the admin token header or an
authenticated console session. A session is not a weaker credential: it is an
HMAC of the admin token with a 12h expiry, delivered as an HttpOnly,
SameSite=Strict cookie that JavaScript cannot read and cross-site requests cannot
send. ALO API keys — including `admin`-scoped ones — never reach this surface.

## Credential storage

Provider secrets are encrypted with AES-256-GCM before they are written to
`alo_gateway_store.json`. The master key is either:

1. the file `tmp/.alo_gateway_master.key` (mode 0600), or
2. `ALO_GATEWAY_SECRET`, hashed with SHA-256.

**Precedence rule:** if a key file already exists, it wins even when
`ALO_GATEWAY_SECRET` is set, and a warning is logged. Switching keys would make
every stored provider credential undecryptable. Rotation is a deliberate,
documented procedure (see docs/OPERATIONS.md), not an implicit side effect of
adding an environment variable.

The browser never stores provider credentials. `/api/credentials` is the only
path, and it writes to the encrypted store. The previous implementation kept
"encrypted" keys in `localStorage` under a passphrase derived from a device id
stored beside the ciphertext; that offered no protection against XSS and has been
removed, with legacy entries purged on boot.

## Code sandbox

Both execution entry points — `POST /api/code/sandbox` and the
`code_execution_tool` agent tool — run through the single shared runner in
`src/core/security/sandboxRunner.ts`. User-submitted code never runs with the
server's privileges:

- `node --permission --allow-fs-read=<sandbox> --allow-fs-write=<sandbox>`, so the
  runtime denies filesystem access outside the per-run sandbox root;
- `unshare -rn` (probed at runtime) drops the network namespace where the host
  permits it; the isolation actually in effect is reported back in the
  response/logs rather than assumed;
- source is rejected if it references `child_process`, `worker_threads`,
  `vm`, `process.binding`, or a dynamic `import()` — the check is fast
  feedback only; the permission model is the boundary;
- scrubbed environment (no server secrets), `execFile` without a shell,
  10 second wall-clock limit, 512 KB output cap, SIGKILL on overrun, per-run
  temp directory cleaned up afterwards.

Defence in depth: even if the source filter misses a construct, the permission
model and the network namespace still bound the damage. See
`SANDBOX_SECURITY_POLICY.md`.

## SSRF and outbound HTTP

All server-side outbound HTTP goes through one of two pinned transports in
`src/core/security/` — `outboundFetch` (streaming) and `safeFetch`
(buffering). Neither validates-then-calls global `fetch()`:

1. **Syntax** — only `http`/`https`, no embedded credentials, no metadata
   hostnames (`169.254.169.254`, `metadata.google.internal`, …).
2. **Byte-level address classification** — IPv4 and IPv6 addresses are parsed
   to bytes and classified (loopback, private, link-local, CGNAT, multicast,
   documentation, reserved, unspecified). IPv6 transition forms that embed an
   IPv4 address — IPv4-compatible `::a.b.c.d`, IPv4-mapped `::ffff:a.b.c.d`,
   IPv4-translated `::ffff:0:0:a.b.c.d`, NAT64 `64:ff9b::/96` and local-use
   `64:ff9b:1::/48`, 6to4, ISATAP — are classified by their embedded IPv4
   address, so `::127.0.0.1` and `64:ff9b::a9fe:a9fe` cannot smuggle a
   private target past the guard.
3. **Resolution + pinning** — the hostname is resolved once per request; every
   answer must pass classification, and the connection is dialed directly to
   the validated IP (TLS SNI/Host preserved for names; certificate
   verification always on). A second resolution cannot swap the target
   (no DNS-rebinding window), and `NODE_USE_ENV_PROXY` cannot reroute the dial.
4. **Redirects** — followed manually, each hop re-validated and re-pinned,
   capped at 5 (HTTP 508 beyond that), with `Authorization`, `x-api-key` and
   `Cookie` stripped on cross-origin hops.

`ALO_ALLOW_PRIVATE_UPSTREAM=true` permits private/loopback targets for operators
who intentionally front a local model server. Metadata addresses remain blocked
regardless — including when embedded in a mapped/translated/NAT64 form.

Which providers may use private addresses at all is centralized in
`src/core/security/securityPolicy.ts`: explicit local-AI providers (Ollama,
LM Studio, vLLM, custom) and built-in loopback sidecars (default endpoints
only) may; every other provider base URL must be public. See
`OUTBOUND_HTTP_POLICY.md` for the full policy. A CI guard
(`scripts/check-security-architecture.mjs`) fails the build if server code
reintroduces raw `fetch()` or shell `exec()` outside the approved modules.

## CORS (`/v1`)

Browser access to the public API is controlled by `CORS_ALLOWED_ORIGINS`:

- **Production:** only an explicit, validated origin allowlist is honoured.
  `*` is rejected (with a startup warning), malformed entries are dropped,
  and arbitrary origins are never reflected. With no valid origins configured
  CORS is disabled entirely — server-to-server SDK clients are unaffected,
  because CORS only gates browsers.
- **Development:** an explicitly configured allowlist (including `*` for local
  tooling) is honoured; unconfigured, the usual localhost dev origins are
  allowed.

No `Access-Control-Allow-Credentials` is emitted; `/v1` auth is by explicit
`Authorization`/`x-api-key` headers from approved origins only. The `/api`
console surface emits no CORS headers (same-origin only).

## Logging and redaction

- ALO keys, OpenAI/Anthropic/Google/Groq/NVIDIA/HuggingFace tokens and bearer
  tokens are redacted in audit logs.
- Query strings are stripped from logged URLs.
- Request bodies are never logged.
- The audit log records route, method, status, client IP and redacted details.

## Path containment

All file operations resolve `realpath` and compare with a path separator, so:

- `../../etc/passwd` → rejected;
- `/srv/app-backup` when the root is `/srv/app` → rejected (the old
  `startsWith()` check accepted this);
- a symlink inside the root pointing outside → rejected.

## What remains the operator's responsibility

- Serving the app over TLS (session cookies are `Secure` in production, which
  requires HTTPS).
- Setting `TRUST_PROXY` correctly. Setting it to `true` behind no proxy lets a
  client spoof `X-Forwarded-For` and evade rate limiting.
- Keeping `ALO_ADMIN_TOKEN` and the master key out of shell history, process
  arguments and chat. Use a secret manager.
- Off-host backups of the store **and** the key together.
- Pinning the deploy host key (`UBUNTU_KNOWN_HOSTS`).

## Reporting

Security issues: contact ALO Labs privately rather than opening a public issue.
