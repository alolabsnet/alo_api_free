# ALO AI — Feature Completion Matrix

**Repository target:** `https://github.com/aminulislamcontent-bit/alo-ai.git`  
**Local workspace branch:** `arena/alo-ai-production-complete`  
**Canonical API base (configured docs):** `https://api.alolabs.net/v1`  
**Default automatic route:** `alo-auto`  
**Audit date:** 2026-12-27  
**Verification basis:** Direct inspection of `server.ts` (90 Express route registrations), `src/server/*` (14 modules), `src/components/*` (14 views), `tests/gateway.test.ts` (36 passing tests), `npm run build`, `tsc --noEmit`, and live HTTP checks on `http://127.0.0.1:3000`.

### Status Legend

- **IMPLEMENTED** — Working code verified with build, tests, and/or live HTTP evidence.
- **PARTIAL** — Core functionality works, with documented scope limits or unconfigured external credentials.
- **MISSING** — Not built in this codebase.
- **FAIL** — Implemented but broken or violating requirements (none open at audit time).
- **NOT TESTED** — Code exists but live upstream execution was not possible in this environment.
- **BLOCKED** — Requires external credentials, separate runtimes (Python/Rust/macOS/GPU), remote GitHub access, or owner approval.

### Status Summary Scorecard (91 Tracked Requirements)

| Status | Count | Share |
| --- | ---: | ---: |
| **IMPLEMENTED** | 60 | 65.9% |
| **PARTIAL** | 8 | 8.8% |
| **MISSING** | 10 | 11.0% |
| **BLOCKED** | 13 | 14.3% |
| **FAIL** | 0 | 0.0% |
| **Total** | **91** | **100.0%** |

---

## 1. ALO AI Control Center & Dashboard

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| CC-01 | System overview & live metrics (requests, tokens, cost, latency percentiles, errors) | IMPLEMENTED | `src/components/OverviewView.tsx`, `server.ts` (`GET /api/public/overview`, `GET /admin/overview`) | Reflects live `data/gateway-state.json` state; zero mock metrics. |
| CC-02 | Distinct honest provider statuses (`healthy`, `degraded`, `offline`, `unconfigured`, `unknown`) | IMPLEMENTED | `src/components/ProvidersView.tsx`, `src/server/providers.ts` (`checkProviderHealth`) | Unconfigured providers never render as operational. |
| CC-03 | Provider & credential pool management UI | IMPLEMENTED | `src/components/ProvidersView.tsx`, `src/components/AuthCenterView.tsx`, `src/components/CredentialPoolView.tsx` | Full CRUD, AES-256-GCM key storage, live Test & Discover Models. |
| CC-04 | Model registry & validation UI | IMPLEMENTED | `src/components/ModelsView.tsx`, `server.ts` (`/admin/models/*`) | Discovered models enter `enabled: false, validationStatus: 'pending'`. |
| CC-05 | Routing policy & Gemini Decision 2 classifier UI | IMPLEMENTED | `src/components/RoutingView.tsx`, `src/server/gemini.ts` | Live `gemini-decision-2` classification via `v1beta`. |
| CC-06 | API key management UI | IMPLEMENTED | `src/components/KeysView.tsx`, `server.ts` (`/admin/keys/*`) | Create, scope, expire, revoke; SHA-256 hashed at rest. |
| CC-07 | Playground with real-time SSE streaming & High Thinking | IMPLEMENTED | `src/components/PlaygroundView.tsx`, `POST /api/playground/run`, `POST /api/thinking/analyze` | Stream SSE toggle (default on), TTFB, chunk count, request ID; live-verified `alo-free` stream (`HTTP 200`, `req_0ccf815e-3d5`). |
| CC-08 | Logs, diagnostics & audit trail UI | IMPLEMENTED | `src/components/LogsView.tsx`, `GET /admin/logs`, `GET /admin/audit` | Includes `selectedCredentialId`/`selectedCredentialLabel` attribution. |
| CC-09 | Deep-link navigation for all console sections | IMPLEMENTED | `src/App.tsx` (`PATH_TO_SECTION`, `SECTION_TO_PATH`) | Supports `/admin/ai`, `/providers`, `/catalog`, `/pool`, `/ecosystem`, `/models`, `/routing`, `/keys`, `/playground`, `/logs`, `/docs`, `/dashboard/ai`. |
| CC-10 | Light/dark theme & responsive mobile drawer | IMPLEMENTED | `src/App.tsx`, `src/index.css` | Tailwind v4 classes across all 13 components. |
| CC-11 | User/member portal (free ecosystem accounts) | IMPLEMENTED | `src/components/EcosystemView.tsx`, `src/components/UserPortalView.tsx`, `/api/account/*` | Strictly isolated `alo_user_` session prefix and separate in-memory Map from admin sessions. |
| CC-12 | Background job monitoring dashboard | IMPLEMENTED | `src/server/jobs.ts`, `src/components/JobsView.tsx`, `/admin/jobs`, `/admin/ai/jobs` | In-process scheduler (`credential_expiry_audit`, `ecosystem_integrity_check`, `backup_snapshot`, `provider_health_sweep`) with manual Run Now, toggle, and run history. |
| CC-13 | Organization/team RBAC & multi-tenant billing UI | PARTIAL | `src/server/security.ts`, `src/server/credentialPool.ts` | Single `super-admin` + isolated `alo_user_` accounts + credential ownership isolation (`platform`/`user`/`organization`). Full multi-org billing & team invitations not built. |

