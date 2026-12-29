# ALO Labs Gateway Upgrade Report (`alo_api_free` — PM2 + Nginx Architecture)

**Canonical API:** `https://api.alolabs.net/v1`  
**Target Live Host:** `alo-server-lap` (`/home/alamin/alolabs-projects/alo_api_free`)  
**Architecture Preserved:** PM2 (`alo-api-gateway` on `127.0.0.1:3090`) + Nginx (`proxy_pass http://127.0.0.1:3090`). No Caddy installed on ports 80/443; no overwrites of `.env`, `.env.alo`, `data/gateway-state.json`, or `data/quota-ledger.json`.

---

## 1. Phase 0 Backup & Honest Scope Boundary

- **Timestamped Backup (Workspace):** `backups/20261229_104325/` (mode `0700`) containing `ecosystem.config.cjs`, `nginx-alo-ai.conf`, `.env.example`, `docker-compose.yml`, and a full `data/` copy.
- **Earlier Archive:** `backups/pre-upgrade-20261229T095909Z.tar.gz` (mode `0600`).
- **Environment Boundary (Honest Disclosure):** This workspace has no SSH access to `alo-server-lap`, `pm2`, `nginx`, `sudo`, host Redis (`127.0.0.1:6379`), host Ollama (`127.0.0.1:11434`), or Docker (`codecoradev/uteke`).
  - Therefore, **root-cause inspection of the 12 PM2 restarts** (`pm2 logs alo-api-gateway --lines 100 --nostream`), `git merge --ff-only origin/arena/01a866d3-alo-api-free`, `sudo nginx -t && sudo systemctl reload nginx`, `pm2 reload alo-api-gateway --update-env`, and live `https://api.alolabs.net` streaming tests must be run directly on `alo-server-lap` (Section 6).
  - Every codebase upgrade, production bundle build (`dist/server.cjs`), MCP/A2A rebuild, unit test suite, and real authenticated end-to-end check was executed and verified locally here (Section 3).

---

## 2. Upgrades Implemented Across Phases 1–4

### Phase 1 — PM2 + Nginx Hardening & Namespaced Redis (`alo:gw:`)
- **`ecosystem.config.cjs`** — Configured directly for `name: "alo-api-gateway"`, `script: "./dist/server.cjs"`, `HOST: "127.0.0.1"`, `PORT: 3090`, `REDIS_URL: "redis://127.0.0.1:6379"`, `OLLAMA_BASE_URL: "http://127.0.0.1:11434"`, and `ALO_REQUIRE_KEY_FOR_MODELS: "true"`.
- **`deploy/nginx-alo-ai.conf`** — Proxies to `http://127.0.0.1:3090` with `proxy_http_version 1.1`, `Connection ""`, `proxy_buffering off`, `proxy_cache off`, `chunked_transfer_encoding on`, `proxy_read_timeout 300s`, `client_max_body_size 25M`, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
- **`server.ts`** — Binds strictly to `process.env.HOST || '0.0.0.0'`; gates `GET /v1/models` with `authenticateApiKey` when `ALO_REQUIRE_KEY_FOR_MODELS === 'true'`; reports live Redis status under `GET /ready` (`redis: { prefix: "alo:gw:", backend, ok, latencyMs }`).
- **`src/server/redisStore.ts`** — Zero-dependency UTF-8-safe RESP TCP client strictly prefixed under `alo:gw:` (`alo:gw:cooldown:*`, `alo:gw:cache:*`, `alo:gw:ratelimit:*`, `alo:gw:combo:active`), with safe in-memory TTL fallback (`memory_fallback`) when Redis is unreachable.
- **`src/server/router.ts`** — Mirrors circuit-breaker cooldowns asynchronously to Redis (`alo:gw:cooldown:<providerId>`) whenever a circuit opens (`429`/timeout/`5xx`), preserving cooldown state across PM2 restarts without blocking failover.

