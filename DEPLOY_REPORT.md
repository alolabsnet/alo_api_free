# ALO Labs AI Gateway — Upgrade & Deployment Report

**Date:** 2026-12-29  
**Target Domain:** `https://api.alolabs.net` (strictly internal ALO Labs use)  
**Parent Brand:** ALO Labs (`#101D50` navy · `#1454B8` blue · `#F4510B` orange)

---

## 1. Phase 0 Audit Findings (Verified Before Edits)

- **Workspace runtime:** `/app/applet` contains the existing ALO Labs Express + React gateway (`server.ts`, `src/`, `Dockerfile`, `docker-compose.yml`, `deploy/`, `data/`). This build sandbox does **not** include `docker`, `caddy`, `redis-cli`, or a `.git` checkout, so Docker daemon commands must be executed on your Ubuntu VPS host.
- **Pre-existing backup created before edits:**
  - Archive: `backups/pre-upgrade-20261229T095909Z.tar.gz` (`81 KB`, mode `0600`)
  - SHA-256: `7a296a9b4c6dcb8f52a8bba680cf5068bf1e1310d9dcce96b0823a688e45cd1a`
  - Contains: `docker-compose.yml`, `Dockerfile`, `.env.example`, `deploy/`, and `data/` (`gateway-state.json`, `gateway-state.json.bak`, `quota-ledger.json`).
- **Live host observation (`https://api.alolabs.net`):**
  - `GET /healthz` → `HTTP/2 200` (Cloudflare proxied)
  - `GET /v1/models` → **`HTTP/2 200` unauthenticated** (matches current `server.ts:528`, which serves the public catalog). **Action item:** once you cut over to the OmniRoute stack with `REQUIRE_API_KEY=true` (or gate `/v1/models` in the Express gateway), unauthenticated calls will return `401`/`403`.
- **Gaps identified in the previous compose file (`docker-compose.yml`):**
  - Redis sidecar was commented out and pinned to `redis:7-alpine` (no `redis-cli ping` healthcheck).
  - No OmniRoute `3.8.56` service, no `REQUIRE_API_KEY=true` or fail-loud `INITIAL_PASSWORD` enforcement, no Uteke (`codecoradev/uteke:latest`) memory service, no `alolabs-mcp` / `alolabs-a2a` service, and no `Caddyfile`.

---

## 2. Preserved vs. Upgraded / Added

### Preserved (Untouched)
- Existing Express + React gateway console (`server.ts`, `src/`, `data/`, `docker-compose.yml`, `Dockerfile`, `.env.example`, `deploy/nginx-alo-ai.conf`, `deploy/ubuntu-setup.sh`, `deploy/update.sh`).
- All existing backups in `data/` and `backups/`.

### Added (Ready for VPS Deployment)
- **Isolated OmniRoute + Redis + Uteke + MCP/A2A Stack** (`deploy/omniroute-stack/`):
  - `docker-compose.yml` — `redis:8.8.5` (`redis-cli ping` healthcheck, persistent volume), `alolabs-gateway` (`cheaperinference/omniroute:3.8.56`, `OMNIROUTE_USE_TURBOPACK=0`, `REQUIRE_API_KEY=true`, fail-loud `INITIAL_PASSWORD`), `alolabs-memory` (`codecoradev/uteke:latest`, `--host 0.0.0.0`, `./data/uteke:/data`), and `alolabs-a2a` (multi-stage non-root Node 22 build). **Every internal port is bound strictly to `127.0.0.1` (`6379`, `20128`, `8767`, `8788`).**
  - `.env.example` — complete env template with zero hardcoded secrets.
  - `branding/alolabs.json` — isolated ALO Labs theme/title/combo (`alolabs-free`) and MIT attribution so upstream OmniRoute pulls stay clean.
- **Caddy Reverse Proxy** (`Caddyfile` and `deploy/omniroute-stack/Caddyfile`):
  - Auto HTTPS for `api.alolabs.net`, `flush_interval -1` for unbuffered SSE, 25 MB request body cap, security headers, and strict isolation of Redis (`6379`), Uteke (`8767`), and MCP/A2A (`8788`).
- **3-Layer Free-Token Loop Setup** (`scripts/setup-free-loop.ts`):
  - Probes Layer 1 (OpenRouter `:free`, Gemini OpenAI-compat, Groq, Cloudflare Workers AI), Layer 2 (NVIDIA NIM, Cohere Trial, optional Cerebras/Mistral), and Layer 3 (OVHcloud keyless safety net), cleanly skipping missing keys without printing secrets.
  - Generates `deploy/omniroute-stack/generated/alolabs-free-combo.json` with circuit-breaker config.
- **Uteke Room Bootstrap** (`scripts/init-uteke-rooms.ts`):
  - Initializes `room:quota-ops`, `room:alolabs-code`, and `room:alolabs-design` over HTTP.