## 2. Unified ALO API Gateway

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| GW-01 | `GET /health` & `GET /ready` | IMPLEMENTED | `server.ts:352-373` | Verified `200 OK` live. |
| GW-02 | `GET /v1/models`, `/v1/providers`, `/v1/models/availability`, `/v1/usage` | IMPLEMENTED | `server.ts:375-465` | Verified `200 OK` live; redacts all secrets. |
| GW-03 | `POST /v1/chat/completions` (OpenAI-compatible + SSE streaming) | IMPLEMENTED | `server.ts:852`, `src/server/protocols.ts` | Request/response normalization, SSE frames ending in `[DONE]`. |
| GW-04 | `POST /v1/messages` & `/v1/messages/count_tokens` (Anthropic-compatible) | IMPLEMENTED | `server.ts:834-848`, `src/server/protocols.ts` | Preserves system prompt, tool definitions, vision flags, SSE deltas. |
| GW-05 | `POST /api/decisions/classify` (`gemini-decision-2`) | IMPLEMENTED | `server.ts:867`, `src/server/gemini.ts` | Calibrated routing/risk/complexity probabilities via `v1beta`. |
| GW-06 | `POST /api/thinking/analyze` (`gemini-4-carbon`, `thinking_level: high`) | IMPLEMENTED | `server.ts:959`, `src/server/gemini.ts` | Returns thought summaries and final synthesis without truncating output tokens. |
| GW-07 | API keys (`sk-alo-ai-...`), scopes, rate limits (RPM), expiry & revocation | IMPLEMENTED | `src/server/security.ts`, `server.ts:174-225, 1872-1965` | SHA-256 hash stored, constant-time compare, per-key RPM limiter. |
| GW-08 | Request tracing (`X-ALO-Request-Id`), timeouts & error normalization | IMPLEMENTED | `server.ts:116-123`, `src/server/providers.ts:42-102` | AbortController timeouts, sanitized error categories. |
| GW-09 | `POST /v1/responses` (OpenAI Responses API) | IMPLEMENTED | `server.ts`, `src/server/protocols.ts` (`parseResponsesRequest`, `formatResponsesOutput`) | Full non-streaming + SSE streaming (`response.created`, `response.output_text.delta`, `response.completed`) through unified router; unit-tested. |
| GW-10 | `POST /v1/embeddings` | PARTIAL | `server.ts`, `src/server/multimodal.ts` | Real upstream OpenAI-compatible forwarding with SSRF checks & honest `503` when no compatible provider key is configured. |
| GW-11 | `POST /v1/images/generations` | PARTIAL | `server.ts`, `src/server/multimodal.ts` | Real upstream OpenAI-compatible forwarding with SSRF checks & honest `503` when no image provider key is configured. |
| GW-12 | `POST /v1/audio/speech` & `/v1/audio/transcriptions` | PARTIAL | `server.ts`, `src/server/multimodal.ts` | `/v1/audio/speech` forwards binary audio when configured (`503` otherwise); multipart `/v1/audio/transcriptions` returns honest `501`. |
| GW-13 | `POST /v1/videos` | PARTIAL | `server.ts` | Honest `501` capability-check endpoint; requires external async video runtime/GPU cluster. |
| GW-14 | Idempotency-Key replay cache | IMPLEMENTED | `src/server/idempotency.ts`, `server.ts` | SHA-256 fingerprint-bound, API-key-scoped, TTL-bounded replay cache (`X-Idempotency-Replayed: true`, `409` on conflict/mismatch, skips 5xx & SSE); unit-tested. |
| GW-15 | Production API docs, SDK examples & downloadable reports | IMPLEMENTED | `src/components/DocsView.tsx`, `GET /api/docs/:docId`, `GET /api/docs/:docId/download` | Serves 20 allowlisted markdown specs with safe `Content-Disposition: attachment` download buttons for `FEATURE_COMPLETION_MATRIX.md` and `ALO_AI_FINAL_COMPLETION_REPORT.md`. |

