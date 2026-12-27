> **Superseded 2026-12-27** by `docs/security/ALO_AI_SECURITY_BASELINE.md` (canonical, Directive §9). Kept for history; prefer the canonical baseline + `SECURITY_FINDINGS.md`.

# Security Baseline & Threat Model (Stage 1)

## Control inventory (implemented and tested unless noted)

### Authentication & session management
- Admin: scrypt password hashing with per-record salt; env-passcode mode
  compares SHA-256 digests with `timingSafeEqualHex`; dummy scrypt verify
  on unknown-account paths removes the fast-path timing oracle.
- Login throttling: 10/min/IP admin login; 30/min/IP+actor console endpoints
  (playground/decisions/thinking); 5/min/IP claim endpoint; production
  claim is refused once an env passcode exists.
- API keys: raw secret shown exactly once at creation; stored as SHA-256
  hash with display prefix; scopes/expiry/model-allowlist/paid-gate enforced
  in the inference pipeline.
- Sessions are in-memory bearer tokens (`alo_sess_…`) — restart invalidates
  them (documented limit; single-instance deployment).

### Transport & browser hardening
- Exact-match CORS (origin allowlist incl. `APP_URL`-derived origins);
  prefix-lookalike origins rejected (test-asserted).
- Headers: CSP with `frame-ancestors 'none'`, HSTS (production),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`; `x-powered-by` disabled.
- Central error middleware: malformed JSON → 400, oversized bodies → 413,
  unexpected errors → sanitized 500 with `request_id`; unknown `/api`, `/v1`,
  `/admin` paths return JSON 404 (SPA fallback never swallows API errors).

### Secrets & data protection
- Provider credentials encrypted AES-256-GCM at rest; production boot
  **fails fast** without `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (no ephemeral
  fallback). State file written `0600`, fsynced, atomic rename; `.bak`
  recovery and corrupt-file quarantine preserve evidence.
- Log redaction (`sanitizeLogMessage`) covers keys/tokens/passwords in
  request logs, errors, and audit text.
- Public overview endpoint exposes empty sensitive collections, stripped
  alias bindings, and redacted env flags; full data exists only behind
  `/admin/overview`. Test-asserted: no `keyHash`, `passwordHash`, `baseUrl`.

### SSRF / outbound safety
- Provider base URLs validated at create/patch: scheme allowlist, embedded
  credentials rejected, hostname checks, **DNS resolution performed and
  private/loopback/link-local/CGNAT/metadata answers rejected**.
- All gateway egress goes through `httpClient.ts`: timeouts (default 30 s),
  combined caller-signal abort, DNS-rebinding re-check at connect time,
  manual redirects (≤3) revalidated per hop, `Authorization` stripped on
  cross-origin redirects.
- Integration/tool probes reuse the same client; loopback allowed only for
  explicitly-admin-configured loopback hostnames (local workers). Cloud
  metadata `169.254.169.254` remains blocked even then.

### Routing safety
- Paid models never selected silently (explicit policy + key gates).
- `alo-local` never falls back to hosted models; `alo-free-coding` never
  escalates to paid models and requires tool-calling capability.
- Non-chat model kinds (`tts`, `stt`, `image-*`, `video-*`, …) are rejected
  from chat routing with an explicit reason (`router.ts` kind guard, tested).
- No mid-stream fallback: once bytes flow, failures surface to the client.

### Platform (new) controls
- Every `/admin/platform/*` and `/admin/code-agent/*` route requires the
  admin session middleware; anonymous calls return 401 (smoke + tests).
- Quota ledger is append-only; corrections are new signed entries with
  actor + reason — history cannot be rewritten through the API.
- Approvals are terminal (`pending → approved|rejected` only); gated
  AgentOS runs cannot execute before approval, and rejected runs never run.
- Job kinds are a closed enum; payloads cannot inject code.

### Code Agent sandbox (explicit residual-risk statement)
- Path containment proven on every read/write/list; absolute paths and
  `..` escapes rejected; 1 MiB file caps; directory listing skips
  `node_modules`/`.git` and caps entries.
- Commands: fixed argv via `execFile`, **no shell**. Callers pick a kind
  from `node-version|git-init|git-status|git-diff|npm-test|npm-lint|npm-build`;
  they cannot pass arguments, environment, or command strings. Time-boxed
  (15 s–300 s by kind), output capped, minimal env (`PATH`, `NODE_ENV=test`).
- **Residual risk (accepted, by design):** `npm test/lint/build` executes
  scripts defined by workspace files. Running them is the feature. Mitigations:
  admin-auth required; AgentOS path is approval-gated; every run is
  audit-logged with exit evidence; workspaces are disposable directories,
  not the gateway's own tree. Direct `/run` is an admin convenience and is
  labelled as such in API responses and the dashboard.

## Residual risks & accepted limits
- Single-instance JSON store, in-memory sessions/rate buckets: scale-out
  requires an external store/DB migration (future, additive).
- `TRUST_PROXY` defaults to 1 hop — deployments behind multiple proxies
  must set it explicitly (documented in README/.env.example).
- Ecosystem catalog entries are metadata; presence in the catalog asserts
  nothing about upstream health (same evidence rule as integrations).

## Verification
`npm run check` (strict TS + 71 tests) covers: auth gating (401s), login
rate limit (429), CORS exact-match, header presence, public-overview
redaction, SSRF/DNS/redirect unit tests, store corruption recovery,
quota-ledger append, workspace containment + real command evidence,
approval state machine + gated-run execution/rejection, and
probe-driven integration promotion against a real loopback HTTP endpoint.
