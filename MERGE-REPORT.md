# Consolidation report: one ALO AI repository

This repository is the result of consolidating three GitHub repositories into one.

| Source | Role in the result |
|---|---|
| `aminulislamcontent-bit/alo-ai` (tip `5ff7745`) | **Codebase base.** Full application: `src/core/**`, `server.ts`, tests (unit + integration), `sdk/`, `security/`, `deploy/`, `scripts/`, CI. |
| `aminulislamcontent-bit/TRY-API-WITH-all-` | Not merged separately. Shares git history with `alo-ai`; its files are earlier revisions of the same lineage that `alo-ai` already supersedes. |
| `alolabsnet/alo_api_free` (base `c3d34c0`) | **Delivery repository** (write access). Unique assets ported in: design system, `alo-gateway` operator CLI, gateway docs, Docker, provider catalog, brand assets. Its superseded implementation is archived under `legacy/alo_api_free/`. |

## Similarity check (why this was not a clean merge)

The sources were **not** similar. Measured before merging:

- `alo-ai` and `TRY-API-WITH-all-`: same lineage (108 shared git objects).
- `alo_api_free`: unrelated history (0 shared git objects), about 5% filename overlap, 0 byte-identical files, `server.ts` about 1.4% line similarity.

The merge was carried out at the user's explicit direction, with `alo-ai` as the base.

## What was done

1. Merged `alo-ai` history into the `alo_api_free` branch with `--allow-unrelated-histories`. Conflicting files resolved to the `alo-ai` version (`server.ts`, `package.json`, `src/App.tsx`, `src/types.ts`, `src/index.css`, `src/main.tsx`, `vite.config.ts`, `tsconfig.json`, `index.html`, `.env.example`, `.gitignore`, `README.md`, `docs/DEPLOYMENT.md`, `docs/SECURITY.md`, `metadata.json`, `package-lock.json`).
2. Archived the superseded alo_api_free implementation to `legacy/alo_api_free/` (166 files, read-only, outside the build).
3. Removed the superseded alo_api_free implementation from the active tree (`src/server/*`, `src/api.ts`, 17 replaced `src/components/*` views, `tests/dom/`, and 13 test files that targeted the old server).
4. Moved `tests/designSystem.test.ts` to `tests/unit/` so it runs in the alo-ai unit suite.
5. Rewrote `alo-gateway` for the alo-ai runtime contract (see below).
6. Updated `Dockerfile`, `docker-compose.yml`, and `.github/workflows/ci.yml` to `dist/server.cjs` and `/healthz`. The Docker data directory is set to `/app/data`.
7. Ignored `.alo-gateway/` and `backups/` (backups contain the encrypted credential store).

## `alo-gateway` CLI: adapted, not copied

The original CLI targeted the alo_api_free runtime and would not have worked against alo-ai. Changes:

| Concern | Original (alo_api_free) | Now (alo-ai) |
|---|---|---|
| Build artifact | `dist/server.js` | `dist/server.cjs` |
| Admin auth | `POST /api/auth/login` with `ALO_ADMIN_PASSCODE` | `Authorization: Bearer $ALO_ADMIN_TOKEN` |
| Health | `GET /health` | `GET /healthz` |
| Credential key | `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` | `ALO_GATEWAY_SECRET` |
| Provider ops | `/admin/providers/*` | `POST /api/gateway/accounts/verify-all` |
| Security probes | `/admin/*` | `/api/credentials`, `/api/gateway/state`, `/api/chat`, `/api/tool/run`, `/v1/models` |

Verified against a live server (production mode, throwaway data dir): `start`, `status`, `security audit` (all 401 without auth, security headers present), `providers verify`, `production-check` (correctly blocks on non-HTTPS `APP_URL`), `backup`, `stop`.

## Verification (on the merged tree)

| Gate | Result |
|---|---|
| `npm run lint` (standard + strict TypeScript) | pass |
| `npm run test:unit` | 224 pass, 0 fail, 4 todo (see below) |
| `npm run build` | pass (`dist/server.cjs`, `dist/index.html`) |
| `npm run test:integration` | 79 pass, 0 fail |
| `npm run check:architecture` | pass (57 files, 0 violations) |
| `node scripts/audit-gate.mjs` | PASS |
| `npm run check:coverage` | pass |
| `alo-gateway` against live server | see above |

## Known gaps and decisions

1. **Design system is not applied to the app UI (4 explicit `todo`s).** `tests/unit/designSystem.test.ts` contains four checks for the alo_api_free UI: font families, off-palette hue utilities in `src/`, `App.tsx` importing `AppShell`, and `index.css` importing the design-system stylesheet. The alo-ai frontend uses its own visual system (DM Sans and Plus Jakarta Sans, about 25 components with off-palette hues), so these fail for the app. They are marked `todo` so the suite is green and the gap stays visible. The design-system package's own checks (tokens, contrast, component accessibility) pass. Migrating the UI onto the design system is a separate, larger task.
2. **`ci.yml` duplicates `pr-check.yml`.** Both now run on push or PR. `ci.yml` came from alo_api_free; `pr-check.yml` and `deploy-ubuntu.yml` came from alo-ai. Consider keeping one.
3. **Stale operator docs.** The `ALO_AI_GATEWAY_*.md` files and `docs/` (from alo_api_free) describe the old `/admin/*` API and `ALO_ADMIN_PASSCODE`. They are kept for reference and do not match the alo-ai runtime. Treat `README.md` and `docs/DEPLOYMENT.md` (alo-ai versions) as authoritative.
4. **Features unique to alo_api_free were not verified individually.** Both codebases contain alerts, ElevenLabs, 9Router, credential pool, ecosystem, media, and Tavily modules, so the old `legacy/` README list of unique features was incorrect and has been corrected. The archive is kept as a reference copy, not as a source of features.
5. **Single-instance store.** The alo-ai store is a JSON file in `ALO_GATEWAY_DATA_DIR`. It suits one host; multi-instance HA needs a shared database.
6. **Delivery target.** The merged result is pushed to `alolabsnet/alo_api_free`. The source repository `aminulislamcontent-bit/alo-ai` is read-only for the operating account, so it was not updated.

## Secrets

No secrets were committed. `.env` is git-ignored, and `alo-gateway setup` writes generated secrets only to `.env`. The verification run passed secrets through the process environment and removed its throwaway data directory.