## 3. Intelligent Model Router

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| RT-01 | Named routing aliases (`alo-auto`, `alo-free`, `alo-free-coding`, `alo-coding`, `alo-fast`, `alo-local`, `alo-reasoning`) | IMPLEMENTED | `src/server/router.ts`, `src/types.ts` | Tested in `tests/gateway.test.ts` (including `alo-free-coding` blocking paid/non-tool models). |
| RT-02 | Capability filtering (tool calling, vision, streaming, reasoning, structured output) | IMPLEMENTED | `src/server/router.ts` (`isModelCompatibleWithRequest`) | Verified via unit tests. |
| RT-03 | Strict paid-fallback lock (`allowPaidFallback`, `enablePaidModels`) | IMPLEMENTED | `src/server/router.ts` | Prevents silent routing to `paid_hosted` models. |
| RT-04 | Circuit breaker (`CLOSED`/`OPEN`/`HALF_OPEN`) & cooldown backoff | IMPLEMENTED | `src/server/router.ts`, `src/server/store.ts` | Tested threshold open + recovery close. |
| RT-05 | Routing decision traces & fallback logging | IMPLEMENTED | `src/server/store.ts` (`requestLogs`), `src/components/LogsView.tsx` | Records provider, model, credential label, latency, fallback reason. |
| RT-06 | Media route aliases (`alo-image`, `alo-video`, `alo-audio`) | MISSING | — | Deferred until multimodal generation endpoints are implemented. |

