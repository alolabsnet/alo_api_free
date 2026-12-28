# ALO AI Gateway — Deployment, Backup & Rollback Guide

**Target Domain:** `https://api.alolabs.net`  
**Status:** `BLOCKED` inside preview sandbox (no Ubuntu host SSH, DNS, or TLS access).

## Pre-Deployment Checklist on Ubuntu Host

1. Inspect existing running services (`pm2 list`, `docker ps`, `ss -tulpn`).
2. Confirm reverse proxy (`nginx` / `caddy`) and existing TLS certificates for `alolabs.net`.
3. Provision DNS `A`/`AAAA` record for `api.alolabs.net`.
4. Copy `.env.example` to `.env` (never commit `.env`), setting:
   - `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (32-byte random hex)
   - `ALO_ADMIN_PASSCODE`
   - `GEMINI_API_KEY` / optional `OPENROUTER_API_KEY`
   - `OLLAMA_BASE_URL` / `VLLM_BASE_URL` (only if local engines are installed and resource-checked)
5. Build with `npm run build` and run under process supervision on port `3000` (behind HTTPS reverse proxy with `proxy_buffering off;` for SSE streaming).

## Nginx SSE Snippet

```nginx
server {
    server_name api.alolabs.net;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 180s;
    }
}
```

## Backup & Rollback

- Back up `data/gateway-state.json` (or the canonical ALO Labs SQLite/PostgreSQL DB once merged) before every upgrade.
- Keep previous release artifact directory tagged by Git commit SHA.
- To roll back: restore previous release symlink/build, restore database snapshot if schema changed, reload process manager, and verify `GET /health` and `GET /ready`.
