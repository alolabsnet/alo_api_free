# Phase 4 — Verification & Test Evidence

Date: **2026-12-24**
Node.js: `v22.24.0`

> **Mock vs Live notice:** Every upstream network test runs against local mock HTTP servers or refused connections. No live external AI provider API calls were executed or claimed.

---

## Command Results Summary

| Command | Result | Details |
|---|---|---|
| `npm run lint` | **PASS** | `tsc --noEmit && tsc --noEmit -p tsconfig.strict.json` — exit 0, 0 errors (down from 80 errors in orphaned Phase 3 files) |
| `node scripts/audit-gate.mjs` | **PASS** | `critical=0 high=8 (all unexpired exceptions until 2027-03-24) moderate=1 low=0` |
| `npx tsx --test tests/unit/safeFetch.test.ts` | **PASS** | `15/15` tests across `4` suites (incl. DNS pinning under `NODE_USE_ENV_PROXY=1`) |
| `npx tsx --test tests/unit/auditGate.test.ts` | **PASS** | `6/6` tests across `1` suite (incl. real saved audit report + exceptions file) |
| `npm run test:unit` | **PASS** | `132/132` tests across `32` suites, 0 failed, 0 skipped (`33.3s`) |
| `npm run test:integration` | **PASS** | Includes `npm run build` (`vite build` + `esbuild server.ts -> dist/server.cjs`) + `76/76` tests across `22` suites, 0 failed, 0 skipped (`26.0s`) |
| `node -e 'const c=require("cheerio"); ...'` | **PASS** | `cheerio CJS: ok` |

**Total automated tests passing:** **208 / 208** (132 unit + 76 integration).

---

## Key Verified Suites

- **Credential isolation (mock):** `tests/integration/credentials.test.ts`, `tests/integration/credentialIsolation.test.ts`, `tests/unit/storageMigration.test.ts`, `tests/unit/clientCredentials.test.ts`, `tests/unit/keyMigration.test.ts` — metadata-only `/api/credentials`, keyless chat via server vault, rotation/revocation, idempotent `muah_ai_*` migration and purge.
- **SSRF & DNS pinning (mock):** `tests/unit/ssrf.test.ts`, `tests/unit/safeFetch.test.ts`, `tests/integration/security.test.ts` — loopback/private default-deny, always-blocked `169.254.170.2`/`169.254.169.254`/`100.100.100.200`/`[fd00:ec2::254]`/`[fe80::1]`, decimal/hex/octal IPv4 and IPv4-mapped IPv6 rejection, direct pinned-IP dialing bypassing `NODE_USE_ENV_PROXY=1`, redirect hop revalidation + 508 loop stop + cross-origin credential stripping.
- **CSP (header assertion, no browser E2E):** `tests/unit/csp.test.ts`, `tests/integration/security.test.ts` — strict production policy with no `unsafe-eval`, no script `unsafe-inline`, and `connect-src 'self'`.
- **Async reliability & shutdown (mock):** `tests/unit/asyncRoute.test.ts`, `tests/unit/processLifecycle.test.ts`, `tests/integration/errorHandling.test.ts`, `tests/integration/asyncResilience.test.ts` — wrapped async handlers, redacted fatal logs, graceful SIGTERM drain, no stack traces leaked in responses.
- **Auth, CORS, sandbox, uploads, backup & gateway (mock / local filesystem):** `tests/integration/security.test.ts` (`17/17` unauthenticated `/api` rejections, authorized admin & ALO-key tests, `410` on removed `download_raw`, `.env` isolation, sandbox blocks `child_process`, upload allowlist, `HttpOnly`/`SameSite=Strict` session cookies, `/v1` CORS vs locked `/api`), `tests/unit/backupRestore.test.ts`, `tests/unit/gatewayStore.test.ts`, `tests/unit/documents.test.ts`, `tests/unit/zipTools.test.ts`.
- **Dependency audit gate:** `tests/unit/auditGate.test.ts` (`6/6`) + live `security/npm-audit-prod.json` & `security/npm-audit-full.json` regenerated on `2026-12-24`.

---

## Known Testing Limits

1. **No live upstream provider calls** (sandbox has no external provider keys or egress).
2. **No browser E2E session** (CSP verified on HTTP response headers; Monaco loader fallback verified statically in prior Phase 4 evidence).
3. **Git metadata limitation:** `.git/index` in this container reports `fatal: unknown index entry format 0x000b0000`, so git commits/pushes cannot be executed from this sandbox.