### Phase 2 — Multi-Layer Free-Token Sync (`scripts/sync-free-providers.ts`)
- Probes Layers 1–3 (`openrouter_free`, `google_ai_studio`, `groq_free`, `cloudflare_workers_ai`, `nvidia_nim`, `cohere_trial`, `cerebras`, `mistral`, keyless `ovhcloud`, and local `ollama_local` at `127.0.0.1:11434/v1`).
- Writes sanitized output to `data/provider-sync-status.json` (never logs or saves secrets).
- Opt-in `--update-ledger` flag creates a timestamped `0600` backup in `backups/` first and additively updates `status`, `latencyMs`, and `verifiedAt` on matching accounts in `data/quota-ledger.json`.

### Phase 3 — Zero-Token Local Hybrid RAG (`src/server/ragEngine.ts` + `/v1/rag/*`)
- Atomic persistent store at `data/rag-store.json` (`0700` dir / `0600` file).
- Redacts likely secrets (`Bearer ...`, `sk-...`, `AIza...`, `gh*_...`, Telegram tokens) before chunking or indexing.
- Uses local Ollama embeddings (`http://127.0.0.1:11434/api/embeddings`, `nomic-embed-text`) fused with BM25 keyword ranking; degrades honestly to `embeddingMode: "bm25_keyword_only"` when Ollama is offline.
- Authenticated routes (strictly `401` without ALO API key, `400` on invalid payload/room):
  - `POST /v1/rag/ingest`
  - `POST /v1/rag/query`

### Phase 4 — Upgraded `services/alolabs-mcp-a2a/`
- Default `GATEWAY_URL`: `http://127.0.0.1:3090`, default model: `alo-free-coding`.
- Real tools exposed via both MCP (`src/mcpServer.ts`) and A2A (`POST /a2a/mcp/call` in `src/a2aHub.ts`):
  - `gateway_health` — Checks **gateway**, **Redis** (`PING`), **Ollama** (`/api/tags`), and **Uteke** (`/health`) in parallel.
  - `gateway_quota_status` — Reads non-secret counts/buckets from `data/quota-ledger.json` **plus** active Redis `alo:gw:cooldown:*` keys via non-blocking `SCAN`.
  - `gateway_switch_combo` — Allowlisted (`auto`, `alolabs-free`, `alo-free-coding`, `free_first`, `local_first`, `round_robin`, `least_used`, `priority`); persists to `alo:gw:combo:active` in Redis (`400` on invalid combo; honest `backend: "unavailable"` if Redis is offline).
  - `gateway_list_models` / `gateway_test_completion`
  - `memory_remember` / `memory_recall` (allowlisted Uteke Rooms: `room:quota-ops`, `room:alolabs-code`, `room:alolabs-design`)
  - `rag_ingest` / `rag_query`
  - `system_status` (alias `workspace_status`) — Read-only `git status --short`, `docker ps`, and `pm2 jlist` (fixed argument arrays, no shell; extracts only `alo-api-gateway`).
- Rebuilt cleanly:
  - `./node_modules/.bin/tsc --noEmit -p services/alolabs-mcp-a2a/tsconfig.json` → exit `0`
  - `services/alolabs-mcp-a2a/dist/serverEntry.js` (`25.9kb`)
  - `services/alolabs-mcp-a2a/dist/mcpEntry.js` (`20.2kb`)

---

## 3. Real Verification Output (Executed Locally)

### Production Build (`npm run build`)
- `dist/server.cjs`: **`735K`** (`vite build` + `esbuild` exit `0`)

### Unit & Integration Tests (`47/47` Passed, `0` Failed)
- `tests/unit/redisAndRag.test.ts` (real TCP RESP server, `alo:gw:` prefix enforcement, UTF-8 framing, memory fallback, secret redaction, room isolation, BM25 recall)
- `tests/unit/alolabsMcpA2a.test.ts` (Bearer auth, fail-closed `503`, 4-service `gateway_health`, `SCAN` Redis cooldowns, `gateway_switch_combo` + `400` rejection, `rag_ingest`/`rag_query` + `400` empty validation, `system_status`, AG-UI SSE stream)
- `tests/unit/freeAlternativesDirectory.test.ts`
- `tests/gateway.test.ts`

