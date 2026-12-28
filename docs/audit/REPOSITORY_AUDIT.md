# Repository Audit — ALO Universal AI Platform (Phase 0)

**Date:** 2026-12-28 · **Auditor:** Agent Mode (Arena) · **Target:** `alolabsnet/alo_api_free` @ `477e383` (branch `arena/01a866d3-alo-api-free`)

Method: direct source inspection of this repository, GitHub API metadata/tree
listing for the two external ALO repositories, license API checks for
reference projects, a pattern scan, and execution of the real test/build
commands. No external repository code was copied in this engagement.

## Repository A — ALO Brahma / Zara (`aloeducation-org-crm/don-t-know`)

- Verified via GitHub API: exists, default branch `main`, last pushed 2026-12-28.
- Top-level tree (API): `server.ts`, `server/`, `src/`, `docs/`, `tests/`,
  `package.json`, `.env.example`, `vite.config.ts`, `ubuntu/`, `companions/`.
- **License: none detected** (`license: null`, license endpoint 404).
- Status: **BLOCKED for code reuse** — no license means no permission to copy
  or redistribute, regardless of internal ALO ownership claims, until the
  rights holder publishes a license or written authorization is recorded.
- Concepts named in the master prompt (Brahma Core, Zara capabilities,
  HMAC capability tokens, memory tiers, tool allowlists) were **not**
  deep-audited line-by-line in this pass because reuse is blocked anyway;
  re-audit after licensing is resolved. See `REUSE_DECISIONS.md`.

## Repository B — ALO SMS Gateway (`tech360uk-a/ALO-SMS-Gateway`)

- Verified via GitHub API: exists, default branch `main`, last pushed 2026-12-28.
- Top-level tree (API): `platform/`, `app/`, `alo-gateway-platform/`
  (deprecated per prompt — do not revive), `deploy/`, `docs/`,
  `QUICKSTART_INTEGRATION.md`, Gradle/Android files, `.gitleaks.toml`.
- **License: none detected** (`license: null`).
- Status: **BLOCKED for code reuse** (same reason). Architecturally it stays
  a separate service; this platform must only reach it through a controlled
  tool/API adapter (`docs/MCP_A2A.md`, §SMS). The canonical backend is
  `platform/` in that repo; nothing here merges its SIM/SMS/OTP internals
  into the model router.
- Existing in-repo touchpoint: `POST /v1/sms` / `POST /v1/email` in
  `server.ts` validate input, compute GSM-7/UCS-2 segmentation, and return
  an honest `503 provider_not_configured` until a credential is connected.
  Verified by source inspection; live SMS delivery **NOT TESTED** (no
  credential exists in this environment).

## This repository (`alo_api_free`) — baseline at `477e383`

| Area | Evidence | Status |
|---|---|---|
| Build | `npm run build` exit 0 (`dist/server.cjs`, Vite SPA) | PASS |
| Typecheck | `npm run lint` → **473 errors** (mostly `src/core/gateway/*`, `src/components/*`, tests) | FAIL (pre-existing) |
| Unit tests | `npm run test:unit` → 374 tests: **321 pass, 22 fail, 27 cancelled, 4 todo** | PARTIAL |
| Integration tests | `tsx --test tests/integration/*.test.ts` → 123 tests: **37 pass, 78 fail, 8 cancelled** after fixing the test-server boot key; before that fix no server could boot at all in production mode | FAIL (pre-existing drift) |
| Root test files | `tests/gateway.test.ts` (36 tests, 35 pass) is **not** run by `npm test` (globs only `tests/unit` + `tests/integration`) | PARTIAL (harness gap) |
| `npm ci` | **Broken at baseline**: `package.json` referenced `cookie-parser`, `@types/cookie-parser`, `zod` missing from the lockfile, and `jsdom`/`@types/jsdom` (used by `tests/helpers/dom.ts`) missing from `package.json`. Fixed in this engagement; `npm ci` now exits 0 | PASS after fix |
| Docker | `Dockerfile` + `docker-compose.yml` present (multi-stage, non-root). Docker daemon unavailable in the audit sandbox → image build **NOT TESTED** | NOT TESTED |
| CI | `.github/workflows/ci.yml` + `pr-check.yml` present; not observed green on GitHub from this sandbox | NOT TESTED |

### Integration-test drift (root cause, verified)

Most failing integration suites target an older `/api/gateway/*` surface
(rotation status, gateway keys/state, workspace tools) that no longer exists
in `server.ts` — e.g. `GET /api/gateway/rotation/status` returns **404**
(verified live). These tests document a removed API, not current behaviour.
They need either restoration of that surface or rewriting against
`/admin/*` + `/v1/*`. Tracked in `docs/TEST_REPORT.md`; not silently deleted.

## Pattern scan

- TODO/FIXME/mock-stub counts and secret scans: see
  `docs/audit/FULL_REPOSITORY_AUDIT.md` (2026-12-27) for the prior full scan;
  this engagement additionally verified no hardcoded provider secrets were
  introduced by the new code (the only new secret-like string is an obvious
  throwaway test encryption key in `tests/helpers/server.ts`).

## Baseline defects found and fixed in this engagement

1. **Lockfile/manifest skew broke `npm ci`** (CI + Docker would fail). Fixed
   by adding `jsdom`/`@types/jsdom` to `devDependencies` and regenerating
   the lockfile entries for `cookie-parser`/`zod` (see git diff).
2. **Test servers could not boot**: `tests/helpers/server.ts` never set
   `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, so production-mode boot threw.
   Fixed with a clearly-labelled throwaway test key.
3. **`POST /v1/responses` had converters but no route.** Wired into the
   unified pipeline (see `docs/API_REFERENCE.md`).
4. **Encryption-key env-name split**: `./alo-gateway setup` writes
   `ALO_GATEWAY_SECRET`; the server only read
   `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, so a fresh setup would refuse to
   boot in production. Server now accepts the CLI name as a documented
   fallback alias (canonical name wins). Verified by booting the production
   bundle with only the alias set.
