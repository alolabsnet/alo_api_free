# Deployment

Supported topology today: **one gateway process on one host** (JSON document store,
atomic fsynced writes). Multi-instance HA (PostgreSQL+Redis) is a documented
migration path, not yet implemented — see `ALO_AI_GATEWAY_IMPLEMENTATION_PLAN.md` §DB.

## Process management

- `./alo-gateway start|stop|restart|status` — pidfile in `.alo-gateway/`, logs in `.alo-gateway/gateway.log`.
- `./alo-gateway update` — refuses on dirty tree; `git pull --ff-only` → `npm ci` → build → restart.
- Graceful shutdown: SIGTERM drains in-flight requests (server handles signals).

## TLS / public exposure (required before internet-facing use)

1. Terminate TLS at your reverse proxy (Caddy/nginx/Cloudflare Tunnel) → forward to `127.0.0.1:3000`.
2. Set `APP_URL=https://ai.alolabs.net` and `ALO_CORS_ORIGINS=https://ai.alolabs.net` in `.env`, restart.
3. `NODE_ENV=production` makes `production-check` treat missing HTTPS `APP_URL` as a blocker.
4. Firewall: expose only the proxy port; keep 3000 bound to localhost (`HOST` handling is in `server.ts`).

## Docker (alternative path)

`Dockerfile` + `docker-compose.yml` exist in the repo root; CI builds the image.
The Docker build was **not** executed in the audit sandbox (no daemon) — treat the
first compose-up as a staging verification step, then run `./alo-gateway production-check`
against it via mapped ports or enter the container for CLI commands.

## Environment variables

See `.env.example` and `docs/operations/ENVIRONMENT_CONTRACT.md`. Production
requires `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (persistent; loss = credential loss)
and `ALO_ADMIN_PASSCODE`.
