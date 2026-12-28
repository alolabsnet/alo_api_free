# ALO AI Gateway

Multi-provider AI inference gateway and control plane for **ALO Labs** (`api.alolabs.net`).

Anthropic- and OpenAI-compatible inference (`POST /v1/messages`, `POST /v1/chat/completions`)
with free-first routing, capability filtering, circuit breakers, streaming-safe fallback,
AES-256-GCM encrypted provider credentials, and an admin dashboard (providers, credential
pool with rotation/quota engine, API keys, routing policy, logs, docs, Ecosystem Hub).

## Requirements

- Node.js **22+** (see `.nvmrc` / `engines` in `package.json`)
- npm (lockfile: `package-lock.json`; install with `npm ci`)

## Quick start (development)

```bash
cp .env.example .env   # then fill in keys/secrets
npm ci
npm run dev            # Express + Vite dev server on http://localhost:3000
```

First run (development only): open the dashboard, click **Unlock Admin Access**, and claim
the admin password. In production the UI claim is disabled — set `ALO_ADMIN_PASSCODE` first
(see [Production deployment](#production-deployment)).

## One-command production setup (Ubuntu)

```bash
./alo-gateway setup            # deps + tests + build + secure .env + start + health + security probes (idempotent)
./alo-gateway status           # pid + health
./alo-gateway production-check # readiness gates
```

Operator CLI: `start|stop|restart|update|doctor|backup|restore|test|logs|providers discover|verify|models refresh|security audit`.
See [docs/INSTALLATION.md](docs/INSTALLATION.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
Gateway docs: [Initial Audit](ALO_AI_GATEWAY_INITIAL_AUDIT.md) ·
[Implementation Plan](ALO_AI_GATEWAY_IMPLEMENTATION_PLAN.md) ·
[Risk Register](ALO_AI_GATEWAY_RISK_REGISTER.md) ·
[Free Provider Catalog](ALO_AI_GATEWAY_FREE_PROVIDER_CATALOG.md) ·
[Provider Verification](ALO_AI_GATEWAY_PROVIDER_VERIFICATION.md).

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server (tsx, Vite middleware) on port 3000 |
| `npm run build` | Production build → `dist/` (frontend + `dist/server.js`) |
| `npm start` | Run the production bundle (`node dist/server.js`) |
| `npm test` | Unit + HTTP integration tests (`node:test`, no network needed) |
| `npm run lint` | Strict TypeScript check (`tsc --noEmit`) |
| `npm run check` | Lint + test + build (same as CI) |

## Configuration

All configuration is via environment variables (see `.env.example` for the annotated list).
Routing policy, API keys, and provider credentials are managed in the admin UI and stored in
the state file — **not** in env vars.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | production | Set `production` for the hardened/production behavior |
| `PORT` | — | Default `3000` |
| `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` | **production** | Server refuses to start in production without it; losing it makes stored credentials undecryptable |
| `ALO_ADMIN_PASSCODE` | **production** | Bootstrap admin login; UI claim is disabled in production |
| `APP_URL` | recommended | Canonical URL; used for OAuth redirects and CORS allowlist |
| `ALO_CORS_ORIGINS` | — | Extra comma-separated CORS origins (exact origin match) |
| `TRUST_PROXY` | — | Reverse-proxy hops for `X-Forwarded-*` (default `1`) |
| `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | per provider | Server-side upstream keys |
| `GEMINI_TIMEOUT_MS` | — | Gemini upstream deadline (default 120000) |
| `GITHUB_CLIENT_ID/SECRET`, `GOOGLE_OAUTH_CLIENT_ID/SECRET` | — | Universal Auth Center OAuth flows |
| `OLLAMA_BASE_URL`, `VLLM_BASE_URL` | — | Local inference engines |
| `ALO_GATEWAY_DATA_DIR` | — | State directory override (default `./data`) |

## Production deployment

### Docker (recommended)

```bash
cp .env.example .env   # set NODE_ENV=production, PROVIDER_CREDENTIAL_ENCRYPTION_KEY, ALO_ADMIN_PASSCODE, APP_URL=https://ai.alolabs.net
docker build -t alo-ai-gateway .
docker compose up -d   # or: docker run --env-file .env -p 127.0.0.1:3000:3000 -v alo-data:/app/data alo-ai-gateway
```

Put nginx/Caddy in front for TLS termination and set `TRUST_PROXY=1`.
The image runs as non-root, persists state in the `/app/data` volume
(`gateway-state.json` + `gateway-state.json.bak` + timestamped rollback snapshots),
and health-checks via `GET /health`.

### Bare metal / VM

```bash
npm ci
cp .env.example .env   # fill production values
npm run build
NODE_ENV=production npm start   # run under systemd/pm2 with restart-on-failure
```

### Admin bootstrap in production

1. Set `ALO_ADMIN_PASSCODE` (strong secret) and `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (64 hex chars recommended: `openssl rand -hex 32`).
2. Start the server; sign in with the passcode from the dashboard.
3. Optionally claim a durable admin password — note: the passcode env var, when set, takes precedence at login.
4. Keep `ALO_ADMIN_PASSCODE` set in production (removing it after claiming a password also works).

## Security model (summary)

- **API keys** (`sk-alo-ai-…`): SHA-256 hashed at rest, constant-time compare, per-key RPM + daily-token limits, revocation/expiry.
- **Admin/member sessions**: in-memory bearer tokens (hashed server-side), strictly isolated; **lost on restart** (users must sign in again). Browser tokens are held in JS memory only — a page refresh logs you out.
- **Console quota endpoints** (`/api/playground/run`, `/api/decisions/classify`, `/api/thinking/analyze`) require an admin session and are rate-limited — they spend server provider quota.
- **Public vs admin overview**: `GET /api/public/overview` never includes API-key metadata, credential-pool entries, logs, audit events, routing bindings, or secret-presence flags. The full payload is only at `GET /admin/overview` (admin session required); the dashboard switches automatically after login.
- **SSRF**: provider base URLs are allowlist-validated (HTTPS for hosted providers), DNS-resolved and rejected if they point at private/loopback/link-local addresses, embedded credentials are rejected, and outbound fetches use timeouts + validated redirects (auth headers stripped cross-origin; redirects into private networks refused).
- **Encrypted credentials**: AES-256-GCM; production requires a stable `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`.
- **Headers/CORS**: CSP + `nosniff`/`DENY`/HSTS (production) on every response; CORS is exact-origin matching.
- **State safety**: atomic writes (temp file + fsync + rename, `0600`), previous-good `gateway-state.json.bak`, corrupt files are **quarantined** (`gateway-state.json.corrupt-<timestamp>`) instead of overwritten, and backup restore validates payloads with Zod schemas.
- **Rate limits**: per-key RPM (API keys), per-IP auth throttles (admin login/claim, account login/register). All limiters are in-memory.

## Operational limits (read before scaling)

- **Single instance only.** State lives in one JSON file (`data/gateway-state.json`) with an in-memory cache; sessions, RPM buckets, concurrency counters, and OAuth device sessions are in-process maps. Running two replicas against one state file will corrupt/lose updates. For HA, move state + sessions to a shared store (e.g. Postgres/Redis) first.
- **Restarts** clear sessions/rate-limit windows and require re-login; encrypted credentials survive **only** with a stable encryption key.
- `/health` is liveness (always 200 once listening); `/ready` is provider readiness (503 until at least one provider is configured).

## API surface (summary)

- `GET /health`, `GET /ready`
- `GET /v1/models`, `GET /v1/providers`, `GET /v1/models/availability`, `GET /v1/usage` (key-auth)
- `POST /v1/messages` (Anthropic), `POST /v1/messages/count_tokens`, `POST /v1/chat/completions` (OpenAI) — SSE streaming supported
- Admin (Bearer session): `/admin/overview|health|usage|errors|logs|audit`, `/admin/providers*`, `/admin/models*`, `/admin/routing`, `/admin/keys*`, `/admin/credentials*`, `/admin/rotation*`, `/admin/ecosystem*`, `/admin/backup/*`
- Console (admin session): `/api/playground/run`, `/api/decisions/classify`, `/api/thinking/analyze`
- Public: `/api/public/overview`, `/api/ecosystem`, `/api/providers/presets`, `/api/oauth/catalog`, `/api/docs/:docId`, `/api/account/*`

See `ALO_AI_GATEWAY_API_DOCUMENTATION.md` for details.

## Tests & CI

- `tests/gateway.test.ts` — pure-module unit tests (crypto, routing, credential pool, OAuth/PKCE, presets, ecosystem seed).
- `tests/http.test.ts` — HTTP integration tests against the real Express app (auth boundary, CORS, headers, public/admin payload separation, rate limits, error shapes). Runs fully offline with an isolated temp state dir.
- `tests/modules.test.ts` — protocol formatters, provider error normalization, HTTP client timeout/redirect/DNS safety, store corruption recovery.
- CI (`.github/workflows/ci.yml`) runs `npm ci`, strict typecheck, tests, and build on every push/PR targeting `main`.

## Repository documentation

In addition to this README, the repo contains long-form gateway docs (served in-app via
`/api/docs/:docId`; treat them as reference material that may lag the code — code and tests
win on conflict):

- Architecture & API: `ALO_AI_GATEWAY_ARCHITECTURE.md`, `ALO_AI_GATEWAY_API_DOCUMENTATION.md`
- Security & deployment: `ALO_AI_GATEWAY_SECURITY.md`, `ALO_AI_GATEWAY_DEPLOYMENT.md`, `ALO_AI_GATEWAY_OPERATIONS_RUNBOOK.md`, `ALO_AI_GATEWAY_PRODUCTION_READINESS.md`
- Auth & credential systems: `ALO_AI_GATEWAY_OAUTH_ARCHITECTURE.md`, `ALO_AI_GATEWAY_CREDENTIAL_POOL.md`, `ALO_AI_GATEWAY_QUOTA_ENGINE.md`, `ALO_AI_GATEWAY_AUTOMATIC_ROTATION.md`, `ALO_AI_GATEWAY_AUTH_ACCEPTANCE_TESTS.md`
- Audits & handover: `ALO_AI_GATEWAY_AUDIT.md`, `ALO_AI_GATEWAY_OPEN_SOURCE_REFERENCE_AUDIT.md`, `ALO_AI_GATEWAY_PROVIDER_REFERENCE_AUDIT.md`, `ALO_AI_GATEWAY_PROVIDER_COMPLIANCE.md`, `ALO_AI_GATEWAY_TEST_REPORT.md`, `ALO_AI_GATEWAY_FINAL_HANDOVER.md`

## ALO Universal AI Platform (master program)

Operator CLI (spec-named): `./alo-api setup|start|stop|restart|status|doctor|update|backup|restore|test|logs|security-audit|production-check`, plus `./alo-api providers list|add|verify|disable` and `./alo-api models list|discover|refresh`. Lifecycle delegates to `./alo-gateway`; provider/model commands call the real admin API.

Master-program records: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/PROVIDER_INTEGRATION.md`](docs/PROVIDER_INTEGRATION.md) · [`docs/AGENT_RUNTIME.md`](docs/AGENT_RUNTIME.md) · [`docs/MEMORY_ARCHITECTURE.md`](docs/MEMORY_ARCHITECTURE.md) · [`docs/MCP_A2A.md`](docs/MCP_A2A.md) · [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md) · [`docs/LICENSING.md`](docs/LICENSING.md) · [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md) · [`docs/PRODUCTION_STATUS.md`](docs/PRODUCTION_STATUS.md) · [`docs/HANDOVER.md`](docs/HANDOVER.md) · audits in [`docs/audit/`](docs/audit/REPOSITORY_AUDIT.md)

Honest status: `POST /v1/responses` is wired (2026-12-28); batches, image edits, audio translations and async video-job retrieval return documented `501`s. Production gates remain BLOCKED — see `docs/PRODUCTION_STATUS.md`.

## Platform & integrations

Admin-only platform layer (dashboard: **Platform & Agents**):

- **Organizations / workspaces / projects** — CRUD under `/admin/platform/*`.
- **Quota ledger** — append-only signed token entries; inference consumption
  is recorded automatically; admin grants/adjustments are auditable.
- **Jobs** — durable in-state queue (`integration-healthcheck`,
  `codeagent-verify`, `agentos-run`), drained on enqueue and at boot.
- **Approvals + AgentOS** — tool-runner orchestration over a tool registry;
  gated steps/tools require an explicit admin approval before executing.
- **Code Agent** — path-contained workspaces with a fixed-argv command
  allowlist (no shell) and independent `npm test` + lint verification
  evidence. Optional `ALO_CODE_WORKSPACE_ROOT` overrides the workspace root.
- **Integration registry** — Pocket TTS (Voice Studio), V2 (Video Factory),
  PhotoCraft (Image Studio), FluidVoice (Desktop Dictation), Freefall
  (Computer Agent), AFFiNE (Knowledge Workspace), SignuDoc (E-Sign).
  Entries start `inspected`; status promotes to `integration_verified`
  only after a live endpoint probe succeeds. Evidence and boundaries:
  [`docs/integrations/inspections.md`](docs/integrations/inspections.md).

Engineering records: [`docs/engineering/stage-0-baseline.md`](docs/engineering/stage-0-baseline.md) ·
[`docs/architecture/system-overview.md`](docs/architecture/system-overview.md) ·
[`docs/security/security-baseline.md`](docs/security/security-baseline.md) ·
[`docs/verification/stage-7-report.md`](docs/verification/stage-7-report.md) ·
[`docs/operations/release-readiness.md`](docs/operations/release-readiness.md) ·
[`docs/engineering/final-report.md`](docs/engineering/final-report.md)

Audit & API reference (Master Directive completion set):

- [`docs/audit/FULL_REPOSITORY_AUDIT.md`](docs/audit/FULL_REPOSITORY_AUDIT.md) ·
  [`docs/audit/ARCHITECTURE_MAP.md`](docs/audit/ARCHITECTURE_MAP.md) ·
  [`docs/audit/SECURITY_FINDINGS.md`](docs/audit/SECURITY_FINDINGS.md) ·
  [`docs/audit/FEATURE_COMPLETION_MATRIX.md`](docs/audit/FEATURE_COMPLETION_MATRIX.md)
- [`docs/security/ALO_AI_SECURITY_BASELINE.md`](docs/security/ALO_AI_SECURITY_BASELINE.md) ·
  [`docs/security/THREAT_MODEL.md`](docs/security/THREAT_MODEL.md) ·
  [`docs/security/REMEDIATION_REGISTER.md`](docs/security/REMEDIATION_REGISTER.md)
- [`docs/api/openapi.yaml`](docs/api/openapi.yaml) · [`docs/api/guides.md`](docs/api/guides.md) ·
  [`docs/operations/ENVIRONMENT_CONTRACT.md`](docs/operations/ENVIRONMENT_CONTRACT.md) ·
  [`docs/reports/ALO_AI_FINAL_COMPLETION_REPORT.md`](docs/reports/ALO_AI_FINAL_COMPLETION_REPORT.md)
