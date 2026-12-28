# Security Findings Register (Directive §3/§9 input)

Scope tested: authentication/session handling, CORS/headers, SSRF/DNS/
redirects, IP classification (IPv4/IPv6/mapped/CGNAT/link-local), request-
size limits, error sanitization, public/admin separation, path traversal,
command-injection surface, quota/approval integrity — via 88 automated
tests (incl. `tests/security.test.ts`, `tests/modules.test.ts`,
`tests/http.test.ts`, `tests/platform.test.ts`) plus production-bundle
smoke. No penetration test by an external party has been performed; claims
below are bounded to this tested scope.

Severity: C=critical H=high M=medium L=low I=info. Status: FIXED (in this
program, commit-referenced) / ACCEPTED (documented residual) / OPEN.

| ID | Sev | Finding | Status | Evidence / remediation |
|---|---|---|---|---|
| F-01 | H | Console inference endpoints (`playground`, `decisions`, `thinking`) were unauthenticated — anyone could burn provider quota | FIXED `97ed1f9` | `requireAdmin` + 30/min limiter; frontend sends admin token incl. streaming; HTTP tests assert 401 anon |
| F-02 | H | Public overview leaked provider/accounts/bindings/env posture | FIXED `97ed1f9` | Split public (safe-empty/redacted) vs admin overview; tests assert no `keyHash`/`passwordHash`/`baseUrl` in public payload |
| F-03 | H | Account rate-limit check used numeric truthiness (`limiter(...)` object always truthy) — limits were no-ops | FIXED `97ed1f9` | `.allowed` + `clientIp()`; login 429 test-asserted |
| F-04 | H | Production encryption key fell back to ephemeral random — stored credentials unrecoverable after restart | FIXED `97ed1f9` | Boot throws without `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` in production; smoke-verified exit 1 |
| F-05 | H | CORS allowed prefix-lookalike origins (`ai.alolabs.net.evil…`) | FIXED `97ed1f9` | Exact-match origin set; lookalike rejection test-asserted |
| F-06 | M | Missing browser hardening headers; `X-Powered-By` disclosure | FIXED `97ed1f9` | CSP `frame-ancestors 'none'`, HSTS (prod), nosniff, DENY, Referrer/Permissions-Policy; header tests |
| F-07 | M | Async route handlers could hang on rejection; errors leaked HTML/stack shapes | FIXED `97ed1f9` | `asyncHandler` everywhere + central sanitized error middleware (400/413/500 + `request_id`); JSON 404s incl. fixed Express array-mount bug |
| F-08 | M | Outbound provider fetches had no timeouts; DNS-rebinding/redirect SSRF possible at fetch time | FIXED `97ed1f9` | `httpClient.ts`: timeouts, connect-time DNS re-check, ≤3 manual redirects revalidated, auth stripped cross-origin; module tests |
| F-09 | M | Corrupt state file could be silently overwritten (data-loss path) | FIXED `97ed1f9` | Quarantine to `.corrupt-<ts>` (bytes preserved), `.bak` recovery, fsync+atomic `0600` writes; recovery test |
| F-10 | M | Admin login/claim brute-force surface; timing oracle on unknown accounts | FIXED `97ed1f9` | 10/min login, 5/min claim, prod-claim lockout once passcode set, dummy scrypt verify |
| F-11 | L | Backup restore accepted unvalidated payloads | FIXED `97ed1f9` | Zod schemas validate before applying; encrypted secrets survive restore by design |
| F-12 | M | Capability aliases absent; non-chat models could be selected for chat | FIXED `fe6b25e` | `ModelRecord.kind` + router guard; media aliases rejected from chat with actionable errors; media endpoints 503/501-honest |
| F-13 | M | AgentOS had no execution limits or cancellation | FIXED `fe6b25e` | `maxRuntimeMs` deadlines, cooperative cancel, depth-bounded delegation; unit tests |
| F-14 | L | Jobs stuck `running` forever after a crash | FIXED `fe6b25e` | Sweep-start recovery requeues (≤3 attempts → failed) |
| F-15 | M | Single-instance JSON store; in-memory sessions/rate buckets | ACCEPTED | Documented limit; PG/Redis evaluation + triggers in ARCHITECTURE_MAP; no horizontal-scale claim made |
| F-16 | M | Code Agent `npm test/lint/build` executes workspace-defined scripts | ACCEPTED (by design) | Admin-only; AgentOS path approval-gated; no shell; contained FS; every run audit-logged with evidence. Residual risk stated in `docs/security/security-baseline.md` |
| F-17 | L | Integration probes may target loopback workers | ACCEPTED (controlled) | Admin-configured endpoints only; loopback allowed by explicit hostname check; metadata/private still blocked by httpClient |
| F-18 | L | No frontend DOM/component tests (no harness in repo) | OPEN (PARTIAL) | jsdom harness added (`tests/dom/`, 13 tests: admin login/claim modal, alerts panel states). Still open for dashboard, providers, models, routing, playground, streaming, responsive and a11y views (REQ-TST-FE). |
| F-19 | L | Docker image build unverified (no daemon in sandbox) | OPEN | CI on GitHub exercises it; Dockerfile standard multi-stage; do not claim success until CI green (Gate J) |
| F-20 | I | Admin session tokens held in browser memory only (never localStorage) | POSITIVE | Reduces token-theft persistence; session-lifetime XSS still possible in principle → CSP mitigates; logout invalidation test-verified |
| F-21 | I | CSRF surface | POSITIVE/minimal | Auth is `Authorization: Bearer` header (not cookies); exact-match CORS; no cookie session to ride. Documented in THREAT_MODEL |
| F-22 | L | Request logs capped at 1,000 / ledger 5,000 rows (in-state windows) | ACCEPTED | Bounds memory/CPU (anti-amplification); long-term retention needs external store (see F-15 triggers) |
| F-23 | M | Failed admin sign-ins were neither audited nor counted; brute-force attempts were invisible to operators | FIXED (this change) | `login_failed` signal + `admin_login_failed` audit entry recording source IP only (password never stored); `security_incident` alert rule. Test: `alerts.test.ts` “failed admin sign-ins…” |
| F-24 | M | Rate-limit (429) and daily-quota (429) rejections were returned but not recorded, so abuse and quota exhaustion were invisible | FIXED (this change) | Bounded `signals.ts` counters at both rejection sites; `rate_limit_abuse` and `quota_exhaustion` rules. Subjects are key record IDs, never key secrets |
| F-25 | L | State-file write failures propagated with no operator signal | FIXED (this change) | `saveState` records `storage_failure` then rethrows (behavior unchanged); `storage_failure` critical rule. Test: “a failed evaluation save surfaces as a storage_failure signal” |