### Authenticated Production-Bundle E2E (`dist/server.cjs`, `HOST=127.0.0.1`, `ALO_REQUIRE_KEY_FOR_MODELS=true`)
```text
healthz: 200
ready: 503 {"ready":false,"redis":{"prefix":"alo:gw:","backend":"memory_fallback","ok":false,"latencyMs":2}}
models_no_auth: 401
rag_ingest_no_auth: 401
rag_query_no_auth: 401
coding_no_auth: 401
admin_login: 200
mint_key: 201 hasKey: true
models_auth: 200 count: 5
rag_ingest_auth: 201 {"docId":"rag_54824ede-a6df-4e09-b135-62a1b0209fed","room":"room:alolabs-code","chunksIndexed":1,"embeddingMode":"bm25_keyword_only"}
rag_query_auth: 200 hits: 1 topTitle: Live E2E Note mode: bm25_keyword_only
rag_persisted_bytes: 439 secret_leaked: false
```

### Live Free-Provider Sync (`scripts/sync-free-providers.ts`)
- Live probe: **Google AI Studio HTTP 200** (`369ms`, `75` models), **OVHcloud keyless HTTP 200** (`1491ms`, `33` models), `ollama_local` honestly `offline` inside container.
- Dry-run check: `3/10` marked `dry_run_ready` (Google AI Studio, OVHcloud, Ollama Local).

### Nginx Syntax Check & Live Stdio MCP Smoke Test
- `nginx -t` against `deploy/nginx-alo-ai.conf` (temp wrapper config, with server-level `X-Accel-Buffering "no"` preserving all security headers): **`syntax is ok` / `test is successful` (exit `0`)**.
- **Exhaustive `/v1/*` Auth Sweep** on rebuilt `dist/server.cjs` (`NODE_ENV=production`, default loopback `127.0.0.1`, `ALO_REQUIRE_KEY_FOR_MODELS=true`): **`31/31` unauthenticated `/v1/*` endpoints returned `HTTP 401`** (`failures: none`); authenticated `GET /v1/models` and `GET /v1/providers` returned **`200`**.
- Strict TypeScript check (`tsc --noEmit -p tsconfig.strict.json`) across every touched/created file: **`ZERO_ERRORS_IN_TOUCHED_FILES`**.
- Real stdio MCP smoke test (`@modelcontextprotocol/sdk` `Client` + `StdioClientTransport` → `services/alolabs-mcp-a2a/dist/mcpEntry.js`):
  - Listed **`11` tools**: `gateway_health`, `gateway_list_models`, `gateway_test_completion`, `memory_remember`, `memory_recall`, `gateway_quota_status`, `gateway_switch_combo`, `rag_ingest`, `rag_query`, `system_status`, `workspace_status`.
  - `gateway_health` returned live `/healthz HTTP 200` (and honest `ECONNREFUSED` for host Redis/Ollama/Uteke inside this container).
  - `gateway_quota_status` read real `data/quota-ledger.json` (`accountsTotal: 60`, `ACTIVE: 4`, `NEEDS_KEY: 45`, `OFFLINE: 11`, `bucketsTotal: 60`, `usageEventsCount: 148`).
  - `gateway_switch_combo` honestly reported Redis unavailable in this container.
  - `system_status` returned read-only runtime status with graceful fallbacks (`pm2`/`git`/`docker` not installed here).

### Known Pre-Existing Issues (Untouched)
- Repo-wide `tsc --noEmit` still reports pre-existing type mismatches in untouched `tests/unit/rotation*.test.ts` and `tests/unit/storageMigration.test.ts`.
- Earlier `bun audit` showed `10` pre-existing transitive advisories under `cheerio`/`jsdom` (`0` in `@modelcontextprotocol/sdk`).