## 4. Provider Ecosystem & Multi-Account Credential Pool

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| PR-01 | Universal OmniRoute/OpenRouter-style preset catalog | IMPLEMENTED | `src/server/providerPresets.ts`, `GET /api/providers/presets` | **48 presets** (4 `free_tier`, 27 `free_and_paid`, 12 `local`, 5 `paid`). |
| PR-02 | 1-click bulk registration of free & local presets | IMPLEMENTED | `POST /admin/providers/seed-free`, `src/components/ProvidersView.tsx` | Adds all 42 free/local presets as `unconfigured`/`unknown` (zero fake statuses). |
| PR-03 | Native Gemini adapter (`@google/genai` Interactions & Decisions APIs) | IMPLEMENTED | `src/server/gemini.ts` | Live-verified streaming response on `gemini:gemini-helium`. |
| PR-04 | Native Anthropic adapter (`/v1/messages` + SSE streaming + `x-api-key`) | IMPLEMENTED | `src/server/providers.ts` (`executeAnthropicRequest`, `executeAnthropicStream`) | Unit-tested against mocked HTTP responses; live Anthropic key not set in sandbox. |
| PR-05 | OpenAI-compatible adapter (Groq, Cerebras, Mistral, Cohere, NVIDIA NIM, HF, SambaNova, Pollinations, LLM7, ModelScope, Scaleway, Kilo, UnoRouter, Novita, Nebius, DeepSeek, xAI, Perplexity, GLM, Kimi, MiniMax, Qwen, custom HTTPS) | IMPLEMENTED | `src/server/providers.ts`, `src/server/security.ts` | Host-allowlisted + custom HTTPS support with SSRF blocking. Live keys required per provider. |
| PR-06 | Local/self-hosted adapters & proxies (Ollama, LM Studio, vLLM, llama.cpp, LocalAI, Jan.ai, KoboldCpp, TabbyAPI, OmniRoute, FreeLLMAPI, LiteLLM, OpenLapwing) | IMPLEMENTED | `src/server/providerPresets.ts`, `src/server/providers.ts` | Double-`/v1` bug fixed & unit-tested; local daemons offline in hosted container. |
| PR-07 | Live model discovery (`GET /models`, `/api/tags`, OpenRouter pricing) | IMPLEMENTED | `src/server/providers.ts` (`discoverModelsFromProvider`), `POST /admin/models/discover` | Empty `id` filtering added; discovered models enter `enabled: false, validationStatus: 'pending'`. |
| PR-08 | Strictly host-isolated env secret resolution | IMPLEMENTED | `src/server/providers.ts` (`HOST_ENV_KEY_MAP`), `src/server/store.ts` (`syncEnvProviderFlags`) | Fixes `OPENAI_API_KEY` leakage to non-OpenAI hosts; verified by unit test. |
| PR-09 | Official OAuth PKCE S256 & GitHub Device Flow | PARTIAL | `src/server/oauthHelpers.ts`, `src/components/AuthCenterView.tsx` | State + nonce cookie + origin-scoped `postMessage` verified by unit tests. Live OAuth requires owner `GOOGLE_OAUTH_CLIENT_ID` / `GITHUB_CLIENT_ID` secrets (`BLOCKED` on credentials). |
| PR-10 | Multi-account credential pool with AES-256-GCM encryption & single-flight refresh lock | IMPLEMENTED | `src/server/credentialPool.ts`, `src/components/CredentialPoolView.tsx` | Unit-tested for encryption, secret stripping, ownership isolation, expiry, and 1x refresh lock. |
| PR-11 | Quota reservation, `429` cooldown vs `401` revocation separation | IMPLEMENTED | `src/server/credentialPool.ts` | Verified by unit tests. |
| PR-12 | Automatic rotation strategies (`quota_aware_priority`, `least_recently_used`, `lowest_utilization`, `weighted_round_robin`, `health_based`, `provider_affinity`, `cost_aware`) | IMPLEMENTED | `src/server/credentialPool.ts`, `POST /admin/rotation/simulate` | Priority, LRU, weighted round-robin, health-based, and disconnect exclusion verified by tests. |
| PR-13 | Official CLI credential import (`gemini_cli`, `opencode`) | IMPLEMENTED | `src/server/credentialPool.ts`, `POST /admin/credentials/cli-import` | JSON schema validation verified by unit test. |
| PR-14 | Live external provider smoke tests (Groq, OpenRouter, Anthropic, OpenAI, Ollama, etc.) | BLOCKED | — | Only `GEMINI_API_KEY` is configured in this sandbox; other keys must be added by owner. |

## 5. Open-Source Intelligence & Ecosystem Hub

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| EC-01 | Curated deduplicated Ecosystem Hub catalog (safety-screened) | IMPLEMENTED | `src/server/ecosystemSeed.ts`, `GET /api/ecosystem` | **218 deduplicated resources** across 9 categories (includes FreeAPIHub 2026 list & audited OSS inference repos); piracy/exploit URLs excluded and tested. |
| EC-02 | Member account registration, login, saved bookmarks, stack tags & submission queue | IMPLEMENTED | `server.ts:2924-3160`, `src/components/EcosystemView.tsx` | Isolated `alo_user_` sessions + admin submission approval workflow. |
| EC-03 | Automated scheduled GitHub repo scanner/ingestion worker | MISSING | — | No autonomous cron/worker polling GitHub API in this single-process server. |
| EC-04 | Automated license/SBOM/dependency scanner before install | MISSING | — | Safety screening currently static allow/deny list only. |

## 6. Seven Selected Open-Source Integrations