No critical findings remain open. High findings F-01…F-05 are fixed with
tests. This register is the input to `docs/security/REMEDIATION_REGISTER.md`.

---

## Addendum — 2026-12-28 engagement (master prompt Phase 0)

Verified-good controls re-confirmed by source inspection: SHA-256-only API
key storage (raw secret once at creation; `GET /v1/key` additionally
test-asserts the hash and raw secret never appear in its response),
AES-256-GCM credential encryption with production fail-fast boot, SSRF /
DNS-rebinding-safe outbound fetch, exact-origin CORS, rate limiting and
login throttling, `npm run check:architecture` guard.

| ID | Sev | Finding | Status |
|---|---|---|---|
| S1 | H | `./alo-gateway setup` writes `ALO_GATEWAY_SECRET` but the server only read `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` → fresh-setup production boot failure | FIXED (`src/server/security.ts` documented fallback alias, canonical wins; prod bundle boot verified) |
| S2 | H | `npm ci` broken by lockfile/manifest skew | FIXED (manifest + lockfile resynced; `npm ci` exit 0) |
| S3 | M | Test helper booted production test servers without an encryption key | FIXED (throwaway test-only key in `tests/helpers/server.ts`) |
| S4 | M | 473 pre-existing `tsc` errors on legacy `src/core/gateway/*` surface | OPEN — see `docs/TEST_REPORT.md` |
| S5 | M | Public discovery endpoints (`/v1/models`, `/v1/providers`) unauthenticated by design | ACCEPTED-BY-DESIGN — keep brand shield ON in production |
| S6 | M | Single-instance JSON store; in-memory sessions/rate limits | OPEN — PostgreSQL/Redis migration required for HA |
| S7 | L | `.env.example` duplicate/stale entries | FIXED (deduplicated; canonical names documented) |
| S8 | I | Repositories A/B have no license | BLOCKED pending authorization — see `REUSE_DECISIONS.md` |

Not tested in this engagement: external pen-test, `npm audit` remediation
(9 findings at install: 1 moderate, 8 high), host TLS/DNS.
