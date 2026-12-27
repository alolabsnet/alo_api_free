# ALO AI Security Baseline (Directive §9 — canonical)

Supersedes the earlier snapshot in `security-baseline.md` (kept for history).
Verified scope: automated tests (88, incl. security suites) + production
smoke on 2026-12-27. Items marked NOT VERIFIED have no test evidence yet.

## Authentication & authorization — VERIFIED
- Admin login: scrypt + timing-safe compare; env-passcode mode via digest
  compare; dummy scrypt on unknown accounts (no fast-path oracle).
- Brute-force: login 10/min/IP → 429 (tested); claim 5/min/IP; console
  endpoints 30/min/IP+actor; production claim refused once passcode set.
- Sessions: bearer tokens (`alo_sess_…`), memory-only in browser, logout
  invalidates (tested); in-memory server-side (restart = sessions dropped).
- API keys: SHA-256 at rest, secret shown once, prefix display,
  scopes/expiry/model-allowlist/paid-gate/RPM/daily-token enforcement.
- Roles: admin (full), API-key principal (inference-scoped), account user
  (portal), anonymous (public endpoints only). Every `/admin/*` route sits
  behind `requireAdmin` (401s tested, incl. new platform/media surfaces).
- First-admin bootstrap: env passcode recommended; claim flow rate-limited
  and production-locked (F-10).

## Encryption — VERIFIED
- Provider credentials: AES-256-GCM at rest with per-record IV/auth tag.
- Production **fails fast** without `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`
  (boot abort smoke-verified). Key must be ≥32 bytes (hex/base64 accepted
  per `security.ts` parsing — see ENVIRONMENT_CONTRACT).
- Rotation strategy: **documented gap** — rotating the key requires
  re-encrypting stored credentials (decrypt-with-old/encrypt-with-new job);
  no rotation tooling ships today. Owner action if rotation is required.
- No plaintext secrets in logs (redactor + tests), errors (sanitized), or
  public payloads. Backups preserve encryption (restore cannot decrypt
  without the key — by design).

## Network security — VERIFIED
- Centralized egress (`httpClient.ts`): timeouts, combined abort signals,
  DNS-rebinding re-check at connect, ≤3 redirects revalidated hop-by-hop,
  `Authorization` stripped cross-origin.
- SSRF validation at provider create/patch: URL parsing, embedded-credential
  rejection, DNS resolution with private/loopback/link-local/CGNAT/
  metadata rejection for IPv4, IPv6, and IPv4-mapped IPv6 (classification
  unit-tested incl. `::ffff:127.0.0.1`, `100.64.0.0/10`, `fe80::/10`).
- Loopback allowed only for local providers / loopback integration probes
  (explicit hostname gate); metadata `169.254.169.254` always blocked.
- Destination policy: provider baseUrls are admin-configured allowlist by
  construction; no user-controlled URLs are fetched.

## Web security — VERIFIED
- CORS exact-match (lookalikes rejected, tested); CSP with
  `frame-ancestors 'none'`; HSTS in production; `nosniff`; `DENY` framing;
  Referrer/Permissions policies; `x-powered-by` off.
- CSRF: bearer-header auth (no cookie sessions) + exact-match CORS →
  minimal surface (F-21). If cookie auth is ever added, re-evaluate.
- Body limits: JSON 4 MB → 413 (tested); malformed JSON → 400 (tested);
  central error middleware sanitizes 500s with `request_id`.
- Rate limits on auth + console surfaces (above); metrics/overview reads
  are bounded/cached (no amplification).

## Application security — VERIFIED (scoped)
- Path traversal: Code Agent containment on every FS op (escape tests).
- Command injection: fixed-argv enums, `execFile` without shell, allowlist
  rejection tests (arbitrary strings → 400).
- SQL injection: no SQL layer (JSON store) — N/A today; revisit with F-15.
- XSS: React rendering + CSP; tokens memory-only.
- AuthZ bypass/IDOR: admin middleware on all admin routes; account routes
  scoped by session; platform objects admin-only (401 tests).
- File upload abuse: no upload endpoints; workspace writes are size-capped
  text, admin-only. ZIP extraction: none exists.
- Audit-log integrity: append-only via API (no mutation endpoints); ledger
  corrections are new signed entries.
- Dependency vulnerabilities: `npm audit` clean at lockfile generation
  (0 vulnerabilities); CI installs with `npm ci`.

## NOT VERIFIED / open
- Frontend DOM/component tests (F-18); Docker build (F-19); external pen
  test (none performed); key-rotation tooling (gap above); session
  fixation on pre-auth tokens (no pre-auth session cookies exist — bearer
  issued only post-login, N/A by design).