| ID | Project | Repository | Status | Notes |
| --- | --- | --- | --- | --- |
| OS-01 | Pocket TTS | `kyutai-labs/pocket-tts` | BLOCKED | External Python TTS runtime; not cloned or deployed inside this Node.js container. |
| OS-02 | V2 | `agentnativeinc/v2` | BLOCKED | External video versioning app; requires separate repo checkout & runtime. |
| OS-03 | PhotoCraft | `storytold/photocraft` | BLOCKED | External Rust desktop/native image editor; cannot run in this sandbox. |
| OS-04 | FluidVoice | `altic-dev/FluidVoice` | BLOCKED | macOS desktop dictation app (GPLv3); cannot run on Linux container. |
| OS-05 | Freefall | `walidboulanouar/freefall` | BLOCKED | Desktop computer-control agent requiring explicit OS consent & sandbox. |
| OS-06 | AFFiNE | `toeverything/AFFiNE` | BLOCKED | Separate self-hosted collaborative workspace stack (Postgres/Redis/S3). |
| OS-07 | SignuDoc | `NYLLON-SOFTWARE/SignuDoc` | PARTIAL | Cataloged in Ecosystem Hub (`eco_signudoc`); standalone e-sign service not deployed. |

## 7. ALO AgentOS & Autonomous Coding Agent

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| AG-01 | Multi-agent task orchestration runtime (AgentOS) | MISSING | — | Not built in this standalone gateway control plane. |
| AG-02 | Embedded autonomous coding agent (project workspace, sandboxed terminal, virtual diffs, self-healing loop) | MISSING | — | Requires isolated execution sandbox outside the gateway web process for safety. |
| AG-03 | Web browsing agent tool with SSRF protection | MISSING | — | Not built; SSRF primitives exist in `src/server/security.ts`. |

## 8. Security Hardening

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| SC-01 | AES-256-GCM encryption for stored credentials & pool tokens | IMPLEMENTED | `src/server/security.ts`, `src/server/credentialPool.ts` | Round-trip verified; no decrypted credentials returned to browser. |
| SC-02 | `scrypt` password hashing with constant-time compare | IMPLEMENTED | `src/server/security.ts` | Verified by unit test; used for admin & member accounts. |
| SC-03 | Session isolation (`alo_sess_` admin vs `alo_user_` member) | IMPLEMENTED | `src/server/security.ts` | Verified by unit test and live `401` checks. |
| SC-04 | SSRF validation (blocks `169.254.169.254`, metadata hosts, private external IPs, HTTP external hosts) | IMPLEMENTED | `src/server/security.ts` (`validateProviderBaseUrl`) | Verified across official, custom HTTPS, local, and blocked URLs. |
| SC-05 | Log secret redaction (`sk-alo-ai-`, `sk-`, `AIza`, `Bearer`) | IMPLEMENTED | `src/server/security.ts` (`sanitizeLogMessage`) | Verified by unit test. |
| SC-06 | Security headers & sanitized JSON errors (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS on HTTPS, JSON `400`/`404`/`500`) | IMPLEMENTED | `server.ts` | Verified headers; iframe-safe (no `X-Frame-Options: DENY`). |
| SC-07 | Persistent `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` secret in production | BLOCKED | Env configuration | Uses ephemeral in-memory key when env var is unset; owner must set persistent 32-byte key in production secrets. |
| SC-08 | Distributed rate limiter (Redis/shared store) | PARTIAL | `src/server/security.ts` | In-memory RPM limiter works for single-instance deployment; multi-replica requires Redis. |

## 9. Data, Backups, Reliability & Deployment

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| DB-01 | Atomic JSON persistence (`data/gateway-state.json` via temp file + `renameSync`) | IMPLEMENTED | `src/server/store.ts:549-555` | Writes with mode `0o600`; gracefully migrates missing fields. |
| DB-02 | Backup list, export, snapshot, verify & restore endpoints | IMPLEMENTED | `server.ts:3229-3305` | Protected by `requireAdmin`. |
| DB-03 | Hosted PostgreSQL / relational DB migration layer | MISSING | — | Currently file-backed atomic JSON store; sufficient for single-node gateway, not multi-instance HA. |
| DB-04 | Production bundle build (`vite build` + `esbuild server.ts`) | IMPLEMENTED | `package.json`, `vite.config.ts`, `npm run build` | Code-split `React.lazy` chunks + ESM `import.meta.url` (zero Vite warnings). |
| DB-05 | CI/CD pipeline (`.github/workflows/ci.yml`), `Dockerfile`, `docker-compose.yml` & `.dockerignore` | IMPLEMENTED | `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml` | Multi-stage non-root Node 22 Alpine container + GitHub Actions lint/test/build/secret-scan workflow. |
| DB-06 | Remote Git push to `aminulislamcontent-bit/alo-ai.git` | BLOCKED | Local Git repo created on `arena/alo-ai-production-complete` | No remote credentials configured in sandbox; use AI Studio **GitHub** action or configure remote locally. |
| DB-07 | Production deployment (`api.alolabs.net` DNS/TLS/Cloudflare) | BLOCKED | — | Requires explicit owner approval and production infrastructure access. |

