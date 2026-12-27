# ALO AI — Security Findings

Severity: P0 (data loss, auth bypass, money/quota loss, remote compromise), P1 (significant exposure), P2 (hardening), P3 (hygiene).
Status values: FIXED (code change and test), OPEN, FAIL, PARTIAL, NOT TESTED.

| ID | Sev | Finding | Evidence | Status |
|---|---|---|---|---|
| SF-001 | P0 | Corrupt store silently reset to default state; next admin write deleted all provider accounts and encrypted credentials. | Reproduced at `/tmp/corrupt-test/repro.mts`: accounts 0, no quarantine, no backup. `loadGatewayStore` returned defaults on parse error. | **FIXED** (`a47925a`). Tests: `persistenceRecovery.test.ts`. |
| SF-002 | P0 | Concurrent requests could overspend a key's quota and USD budget; usage was recorded only after upstream returned. | `verifyAloApiKey` checked completed usage only. | **FIXED** (`a47925a`) with synchronous in-flight reservations, released on every exit path. Tests: `capacityReservation.test.ts`, failover release assertion. **Scope: single process only.** |
| SF-003 | P1 | Paid non-combo models were tagged `tier: "free"`, so their usage could be recorded as $0. | `gatewayEngine.ts` tiering. | **FIXED** (`a47925a`) via `isFreeTierModel`. Tests: `tierClassification.test.ts`. Price-table accuracy NOT TESTED. |
| SF-004 | P1 | No brute-force protection on admin login beyond the global per-IP limit. | `POST /api/session` had no per-client lockout. | **FIXED** (`a47925a`): 10 failures / 15 min → 15 min lock, `Retry-After`. Keyed on socket address unless `TRUST_PROXY`. Tests: `loginThrottle.test.ts`, `hardening.test.ts`. In-process only. |
| SF-005 | P2 | No HSTS. | `server.ts` headers. | **FIXED** (`a47925a`) in production. Production TLS termination NOT TESTED. |
| SF-006 | P2 | No request correlation; error bodies could not be tied to logs. | — | **FIXED** (`a47925a`): `X-Request-Id` (unsafe inbound ids replaced), `request_id` in gateway errors and ledger. |
| SF-007 | P1 | `ALO_GATEWAY_PREVIOUS_SECRET` documented as key rotation, but no rotation exists. | `.env.example` vs code: 0 references. | OPEN (REM-010). Documentation FAIL. |
| SF-008 | P1 | Dependency vulnerabilities in production tree: 9 (8 high: cheerio, cheerio-select, css-select, domutils, htmlparser2, parse5 family; 1 moderate: css-what). | `npm audit --omit=dev` | OPEN (REM-004). Upgrade is a semver-impacting change; needs a dedicated PR with tests. |
| SF-009 | P1 | Deploy workflow auto-deploys to a production host on every push to `main`. Merge equals deploy, with no approval gate. | `.github/workflows/deploy-ubuntu.yml` triggers. | OPEN (REM-005). Not changed: outside directive authority. |
| SF-010 | P2 | GitHub Actions pinned to mutable tags (`@v4`), not commit SHAs. | `ci.yml`, `deploy-ubuntu.yml`, `pr-check.yml` | OPEN (REM-006). |
| SF-011 | P2 | No CSRF token. Only SameSite=Strict protects state-changing `/api` calls. | `server.ts` session cookie. | PARTIAL. Acceptable with SameSite=Strict on modern browsers; token defence recommended (REM-008). |
| SF-012 | P2 | Rate limiting: in-memory, `/api/*` only. `/v1` has per-key RPM in memory only, with no per-IP or pre-auth limit. | `server.ts` limiter; `gatewayRouter.ts` `keyRpmBuckets`. | OPEN (REM-003). |
| SF-013 | P2 | No in-flight concurrency cap. A slow upstream can hold unbounded connections. | No semaphore or in-flight counter found. | OPEN (REM-002). |
| SF-014 | P2 | No client-disconnect or cancellation propagation to upstream calls. | No `AbortController` in gateway path; upstream `stream: false`. | OPEN (REM-001). |
| SF-015 | P2 | Sandbox isolation is process-level (`execFile`, 10 s SIGKILL, V8 heap cap, `unshare` probe). No container or seccomp isolation. | `src/core/security/sandboxRunner.ts` | PARTIAL. Not sufficient for untrusted multi-tenant code. |
| SF-016 | P1 | Multi-process safety: JSON store serializes writes in process only. Two instances can lose updates. | `mutateGatewayStore` `writeChain`. | OPEN (REM-009). Horizontal scale is NOT claimed. |
| SF-017 | P3 | Dead config `ALO_SANDBOX_FS_ROOT`; 6+ undocumented env vars including provider key `FIRECRAWL_API_KEY`. | Env audit. | OPEN (REM-010). |
| SF-018 | P3 | Storage-failure responses are redacted (no path or stack leakage). | `tests/integration/asyncResilience.test.ts` | IMPLEMENTED (tested). |
| SF-019 | — | Secret scan of tracked code: no real credential literals. | `git grep` pattern scan. | PASS (one fake fixture in `scripts/verify-phase2.ts`). |
| SF-020 | — | Container runs as non-root user `alo`. | `Dockerfile` | IMPLEMENTED. Image build NOT TESTED. |

## Notes on tests that were changed

`tests/unit/failover.test.ts` used unregistered key ids (`key-test`, `key-fail`, `key-401`). The engine now refuses unknown keys (correct, fail closed). The fixture now creates real keys. **No assertion was changed.** This is recorded because a fixture change can look like weakening a test.
