# ALO AI Gateway — Operations Runbook

## Environment Configuration (Production Host)

Set these environment variables securely on the host (never commit secrets):

- `PORT=3000`
- `NODE_ENV=production`
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (32+ random bytes — required for persistent AES-256-GCM decrypt across restarts)
- `ALO_ADMIN_PASSCODE` (optional bootstrap admin passcode; otherwise claimed once via `/api/auth/claim-admin`)
- `GEMINI_API_KEY` (optional server-side Google Gemini key)
- `OPENROUTER_API_KEY` (optional free/hosted OpenRouter key)
- `OLLAMA_BASE_URL` / `VLLM_BASE_URL` / `LMSTUDIO_BASE_URL` (optional local/LAN endpoints)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (optional official GitHub OAuth & Device Flow)
- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` (optional official Google OAuth)

## Build & Start

```bash
npm ci
npm run build
npm start
```

## Reverse Proxy (Caddy — Automatic TLS + Unbuffered SSE)

```caddyfile
api.alolabs.net {
  reverse_proxy 127.0.0.1:3000 {
    flush_interval -1
  }
}
```

## Backup, Verify & Rollback

1. **Create snapshot**: `POST /admin/backup/snapshot` (Admin Bearer token) → writes mode `0600` JSON under `data/backups/snapshot-*.json` with SHA-256 checksum and zero raw secrets.
2. **Export snapshot**: `GET /admin/backup/export` → downloadable redacted snapshot.
3. **Verify snapshot**: `POST /admin/backup/verify` with snapshot JSON body → validates schema and SHA-256 integrity without mutating state.
4. **Restore safely**: `POST /admin/backup/restore` → automatically writes `data/backups/pre-restore-*.json` rollback point first, then restores `routingPolicy`, `rotationSettings`, and `ecosystemResources` while preserving encrypted secrets and admin auth.
5. **List snapshots**: `GET /admin/backup/list`.

## Incident Triage

- **HTTP 429 (`RATE_LIMITED`)**: Automatic temporary cooldown on the affected credential (`defaultCooldownSeconds`). Gateway rotates to the next authorized healthy credential before responding.
- **HTTP 401/403 (`AUTH_REVOKED`)**: Stops blind retries permanently until the administrator reauthorizes the account in **Auth Center**.
- **HTTP 503 (`no_eligible_target`)**: Verify at least one enabled provider has a configured key/local host, check circuit breakers under **Providers**, and verify `allowPaidFallback` policy if requesting paid-only models.
- **Interrupted SSE stream**: Mid-stream errors emit a clean SSE error frame instead of switching models mid-response.