- **Real TypeScript `alolabs-mcp` + `alolabs-a2a` Service** (`services/alolabs-mcp-a2a/`):
  - Built with `@modelcontextprotocol/sdk` (`1.32.3`) + `zod` (`stdio` MCP entrypoint + HTTP A2A hub).
  - Real tools: `gateway_health` (HTTP + Redis TCP `PING`), `gateway_list_models`, `gateway_test_completion` (returns `X-OmniRoute-Decision` / `x-alo-request-id`), `memory_remember`, `memory_recall` (allowlisted Rooms only), and read-only `workspace_status` (fixed command arrays, no shell interpolation).
  - Monitor Agent loop (writes health/quota status to `room:quota-ops`, optional Telegram Bot API alerts) + Worker Agent streaming **AG-UI SSE** (`RUN_STARTED`, `TEXT_MESSAGE_CONTENT`, `STEP_FINISHED`, `RUN_FINISHED`, `RUN_ERROR`).
  - Constant-time `Authorization: Bearer` check on every operational route; fails closed (`503`) if `INTERNAL_AUTH_TOKEN` is unset.
- **Ready-to-Use Client Configs** (`deploy/omniroute-stack/clients/`):
  - `.mcp.json` (`uteke-memory`, `alolabs-mcp`, `omniroute`)
  - `claude-code-settings.json` (`ANTHROPIC_BASE_URL: "https://api.alolabs.net"` — no `/v1` suffix)
  - `opencode-cline-cursor.json` (`https://api.alolabs.net/v1`, model `alolabs-free`)

---

## 3. Verification Results (Honest Scope)

### Verified Live in This Sandbox
- Timestamped backup created and SHA-256 verified (`backups/pre-upgrade-20261229T095909Z.tar.gz`).
- `services/alolabs-mcp-a2a` strict TypeScript check (`tsc --noEmit`) passed with **0 errors** and bundled cleanly via `esbuild` (`dist/serverEntry.js` 17.1 KB, `dist/mcpEntry.js` 10.6 KB).
- End-to-end integration test (`tests/unit/alolabsMcpA2a.test.ts`): **3/3 passed** — verified secret redaction, Cloudflare URL validation, fail-closed `503` when token unset, `401` on missing/wrong Bearer token, authorized Monitor cycle + Redis TCP `PONG` + Uteke `room:quota-ops` round-trip, `400` rejection of non-allowlisted room, `X-OmniRoute-Decision` header capture, and AG-UI SSE streaming.
- Live free-loop probe (`scripts/setup-free-loop.ts`): **Google AI Studio (Gemini OpenAI-compat)** returned `HTTP 200` (`193ms`, **75 models**) and **OVHcloud AI Endpoints (Keyless)** returned `HTTP 200` (`903ms`, **33 models**); 7 unconfigured providers were skipped cleanly with zero secrets printed.
- Dependency audit (`bun audit`): **0** advisories in `@modelcontextprotocol/sdk`; 10 pre-existing transitive advisories exist under `cheerio` / `jsdom` (untouched).
- Full web app `compile_applet` build passed.

### Requires Execution on Your Ubuntu VPS (Docker/Caddy Host)
Because Docker, Caddy, and Redis are not installed in this sandbox container, run these on the VPS after copying `.env`:

```bash
cd deploy/omniroute-stack
cp .env.example .env && chmod 600 .env
# Populate INITIAL_PASSWORD, INTERNAL_AUTH_TOKEN, GATEWAY_API_KEY, and desired free-tier API keys

docker compose config
docker compose up -d
docker compose ps

# Initialize Uteke rooms & probe live free-tier providers
UTEKE_URL=http://127.0.0.1:8767 npx tsx ../../scripts/init-uteke-rooms.ts
npx tsx ../../scripts/setup-free-loop.ts --env .env

# Verify auth rejection (expect 401/403)
curl -i https://api.alolabs.net/v1/models

# Verify authorized model list & streaming completion
curl -sS -H "Authorization: Bearer $GATEWAY_API_KEY" https://api.alolabs.net/v1/models
curl -N -sS https://api.alolabs.net/v1/chat/completions \
  -H "Authorization: Bearer $GATEWAY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"alolabs-free","stream":true,"messages":[{"role":"user","content":"Say ALO_OK"}]}'
```

---

## 4. Operations: Rotate Keys, Upgrade OmniRoute, Inspect Logs

```bash
# Rotate INTERNAL_AUTH_TOKEN or GATEWAY_API_KEY
# 1. Generate new value: openssl rand -hex 32
# 2. Update deploy/omniroute-stack/.env
# 3. Reload affected services:
docker compose -f deploy/omniroute-stack/docker-compose.yml up -d --force-recreate alolabs-gateway alolabs-a2a

# Pull a future pinned OmniRoute release (update OMNIROUTE_IMAGE in .env first)
tar -czf backups/gateway-data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz deploy/omniroute-stack/data/gateway
docker compose -f deploy/omniroute-stack/docker-compose.yml pull alolabs-gateway
docker compose -f deploy/omniroute-stack/docker-compose.yml up -d alolabs-gateway

# Inspect logs (never share raw env dumps)
docker compose -f deploy/omniroute-stack/docker-compose.yml logs -f --tail=100 alolabs-gateway redis alolabs-memory alolabs-a2a
```

---

## 5. Remaining Manual Steps
1. Generate strong secrets (`openssl rand -hex 32`) and paste your personal free-tier API keys (`OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `CLOUDFLARE_*`, `NVIDIA_API_KEY`, `COHERE_API_KEY`, optional `TELEGRAM_*`) into `deploy/omniroute-stack/.env`.
2. Deploy `Caddyfile` on your VPS (`sudo cp deploy/omniroute-stack/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy`).
3. Ensure `api.alolabs.net/v1/models` returns `401`/`403` unauthenticated after cutover (and review whether you want the legacy Express `server.ts` `/v1/models` route gated too before decommissioning it).
