# Stage 8 — Production Release Readiness (BLOCKED pending owner approval)

Deployment to production was **not** performed and remains blocked on
explicit owner approval per Master Directive v2.0 §0/§21. This document is
the readiness checklist and the exact approval requests.

## Ready (evidence in repo)

- [x] Clean-install reproducible: `npm ci` (lockfile committed, 0 vulnerabilities).
- [x] `npm run check` green: strict `tsc`, 71/71 tests, production build.
- [x] Production fail-fast: boot aborts without `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`.
- [x] Security smoke on the built bundle: headers/HSTS, 401 gating, admin
      login flow, platform overview, SPA deep links, graceful SIGTERM.
- [x] Dockerfile (multi-stage, non-root, `/health` HEALTHCHECK) + compose
      with named volume for `/app/data`.
- [x] CI workflow: `npm ci` → lint → test → build on push/PR.
- [x] Runbook material: README (env table, bootstrap, Docker + bare-metal).

## Blocked — approval/action required from the owner

| # | Item | Why blocked | What approval/action unblocks it |
|---|---|---|---|
| 1 | Production deployment | Directive §0: deploy requires explicit owner approval | Owner go-ahead with target host + window |
| 2 | DNS / reverse proxy for `api.alolabs.net` | External infra change | Owner applies proxy config (sample in README) |
| 3 | Production secrets (`PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, `ALO_ADMIN_PASSCODE`, provider keys) | Must never be requested in chat or committed | Owner provisions via host env/secret manager |
| 4 | Docker image build verification | No Docker daemon in sandbox (`docker: command not found`) | CI run on GitHub, or owner-run `docker build` — Dockerfile is standard multi-stage node:22-alpine |
| 5 | Pocket TTS worker | torch CPU index outside sandbox egress; needs worker host | Owner/ops installs on a CPU worker, sets endpoint, probes |
| 6 | V2 CLI in workspaces | Needs Go + ffmpeg worker | Install on worker; then extend allowlist with v2 verbs |
| 7 | PhotoCraft / FluidVoice / Freefall live verification | Desktop GUIs (macOS/Win/Linux) | Install on admin desktops, pair to staging gateway, record evidence |
| 8 | AFFiNE embedding decision | Non-SPDX license (`NOASSERTION`) | Owner license review; default remains API-boundary only |
| 9 | SignuDoc hosting | Vercel/Neon/Resend = external accounts | Owner-approved staging deploy, then endpoint + probe |

## Suggested rollout when approved

1. Provision host + env/secrets (items 2–3); start from a **fresh** data
   dir, claim admin via login flow, create first API key.
2. Point `api.alolabs.net` DNS/proxy at the service; verify
   `https://api.alolabs.net/health` and `/v1/models`.
3. Import production provider credentials via admin UI (never via chat);
   run provider health checks; confirm `alo-auto` routes free-first.
4. Configure integration endpoints one by one; probe; only then enable.
5. Keep the previous release's data dir backup (`gateway-state.json.bak`
   is automatic) for rollback; rollback = restore previous image + data dir.

## Rollback

Single-file state with automatic `.bak` makes rollback a redeploy of the
previous image against the previous data directory. No destructive
migrations exist (all schema changes this engagement were additive
collections with load-time backfills).