---

## 4. Client Configurations (Internal ALO Labs Use)

### Claude Code (`~/.claude/settings.json` — NO `/v1`)
```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://api.alolabs.net",
    "ANTHROPIC_AUTH_TOKEN": "$ALO_API_KEY",
    "ANTHROPIC_MODEL": "alo-free-coding"
  }
}
```

### OpenCode / Cline / Cursor (WITH `/v1`)
```json
{
  "baseURL": "https://api.alolabs.net/v1",
  "apiKey": "$ALO_API_KEY",
  "model": "alo-free-coding"
}
```

### MCP Client (`.mcp.json`)
```json
{
  "mcpServers": {
    "alolabs-gateway": {
      "command": "node",
      "args": ["/home/alamin/alolabs-projects/alo_api_free/services/alolabs-mcp-a2a/dist/mcpEntry.js"],
      "env": {
        "GATEWAY_URL": "http://127.0.0.1:3090",
        "GATEWAY_API_KEY": "$ALO_API_KEY",
        "REDIS_HOST": "127.0.0.1",
        "REDIS_PORT": "6379",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "UTEKE_URL": "http://127.0.0.1:8767",
        "DEFAULT_MODEL": "alo-free-coding"
      }
    }
  }
}
```

---

## 5. Manual `.env` Keys Still Needed

- `OPENROUTER_API_KEY` (Layer 1 `:free`)
- `GROQ_API_KEY` (Layer 1 fast free tier)
- `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` (Layer 1 Workers AI)
- `NVIDIA_API_KEY` / `COHERE_API_KEY` / `CEREBRAS_API_KEY` / `MISTRAL_API_KEY` (Layer 2 optional)
- `INTERNAL_AUTH_TOKEN` (32+ char secret for `alolabs-a2a`)
- `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` (optional Monitor Agent alerts)
- `OLLAMA_EMBED_MODEL=nomic-embed-text` (optional; run `ollama pull nomic-embed-text` for local vector embeddings)

---

## 6. Commands to Execute on `alo-server-lap` (VPS-Only Steps)

```bash
cd /home/alamin/alolabs-projects/alo_api_free

# 1) Backup live host state & configs
mkdir -p ./backups/$(date +%Y%m%d_%H%M%S)
cp -a .env .env.alo data/gateway-state.json data/quota-ledger.json docker-compose.alo.yml ecosystem.config.cjs .last_verified_sha /etc/nginx/sites-enabled/*api.alolabs.net* ./backups/$(date +%Y%m%d_%H%M%S)/ 2>/dev/null || true

# 2) Diagnose the 12 PM2 restarts
pm2 logs alo-api-gateway --lines 100 --nostream
pm2 describe alo-api-gateway

# 3) Safely fast-forward docs while keeping untracked files
git merge --ff-only origin/arena/01a866d3-alo-api-free

# 4) Verify host Redis & Ollama are reachable locally
redis-cli -h 127.0.0.1 -p 6379 PING
curl -sS http://127.0.0.1:11434/api/tags | head -c 300

# 5) Rebuild bundle, sync free providers (with backup-first ledger refresh), reload Nginx & PM2
npm run build
npx tsx scripts/sync-free-providers.ts --update-ledger
sudo nginx -t && sudo systemctl reload nginx
pm2 reload ecosystem.config.cjs --env production --update-env
pm2 save

# 6) Live verification against https://api.alolabs.net
curl -i https://api.alolabs.net/v1/models                         # expect 401
curl -sS -H "Authorization: Bearer $ALO_API_KEY" https://api.alolabs.net/v1/models | head -c 400
curl -N -sS -H "Authorization: Bearer $ALO_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"alo-free-coding","stream":true,"messages":[{"role":"user","content":"Reply ALO_OK"}]}' \
  https://api.alolabs.net/v1/chat/completions
```