## 10. Verification & Testing

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| TS-01 | TypeScript strict check (`npm run lint` / `tsc --noEmit`) | IMPLEMENTED | Exit code `0` | Zero type errors. |
| TS-02 | Production build (`npm run build`) | IMPLEMENTED | Exit code `0` | `dist/index.html` `1.50 kB`, `dist/assets/index-Dvb3H4aY.js` `708.49 kB`, `dist/server.js` `326.5 kb`. |
| TS-03 | Unit & contract test suite (`npm test`) | IMPLEMENTED | `tests/gateway.test.ts` | **36/36 passing** (0 failed, 0 skipped). |
| TS-04 | Live gateway streaming test (`alo-free`) | IMPLEMENTED | `POST /api/playground/run` | `HTTP 200`, `text/event-stream`, `req_0ccf815e-3d5`, TTFB `4,965 ms`, total `5,280 ms`, `55 in / 24 out` tokens. |
| TS-05 | Live endpoint & security smoke suite (21 checks) | IMPLEMENTED | `http://127.0.0.1:3000` | All `200`/`401`/`400` expectations and headers passed. |
| TS-06 | Automated browser E2E suite (Playwright/Cypress) | MISSING | — | Not installed in `package.json`. |

---

## 11. Requested Multimodal, Grounding, Research, Docs & 3D Extensions

| ID | Requirement | Status | Evidence / Files | Notes & Gaps |
| --- | --- | --- | --- | --- |
| EX-01 | Sort, score & decide (`gemini-decision-2` via Decisions API) | IMPLEMENTED | `src/server/gemini.ts`, `server.ts` (`POST /api/decisions/classify`), `src/components/RoutingView.tsx` | Calibrated `choice`, `noul`, and `score` routing classifier using `apiVersion: 'v1beta'` and `User-Agent: 'aistudio-build'`. |
| EX-02 | Multi-turn Gemini chatbot (`gemini-4-carbon`, `gemini-4-neon`, `gemini-helium`, `gemini-3.5-flash-lite`) | IMPLEMENTED | `src/components/PlaygroundView.tsx`, `src/server/gemini.ts`, `POST /api/chat/turn` | Scrollable thread, conversation history, role presets & system instruction, server-side `ai.interactions.create`. |
| EX-03 | Document & file analysis (`.pdf`, `.docx`, `.xlsx`, `.pptx` via `gemini-helium`) | IMPLEMENTED | `src/components/PlaygroundView.tsx`, `src/server/gemini.ts`, `POST /api/documents/analyze` | Base64 upload (up to 8 MB) with strict MIME allowlist, grounded summary/extraction via `gemini-helium` Interactions API. |
| EX-04 | Google Maps grounding & interactive map UI | BLOCKED | — | Requires Google Maps API setup/key and Maps Grounding integration. |
| EX-05 | Animate images into video (`gemini-omni-1.2-flash`, `16:9`/`9:16`) | MISSING | `server.ts` (`POST /v1/videos` returns honest `501`) | Requires photo upload UI and async Interactions API video generation flow. |
| EX-06 | Autonomous deep web research (`deep-research-preview-04-2026`) | BLOCKED | — | Requires owner paid API key via `paid_model_flow` and async research progress UI. |
| EX-07 | Editable layered SVG/image generation (`gemini-nano-banana-3`) | BLOCKED | — | Requires owner paid API key via `paid_model_flow`, `DOMPurify` SVG sanitization, and layer editor UI. |
| EX-08 | Three.js procedural 3D scenes | MISSING | — | Not added to this API gateway control plane (`three` not installed). |

