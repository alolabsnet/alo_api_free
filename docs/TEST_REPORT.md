# Test Report

**Date:** 2026-12-28 · Environment: Node v22.22.3, npm 10.9.8, this sandbox
(no provider credentials, no Docker daemon, no production host access).
Statuses use PASS / PARTIAL / FAIL / BLOCKED / NOT TESTED / NOT APPLICABLE.

## Commands executed in this engagement

| Command | Result | Status |
|---|---|---|
| `npm ci --ignore-scripts` (baseline) | FAIL — lockfile/manifest skew (missing `cookie-parser`, `@types/cookie-parser`, `zod`; `jsdom` undeclared) | FAIL → fixed |
| `npm ci --ignore-scripts` (after fix) | exit 0, 572 packages | PASS |
| `npm run lint` (`tsc` ×2 configs) | **473 errors** (pre-existing; heaviest in `src/core/gateway/gatewayStore.ts`, `healthAgent.ts`, legacy components/tests). Touched files this engagement (`server.ts`, `src/server/{types,protocols,router,store,mediaRoutes,security}.ts`) are clean under the same check | FAIL (pre-existing) |
| `npm run build` | exit 0 — Vite SPA + `dist/server.cjs` (~715 kB) | PASS |
| `npm run test:unit` | 374 tests: **321 pass, 22 fail, 27 cancelled, 4 todo** — byte-identical counts to the pre-change baseline (no regression, no improvement claimed) | PARTIAL |
| `npx tsx --test tests/integration/unifiedApi.test.ts` (new) | **15 pass, 0 fail** — `/v1/models/:id`, `/v1/key` (incl. no-hash/no-secret assertions), `/v1/responses` wiring, `alo-embedding`, honest 501 matrix, `/v1/videos` 503-without-model | PASS |
| `npx tsx --test tests/integration/*.test.ts` (whole suite) | 123 tests: **37 pass, 78 fail, 8 cancelled**. Before the test-helper boot fix, servers could not start at all (missing encryption key). Dominant failure: stale tests targeting removed `/api/gateway/*` routes (verified live 404) | FAIL (pre-existing drift) |
| `npx tsx --test tests/gateway.test.ts` (not in `npm test` glob) | 36 tests: 35 pass, 1 fail (Gemini/domain-standardization test; untouched by this engagement's changes) | PARTIAL |
| Production-bundle boot with only `ALO_GATEWAY_SECRET` set | Boots and stays up (graceful SIGTERM) — alias fix verified | PASS |
| Dev-server preview (`npm run dev`) | `/healthz` OK; `/v1/models/alo-embedding` OK; unauthenticated `/v1/responses` → 401; SPA served | PASS |
| `./alo-api` (no args / bogus / bad subcommand) | Usage printed; exit 0 / 1 / 1 respectively | PASS |
| Docker image build | No Docker daemon in sandbox | NOT TESTED |
| Live provider inference/streaming | No provider credentials available | BLOCKED |
| Backup **restore drill** on clean state | Code + unit tests exist; drill not executed this engagement | NOT TESTED |
| TLS / DNS for `api.alolabs.net` | No host access | BLOCKED |

## Coverage map vs master prompt §20

- **API tests:** key validity/revocation/expiry and streaming/tool-call
  paths exist in unit suites (partially failing at baseline — see counts).
  New-endpoint integration coverage added this engagement (15 tests).
- **Routing tests:** free-first, paid-gate, capability guard, rotation and
  quota units exist; live failover NOT TESTED.
- **Agent tests:** sandbox containment + AgentOS units exist; end-to-end
  strategy tests (ReAct/LLMCompiler/…) NOT TESTED (not implemented server-side).
- **Security tests:** SSRF/CORS/session suites exist but several target the
  removed `/api/gateway/*` surface → FAIL until rewritten.

## Bottom line

Unit results unchanged from baseline; build/install fixed; new surface
proven. The suite as a whole does **not** support a production-readiness
claim (see `docs/PRODUCTION_STATUS.md` gates).
