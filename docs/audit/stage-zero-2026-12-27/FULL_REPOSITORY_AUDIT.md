# ALO AI — Full Repository Audit (Stage Zero)

Scope: repository `alolabsnet/alo_api_free`, branch `arena/e97b5042-alo-api-free`.
Audit date: 2026-12-27. Baseline commit: `a47925a` (fixes) on top of `d2f531c` (consolidation).

This document records what was **measured**. Every claim cites a command or file. Anything not run is marked **NOT TESTED**.

## 1. Repository lineage and consolidation

- `alo_api_free` was merged with `alo-ai` (`alo-ai/main` = `5ff7745`) as the single codebase (merge `0799aac`, consolidation `d2f531c`).
- Lineage check found the two repositories are **not** structurally similar: 0 shared git objects, ~5% filename overlap (16 files in both, 150 only in `alo_api_free`, 180 only in `alo-ai`), `server.ts` ~1.4% line similarity, different auth model.
- The owner chose to proceed with the merge anyway. Unique assets of `alo_api_free` were archived under `legacy/alo_api_free/` (166 files) rather than discarded.
- Superseded code removed in `d2f531c`: `src/server/**`, `src/api.ts`, 16 components, `tests/dom/**`, 13 old tests.

## 2. Size and shape (measured)

| Area | Measure |
|---|---|
| `server.ts` | 4,673 lines (monolithic Express app) |
| `src/core/gateway/gatewayRouter.ts` | 1,456 lines |
| `src/core/gateway/gatewayEngine.ts` | 1,119 lines |
| `src/core/gateway/gatewayStore.ts` | 1,658 lines |
| `src/App.tsx` | 2,690 lines |
| `src/components/UnifiedGatewayHub.tsx` | 2,591 lines |
| React components | 26 |
| Unit test files | 31 (`tests/unit`) |
| Integration test files | 9 (`tests/integration`) |
| Provider ids registered | 24 (`providerRegistry.ts`) |

## 3. Verification run at this baseline

| Command | Result |
|---|---|
| `npm run lint` | PASS |
| `npm run lint:strict` | PASS |
| `npm run test:unit` | 250 tests: 246 pass, 0 fail, 4 todo (design-system UI migration, documented) |
| `npm run test:integration` | 87 pass, 0 fail (builds `dist/server.cjs` first) |
| `npm run check:architecture` | PASS, 60 server files, 0 violations |
| `node scripts/audit-gate.mjs` | PASS |
| `npm run check:coverage` | PASS (gateway store 54.3%, engine 43.1%, tool registry 15.5%) |
| `npm audit --omit=dev` | **9 vulnerabilities (8 high, 1 moderate)** — see SECURITY_FINDINGS SEC-011 |

Before the fixes in `a47925a`, the unit suite had 4 failures (failover fixture) and the store had a confirmed data-loss defect. Both are fixed and covered by tests.

Docker: **NOT TESTED** (image build not run in this sandbox).
Real provider calls: **NOT TESTED** (no authorized credentials).

## 4. Environment variable governance

Measured against `.env.example`.

- 42 variables are read by code (`process.env.*` under `src`, `server.ts`, `sdk`, `scripts`, `alo-gateway`).
- 37 are listed in `.env.example`.
- **Read by code but undocumented (6+):** `ALO_API_KEY`, `ALO_AUDIT_JSON`, `ALO_BACKUP_DIR`, `ALO_COVERAGE_CAPTURE_DIR`, `ALO_EXCEPTIONS`, `ALO_SUNO_API_BASE_URL`, `ALO_TEST_BASE_URL`, `FIRECRAWL_API_KEY`. Several are test/tooling variables and should be documented as such. `FIRECRAWL_API_KEY` is a provider credential and must be documented.
- **Documented but dead:** `ALO_GATEWAY_PREVIOUS_SECRET` (describes key rotation; **no rotation code exists**, so this is a misleading config promise — FAIL) and `ALO_SANDBOX_FS_ROOT` (not read by any code).

Remediation: REM-010 in `docs/security/stage-zero-2026-12-27/REMEDIATION_REGISTER.md`.

## 5. Documentation accuracy

- `docs/api/openapi.yaml` describes **45 paths; 38 do not exist in code.** It documents the previous architecture (`/admin/platform/*`, `/api/auth/login`, `/api/account/*`, `/ready`, `/health`). It also omits real `/v1` routes (`/v1/videos/generations`, `/v1/gemini/*`, `/v1/tools/web-search`, `/v1/tools/web-fetch`). Status: FAIL. The spec must not be published as current until regenerated.
- `legacy/alo_api_free/README.md` previously claimed features absent from alo-ai. Corrected in `MERGE-REPORT.md` work.

## 6. CI and release configuration

- `ci.yml` runs on push to `main` and on pull requests.
- `deploy-ubuntu.yml` **auto-deploys to the Ubuntu server on every push to `main`** (plus manual dispatch). Merging any branch into `main` therefore deploys. This is a release-control defect (SEC-014) and was not changed, because deployment changes are outside this directive's authority.
- Action references are version tags (`actions/checkout@v4`), not commit SHAs (SEC-012).
- Deploy secrets (`UBUNTU_HOST`, `UBUNTU_USER`, `UBUNTU_SSH_KEY`) are used by the workflow. None are in the repository.
- Container runs as non-root user `alo` (`Dockerfile` line 26). Image build NOT TESTED.

## 7. Repository hygiene

- Secret-pattern scan of tracked code: no real credential literals. One fake fixture in `scripts/verify-phase2.ts`.
- TODO/placeholder scan of `src`, `server.ts`, `sdk`: no stubs found.
- `.gitignore` excludes `.alo-gateway/` and `/backups/`.
- Runtime data (`tmp/`, store, master key) must stay out of Git; confirmed ignored.
