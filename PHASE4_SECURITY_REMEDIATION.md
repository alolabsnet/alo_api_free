# Phase 4 — Security Remediation Summary

Date: **2026-12-24**
Workspace: `/app/applet` (Git index unreadable in this sandbox — `fatal: unknown index entry format 0x000b0000`; no fabricated commit SHAs).

---

## Executive Summary

All Phase 1–4 security hardening work is active, verified, and green against the full lint, build, unit, integration, and dependency-gate checks. This closure pass resolved three concrete blockers left after the Phase 4 branch sync:

1. **Removed orphaned Phase 3 duplicate files** that broke TypeScript compilation (`80` errors in `tsc --noEmit`) and left duplicate security helpers (`adminAuth`, `pathGuard`, `secretRedactor`, `ssrfGuard`) next to `src/core/security/*`.
2. **Closed a proxy-based DNS-pinning bypass in `src/core/security/safeFetch.ts`** where `NODE_USE_ENV_PROXY=1` routed outbound requests through `HTTP_PROXY` instead of dialing the validated pinned IP directly (breaking anti-rebinding guarantees and causing 2 unit test failures).
3. **Remediated 2026-12-24 production dependency advisories** without `npm audit fix --force`, reducing `npm audit --omit=dev` from `critical=2, high=24, moderate=12 (total=38)` to `critical=0, high=8, moderate=1 (total=9)` — and synced `package-lock.json` so audits reflect installed packages.

No live external provider calls or external Ubuntu SSH deployments were performed from this sandbox.

---

## Detailed Changes in This Closure Pass

### 1. Orphaned Phase 3 Duplicate Cleanup
- **Cause:** Syncing the Phase 4 snapshot left unreferenced Phase 3 files (`src/components/gateway/*` — 13 files; `src/core/gateway/{adminAuth,pathGuard,secretRedactor,ssrfGuard,localAiManager,modelCatalog,openApiSpec,workflowEngine}.ts`; `scripts/verify-phase3.ts`). Zero active imports existed in `server.ts`, `src/`, or `tests/`.
- **Action:** Deleted the orphaned files so the single authoritative Phase 4 console (`src/components/UnifiedGatewayHub.tsx`) and security modules (`src/core/security/*`) are unambiguous.
- **Verification:** `npm run lint` (`tsc --noEmit && tsc --noEmit -p tsconfig.strict.json`) passes with **0 errors**.

### 2. SSRF DNS-Pinning Proxy Bypass (`src/core/security/safeFetch.ts`)
- **Cause:** In environments setting `NODE_USE_ENV_PROXY=1` with `HTTP_PROXY`/`HTTPS_PROXY`, Node.js 22 routes `http.request(target, { lookup })` through the configured HTTP proxy when the hostname is not in `NO_PROXY`. That lets the proxy re-resolve DNS independently, defeating DNS-pinning anti-rebinding protection (and causing `tests/unit/safeFetch.test.ts` DNS-pinning tests to receive `502 Bad Gateway`).
- **Fix:** `requestOnce` now dials the validated `pinned[0]` IP address directly (`hostname: pinnedIp`, `port`, `path`, `agent: false`), explicitly preserves the `Host` header (`target.host` if not supplied), and sets TLS `servername` to the original hostname (when not an IP literal) so SNI and certificate hostname verification stay intact.
- **Verification:** `npx tsx --test tests/unit/safeFetch.test.ts` passes **15/15** (including both DNS-rebinding pinning tests).

### 3. Production Dependency Remediation & Lockfile Sync
- **Method:** Targeted minor/patch upgrades and `package.json` `overrides` only (no `npm audit fix --force`, no semver-major churn on app code).
- **Direct upgrades:** `express` `4.21.2 -> 4.22.3`, `mammoth` `1.12.0 -> 1.13.1`, `multer` `2.2.0 -> 2.5.0`, `papaparse` `5.5.4 -> 5.7.2`, `vite` `6.2.3 -> 6.4.6`.
- **Key overrides:** `proxy-addr@^2.0.8`, `body-parser@^1.20.9`, `browserslist@^4.30.0`, `baseline-browser-mapping@^2.11.46`, `es-toolkit@^1.54.0`, `postcss@^8.5.35` (with nested `nanoid@^3.3.20`), `source-map-js@^1.3.0`, `undici@^7.30.5`, `ws@^8.23.4`, `@xmldom/xmldom@^0.8.15`, `qs@^6.17.2`, `semver@^7.8.6`, `protobufjs@^8.8.1`, `dompurify@^3.5.2`, `readdir-glob@^3.minimatch@^11.0.23` (plus preserved `unzipper@^0.12.5`, `uuid@^11.1.1`, `postcss-selector-parser@^6.1.5`, `exceljs.archiver@^8.0.0`).
- **Lockfile sync:** `npm install --package-lock-only --no-audit --no-fund` aligned `package-lock.json` with installed `node_modules/`.
- **Remaining advisories (honest):** `9` total entries in the single `cheerio@1.2.0` chain (`css-what` moderate + `domutils`, `parse5`, and their transitive parents). `cheerio@1.2.0` is the latest published version on npm, all three upstream fixes (`css-what@8.1.0`, `domutils@4.1.2`, `parse5@8.1.1`) are ESM-only with no CJS export, and npm's suggested fix downgrades `cheerio` to `0.22.0`. All 9 entries are documented in `security/audit-exceptions.json` with owner, exposure, mitigation, and expiry `2027-03-24`.
- **Artifacts regenerated:** `security/npm-audit-prod.json`, `security/npm-audit-full.json`, `security/npm-ls-all.txt`, `PHASE4_DEPENDENCY_AUDIT.json`.

---

## Previously Completed Phase 1–4 Safeguards Preserved

See detailed line-level evidence in:
- `evidence/PHASE1_CREDENTIAL_ISOLATION.md` — metadata-only `/api/credentials`, encrypted vault, server-side key resolution, legacy `muah_ai_*` migration & purge, log redaction.
- `evidence/PHASE2_ASYNC_RELIABILITY.md` — `asyncRoute` / `wrapAsyncRoutes`, `installProcessGuards`, graceful shutdown with idle keep-alive cleanup, sanitized production error envelopes.
- `evidence/PHASE4_SSRF_CSP.md` — per-route `allowPrivate` restriction, always-blocked metadata/link-local/CGNAT/mapped-IPv6/non-standard encodings, redirect revalidation with cross-origin credential stripping, strict production CSP (`src/core/security/csp.ts`).
- `evidence/PHASE5_6_REGRESSION_RELEASE.md` — 13-area regression matrix and platform preservation results.
