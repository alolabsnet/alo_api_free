> **Re-verification note (2026-12-27):** rows F4.1–F4.6 and F6.1 were
> independently re-verified against source under the Master Engineering
> Directive. Corrections are recorded inline above; the governing evidence
> is `SECURITY_BASELINE_REPORT.md` / `SECURITY_REMEDIATION_REPORT.md`.

# Phase 4 — Security & Platform Remediation Matrix

Date: **2026-12-24**
Status values: `VERIFIED FIXED` | `PARTIALLY FIXED` | `NOT IMPLEMENTED` | `BLOCKED`

| ID | Area | Finding / Requirement | Evidence | Status |
|---|---|---|---|---|
| F1.1 | Credential Isolation | `/api/credentials` returns metadata only (no plaintext keys) | `server.ts`, `tests/integration/credentials.test.ts`, `credentialIsolation.test.ts` | **VERIFIED FIXED** |
| F1.2 | Credential Isolation | Custom provider keys removed from `localStorage`; `muah_ai_*` migrated & purged idempotently | `src/lib/storageMigration.ts`, `tests/unit/storageMigration.test.ts` | **VERIFIED FIXED** |
| F1.3 | Credential Isolation | Chat & `/api/chat/custom` resolve keys server-side from vault without browser resend | `server.ts`, `gatewayRouter.ts`, `credentialIsolation.test.ts` (mock) | **VERIFIED FIXED** |
| F1.4 | Logging | Secrets redacted in logs and fatal handlers | `src/core/security/redact.ts`, `tests/unit/redaction.test.ts` | **VERIFIED FIXED** |
| F1.5 | Credential Isolation | `systemUpgradeEndpoints.ts` retains server-side `customApiKey` field (doubles as local base URL) | `evidence/PHASE1_CREDENTIAL_ISOLATION.md` | **PARTIALLY FIXED** |
| F1.6 | Store Integrity | Account IDs, priority routing, quotas, concurrent writes, AES-256-GCM at rest, `0600` perms | `tests/unit/gatewayStore.test.ts` | **VERIFIED FIXED** |
| F2.1 | Async Reliability | Async route rejections funnel to central error middleware | `src/core/utils/asyncRoute.ts`, `asyncRoute.test.ts`, `errorHandling.test.ts` | **VERIFIED FIXED** |
| F2.2 | Process Lifecycle | `unhandledRejection`/`uncaughtException` guards & graceful SIGTERM drain | `src/core/utils/processLifecycle.ts`, `processLifecycle.test.ts`, `asyncResilience.test.ts` | **VERIFIED FIXED** |
| F2.3 | Error Responses | No stack traces leaked to clients in production | `server.ts`, `asyncResilience.test.ts` | **VERIFIED FIXED** |
| F2.4 | Shutdown Hang | Keep-alive idle socket cleanup during graceful drain | `src/core/utils/processLifecycle.ts`, `processLifecycle.test.ts` | **VERIFIED FIXED** |
| F2.5 | Upstream Resilience | Timeouts, malformed bodies, storage/audit write failures handled cleanly | `tests/integration/asyncResilience.test.ts` (mock) | **VERIFIED FIXED** |
| F4.1 | SSRF | No blanket `allowPrivate: true` on control plane; local-AI opt-in only | `src/core/gateway/gatewayRouter.ts`, `tests/integration/security.test.ts` | **VERIFIED FIXED** |
| F4.2 | SSRF | Redirect hops re-validated, capped (508), cross-origin credentials stripped | `src/core/security/safeFetch.ts`, `tests/unit/safeFetch.test.ts` | **VERIFIED FIXED** |
| F4.3 | SSRF | Metadata/link-local/CGNAT/reserved always blocked (incl. `169.254.170.2`) | `src/core/security/ssrf.ts`, `ssrf.test.ts`, `safeFetch.test.ts` | **VERIFIED FIXED** |
| F4.4 | SSRF | Decimal/hex/octal IPv4 and IPv4-mapped IPv6 normalized and rejected | `src/core/security/ssrf.ts`, `ssrf.test.ts` | **PARTIALLY FIXED at the time (2026-12-27 re-verification)** — basic mapped forms were handled, but IPv4-compatible (`::127.0.0.1`), translated (`::ffff:0:0:0:127.0.0.1`) and NAT64 (`64:ff9b::a9fe:a9fe`) forms were approved when private targets were disallowed. Byte-level rewrite + regression suite landed 2026-12-27; see `SECURITY_REMEDIATION_REPORT.md` |
| F4.5 | SSRF / DNS Rebinding | Single DNS resolution pinned; direct IP dial prevents `NODE_USE_ENV_PROXY=1` bypass while preserving `Host` & TLS SNI | `src/core/security/safeFetch.ts`, `tests/unit/safeFetch.test.ts` (15/15) | **PARTIALLY FIXED at the time** — pinning existed only in `safeFetch`; gateway dispatch (`gatewayEngine.ts`, `gatewayRouter.ts`, `systemUpgradeEndpoints.ts`) validated then called raw `fetch()`, re-resolving DNS and auto-following redirects. All gateway paths migrated to the pinned `outboundFetch` transport 2026-12-27 |
| F4.6 | Model Tool SSRF | `Scraper` routes all fetches through `safeFetch` (`allowPrivate: false`) | `src/core/search/Scraper.ts`, `safeFetch.test.ts` | **VERIFIED FIXED** |
| F4.7 | CSP | Strict production CSP (`connect-src 'self'`, no `unsafe-eval`, no script `unsafe-inline`) | `src/core/security/csp.ts`, `csp.test.ts`, `security.test.ts` (header check) | **VERIFIED FIXED** |
| F4.8 | API Docs | SDK served via `GET /api/gateway/sdk`; no OpenAPI spec file active in Phase 4 branch | `evidence/PHASE5_6_REGRESSION_RELEASE.md` | **NOT IMPLEMENTED** (OpenAPI) / **VERIFIED FIXED** (SDK) |
| F4.9 | Backup & Rotation | Backup/restore scripts verified; master-key rotation documented as manual runbook | `scripts/backup-gateway-data.mjs`, `restore-gateway-data.mjs`, `backupRestore.test.ts` | **PARTIALLY FIXED** |
| F4.10 | Code Hygiene | Orphaned duplicate Phase 3 files deleted (fixes 80 TS errors & removes duplicate guards) | `npm run lint` (0 errors) | **NOT CURRENTLY GREEN (2026-12-27)** — `npm run lint` exits 2 solely on three pre-existing missing modules (`src/data/defaultSystemPrompts`, `ubuntuFreeTools`, `gatewayEcosystem`, absent from git and ignored by `.gitignore: data/`). Unrelated to security remediation; tracked in `SECURITY_KNOWN_LIMITATIONS.md` |
| F4.11 | Dependencies | Criticals 2->0, 16/24 highs + 11/12 moderates fixed via upgrades/overrides; `package-lock.json` synced; 9 remaining entries in `cheerio@1.2.0` ESM-only patch chain documented with unexpired exceptions (2027-03-24) | `PHASE4_DEPENDENCY_AUDIT.json`, `security/audit-exceptions.json`, `node scripts/audit-gate.mjs` | **PARTIALLY FIXED** |
| F6.1 | Auth & CORS | `/api` requires admin/session; `/v1` requires ALO key; `download_raw` returns 410; `/api` CORS closed | `tests/integration/security.test.ts` | **PARTIALLY FIXED at the time** — auth claims held, but `/v1` CORS defaulted to `*` (any origin). Production now requires an explicit validated allowlist (`src/core/security/corsPolicy.ts`); wildcard is rejected in production (2026-12-27) |
| F6.2 | Workflows / DAG | Smart Combos CRUD and 9 stable aliases verified; no separate DAG engine in Phase 4 | `evidence/PHASE5_6_REGRESSION_RELEASE.md` | **PARTIALLY FIXED** |
| F6.3 | External Deploy | GitHub push & Ubuntu SSH live deploy cannot be run from this sandbox (`.git/index` unreadable, no SSH credentials) | Sandbox environment constraint | **BLOCKED** (external deploy only) |
