# Requirement Completion Matrix (Directive §21)

Statuses: IMPLEMENTED · PARTIAL · MISSING · FAIL · NOT TESTED · BLOCKED.
"Mock-tested" = verified against stubbed/loopback transports; live-provider
verification requires real credentials (owner-authorized) and is marked
NOT TESTED rather than claimed. Priorities: P0 security/data/auth ·
P1 gateway/routing/quota/providers · P2 AgentOS/coding/integrations ·
P3 dashboard/perf/docs-polish. Every PARTIAL/MISSING/NOT TESTED/BLOCKED row
carries a next action.

## §5 Unified AI API Gateway

| ID | Requirement | State | Implementation · Files | Tests · Evidence | Final status · Next action |
|---|---|---|---|---|---|
| GW-01 | Chat completions | IMPLEMENTED | `server.ts` pipeline; `protocols.ts` | 88-test suite; HTTP 401 gating | IMPLEMENTED (live provider NOT TESTED — no creds) |
| GW-02 | Streaming chat (SSE) | IMPLEMENTED | Pipeline streaming + abort propagation | Module/HTTP tests; Playground streams | IMPLEMENTED |
| GW-03 | Non-streaming inference | IMPLEMENTED | `executeUnifiedInference` | gateway tests | IMPLEMENTED |
| GW-04 | Model discovery | IMPLEMENTED | `/v1/models`, `/v1/models/availability` | HTTP tests | IMPLEMENTED |
| GW-05 | Embeddings where supported | IMPLEMENTED | `mediaRoutes.ts` kind=`embeddings` (503 until registered) | media.test loopback pass-through | IMPLEMENTED (idle until a kind=embeddings model is registered) |
| GW-06 | Image generation where supported | IMPLEMENTED | `mediaRoutes.ts` (kinds image-generation/editing; `alo-image`) | media.test | IMPLEMENTED (idle until registered) |
| GW-07 | Audio generation (speech) | IMPLEMENTED | `mediaRoutes.ts` (kinds tts/stt/dictation; `alo-audio`) | media.test byte pass-through | IMPLEMENTED (idle until registered) |
| GW-08 | Audio transcription | PARTIAL | `POST /v1/audio/transcriptions`: dependency-free multipart parser (`src/server/multipart.ts`), 25 MB cap (413), requires API key, forwards `file` bytes byte-for-byte to an enabled `stt` model (`alo-audio` alias or exact model id), replaces `model` with the provider model id, 503 when no eligible `stt` model | `tests/media.test.ts` (forwarding, 400/401/413/503 paths), `tests/multipart.test.ts` (round-trip incl. binary CRLF payloads, boundary validation, byte cap) | Mock upstream verified (107/107). NOT TESTED against a real STT provider (no credentials). Next: onboard a real STT provider (e.g. Groq Whisper preset) under owner-authorized credentials and record live evidence. |
| GW-09 | Video generation where supported | IMPLEMENTED | `mediaRoutes.ts` (kinds video-*; `alo-video`) | media.test 503→registered→200 | IMPLEMENTED (idle until registered) |
| GW-10 | Usage reporting | IMPLEMENTED | `/v1/usage`; quota ledger | platform tests | IMPLEMENTED |
| GW-11 | Health & readiness | IMPLEMENTED | `/health`, `/ready` | HTTP tests assert split semantics | IMPLEMENTED |
| GW-12 | Admin-only management APIs | IMPLEMENTED | `requireAdmin` on `/admin/*` | 401 assertions across suites | IMPLEMENTED |
| GW-13 | Correct HTTP codes / JSON errors / request IDs | IMPLEMENTED | Central error middleware; OpenAI envelopes on media errors; `requestId` on logs | http/media tests | IMPLEMENTED |
| GW-14 | Cancellation & client-disconnect handling | IMPLEMENTED | AbortController threading; 499 path, no circuit/quota penalty | gateway tests | IMPLEMENTED |

## §6 Provider ecosystem (21 named providers)

Common evidence for all rows: preset/template exists, adapter executes via
providers/gemini executors, credential encryption + SSRF validation +
timeout/error normalization shared and tested with stubbed transports.
Live verification per provider = NOT TESTED (needs owner-authorized real
credentials) unless noted. Next action for every PARTIAL row: owner
provisions a key → health check → record evidence → promote.

| ID | Provider | State | Implementation · Files | Final status · Next action |
|---|---|---|---|---|
| PRV-GOOGLE | Google / Gemini (SDK adapter) | PARTIAL | `gemini.ts` adapterType `gemini`; preset `gemini` | PARTIAL — live NOT TESTED; needs `GEMINI_API_KEY` |
| PRV-GEMINI-OAI | Gemini OpenAI-compatible endpoint | PARTIAL | Custom/openai preset can target Google's OpenAI-compatible base | PARTIAL — reachable via custom preset; live NOT TESTED |
| PRV-OPENAI | OpenAI | PARTIAL | preset `openai` (adapterType openai) | PARTIAL — live NOT TESTED |
| PRV-ANTHROPIC | Anthropic | PARTIAL | preset + anthropic protocol path | PARTIAL — live NOT TESTED |
| PRV-OPENROUTER | OpenRouter | PARTIAL | preset + env-key path | PARTIAL — live NOT TESTED |
| PRV-GROQ | Groq | PARTIAL | preset `groq` | PARTIAL — live NOT TESTED |
| PRV-NVIDIA | NVIDIA NIM | PARTIAL | preset `nvidia` | PARTIAL — live NOT TESTED |
| PRV-DEEPSEEK | DeepSeek | PARTIAL | preset `deepseek` | PARTIAL — live NOT TESTED |
| PRV-MISTRAL | Mistral | PARTIAL | preset `mistral` | PARTIAL — live NOT TESTED |
| PRV-XAI | xAI | PARTIAL | preset `xai` | PARTIAL — live NOT TESTED |
| PRV-HF | Hugging Face | PARTIAL | preset `huggingface` (Router) | PARTIAL — live NOT TESTED |
| PRV-CEREBRAS | Cerebras | PARTIAL | preset `cerebras` | PARTIAL — live NOT TESTED |
| PRV-TOGETHER | Together | PARTIAL | preset `together` | PARTIAL — live NOT TESTED |
| PRV-OPENCODE | OpenCode (Zen) | PARTIAL | preset added `fe6b25e` (`opencode`) | NOT TESTED — endpoint template; confirm via health check with real key |
| PRV-9ROUTER | 9Router (self-hosted OpenAI-compatible router) | PARTIAL | Preset `9router` (`adapterType openai`, `isLocal`, base `http://localhost:20128/v1`), verified against upstream public docs (decolua/9router) that it exposes `/v1/chat/completions` and `/v1/models` with Bearer auth | Preset presence + generic OpenAI-compatible path (existing `providers.test`/`gateway.test` coverage); no 9Router-specific test | PARTIAL — preset is an endpoint template: the base URL is the owner's own 9Router host (no fixed public host exists). Live NOT TESTED (requires a running 9Router with connected upstream accounts). Next: run 9Router locally, add it as a provider, run health + one chat call. |
| PRV-OLLAMA | Ollama (local) | PARTIAL | preset + seed provider (`OLLAMA_BASE_URL`) | PARTIAL — needs local Ollama to verify live |
| PRV-VLLM | vLLM (local) | PARTIAL | preset + seed provider (`VLLM_BASE_URL`) | PARTIAL — needs local vLLM |
| PRV-LMSTUDIO | LM Studio | PARTIAL | preset `lmstudio` | PARTIAL — needs local LM Studio |
| PRV-ELEVENLABS | ElevenLabs (dedicated adapter) | PARTIAL | Dedicated adapter `src/server/specialtyAdapters.ts` (provider type `elevenlabs`): `POST /v1/text-to-speech/{voice}` with `xi-api-key`, `output_format` allowlist, voice-id charset validation (no path injection), `GET /v1/models` discovery filtered on `can_do_text_to_speech` (registered as kind `tts`, `paid_hosted`, pending validation), health via `/v1/models`, host allowlist `api.elevenlabs.io`, chat guard | `tests/specialty.test.ts` (speech headers/body/path, voice-injection 400s, no-credential 503, discovery filter, discovery → kind tts, health headers, chat guard, allowlist) | PARTIAL — mock-verified (loopback upstream). Live NOT TESTED (needs owner-authorized ElevenLabs key). Next: one real speech call with a key; confirm `/v1/models` response shape against live API. STT (Scribe) not integrated. |
| PRV-TAVILY | Tavily (search) | PARTIAL | Dedicated adapter (provider type `tavily`, capability kind `search`): `POST /v1/search` → `POST {base}/search` with Bearer auth; request body rebuilt from a field whitelist (client `api_key` and unknown fields are dropped; type and range checks); health reports `unknown` (no free health endpoint, so no credits are spent probing); host allowlist `api.tavily.com`; search kind is never chat- or generic-pass-through-eligible | `tests/specialty.test.ts` (Bearer auth, whitelist/injection, 400 validation, chat ineligibility, honest health, client-disconnect cancels upstream socket — mutation-checked) | PARTIAL — mock-verified. Live NOT TESTED (needs owner-authorized Tavily key). Credit accounting: upstream `usage` is returned to the client but not yet recorded in the quota ledger (tokenAccounting 'unavailable'). |
| PRV-CUSTOM | Custom OpenAI-compatible | IMPLEMENTED | `custom` preset + SSRF-validated baseUrl | IMPLEMENTED (validated end-to-end against loopback upstream in media tests) |

Multi-account per provider: IMPLEMENTED (`ProviderCredentialRecord` pool +
rotation/refresh; `credentialPool.ts`). Credential rotation (encryption
key): PARTIAL — see QUO-ROTATE.

## §7 Intelligent model router

| ID | Requirement | State | Implementation · Files | Tests · Evidence | Final status · Next action |
|---|---|---|---|---|---|
| RT-AUTO | `alo-auto` default route | IMPLEMENTED | `router.ts` + policy default | gateway + media tests (`alo/auto`) | IMPLEMENTED |
| RT-FREE | `alo-free` | IMPLEMENTED | aliasBindings + free gates | gateway tests | IMPLEMENTED |
| RT-CODING | `alo-coding` | IMPLEMENTED | bindings; free-coding tool gate | gateway tests | IMPLEMENTED |
| RT-REASON | `alo-reasoning` | PARTIAL | alias + bindings exist | selection tested; reasoning-capability preference not separately asserted | PARTIAL — add capability-preference test |
| RT-FAST | `alo-fast` | PARTIAL | bindings favor lite models | no latency-based selection evidence | PARTIAL — latency-aware scoring is future work |
| RT-IMAGE | `alo-image` | IMPLEMENTED | capability alias → `/v1/images/generations` | media.test (chat rejection + endpoint) | IMPLEMENTED |
| RT-VIDEO | `alo-video` | IMPLEMENTED | capability alias → `/v1/video/generations` | media.test | IMPLEMENTED |
| RT-AUDIO | `alo-audio` | IMPLEMENTED | capability alias → `/v1/audio/speech` | media.test | IMPLEMENTED |
| RT-LOCAL | `alo-local` never escalates | IMPLEMENTED | router local-only filter | gateway tests | IMPLEMENTED |
| RT-ALLOPS | `alo/*` namespace | IMPLEMENTED | `alo/<name>` → `alo-<name>` resolution; unknown → model_discovery | media.test | IMPLEMENTED |
| RT-CLASSIFY | Task classification | PARTIAL | Decisions classifier endpoint (admin) + policy gates | http tests (gated) | PARTIAL — classifier exists; automatic per-request classification→alias mapping is not wired into inference |
| RT-CAPMATCH | Capability matching | IMPLEMENTED | `isModelCompatibleWithRequest` + kind guard | gateway/media tests | IMPLEMENTED |
| RT-AVAIL | Availability/health-aware selection | IMPLEMENTED | Circuit breakers + health status in scoring gates | gateway tests | IMPLEMENTED |
| RT-ACCT | Account selection | IMPLEMENTED | Credential pool resolution order | platform/module tests | IMPLEMENTED |
| RT-PAID | Free-vs-paid policy (never silent paid) | IMPLEMENTED | `paid_hosted` gates (policy + key) | gateway tests | IMPLEMENTED |
| RT-QUOTA | User/provider quota in routing | PARTIAL | Per-key RPM/daily enforced pre-route; provider quota is policy-note level | http/platform tests | PARTIAL — hard per-provider token caps not enforced (QUO-PERPROV) |
| RT-CTX | Context-window compatibility | IMPLEMENTED | `estimatedInputTokens > contextWindow` rejection | gateway tests | IMPLEMENTED |
| RT-LAT | Latency preferences | PARTIAL | `alo-fast` bindings only | — | PARTIAL — no measured-latency scoring |
| RT-COST | Cost constraints; no misrepresented cost | IMPLEMENTED | `tokenAccounting: provider_reported\|estimated\|unavailable`; estimates labeled | gateway tests | IMPLEMENTED (actual cost only when provider reports it) |
| RT-FALLBACK | Fallback policy | IMPLEMENTED | Ordered candidates + fallbackAttempts recorded; no mid-stream fallback | gateway tests | IMPLEMENTED |
| RT-RETRY | Retry policy | PARTIAL | Candidate fallback; job attempts bounded | jobs tests | PARTIAL — no same-provider retry loop (deliberate: avoids duplicate billing) |
| RT-CBREAK | Circuit breakers | IMPLEMENTED | Per-provider breaker + cooldowns | gateway tests | IMPLEMENTED |
| RT-CONC | Concurrency limits | IMPLEMENTED | Per-provider active-concurrency tracker | gateway tests | IMPLEMENTED |
| RT-DECISION | Auditable decision record | IMPLEMENTED | RequestLogRecord: requestId, key, route, provider, model, reason, latency, tokens, cost, status | platform tests | IMPLEMENTED |

## §8 Multi-account, quota & usage engine

| ID | Requirement | State | Implementation · Files | Tests · Evidence | Final status · Next action |
|---|---|---|---|---|---|
| QUO-MULTI | Multiple accounts per provider | IMPLEMENTED | `credentialPool.ts` | module tests | IMPLEMENTED |
| QUO-ENC | Encrypted credentials | IMPLEMENTED | AES-256-GCM (`security.ts`) | module tests | IMPLEMENTED |
| QUO-HEALTH | Account health | IMPLEMENTED | Health status + validation runs | http tests | IMPLEMENTED |
| QUO-ROTATE | Credential rotation | PARTIAL | OAuth refresh + credential replace flows | module tests | PARTIAL — encryption-key rotation tooling missing (see ALO_AI_SECURITY_BASELINE) |
| QUO-TRACK | Quota tracking (ledger) | IMPLEMENTED | Append-only signed entries; computed balances | platform tests | IMPLEMENTED |
| QUO-PERUSER | Per-user (per-key) quotas | IMPLEMENTED | RPM + daily token limit per key | http tests | IMPLEMENTED |
| QUO-PERROUTE | Per-route quotas | PARTIAL | Ledger/logs sliceable by alias+model | platform tests | PARTIAL — no per-route cap configuration |
| QUO-PERPROV | Per-provider quotas | PARTIAL | Provider quota notes/health | — | PARTIAL — no hard per-provider token budget enforcement |
| QUO-DAILY | Daily limits | IMPLEMENTED | Daily token window per key | gateway tests | IMPLEMENTED |
| QUO-MONTHLY | Monthly limits | PARTIAL | — | — | PARTIAL — monthly window not configurable; add with QUO-PERROUTE work |
| QUO-REQ | Request limits | IMPLEMENTED | RPM buckets (capped+swept) | http tests | IMPLEMENTED |
| QUO-TOK | Token limits | IMPLEMENTED | Daily token accounting | platform tests | IMPLEMENTED |
| QUO-COST | Cost budgets | PARTIAL | Estimated costs tracked/labeled | gateway tests | PARTIAL — budgets are advisory estimates, not hard stops |
| QUO-CONC | Concurrency limits | IMPLEMENTED | Per-provider concurrency | gateway tests | IMPLEMENTED |
| QUO-COOL | Cooldowns | IMPLEMENTED | Circuit-breaker cooldowns | gateway tests | IMPLEMENTED |
| QUO-HIST | Usage history | IMPLEMENTED | Request logs (1k window) + ledger (5k) | platform tests | IMPLEMENTED (bounded windows — F-22) |
| QUO-ADJUST | Admin adjustments | IMPLEMENTED | `POST /admin/platform/quota/adjust` | platform HTTP tests | IMPLEMENTED |
| QUO-RESET | Reset policies | PARTIAL | Daily window rollover | gateway tests | PARTIAL — no manual reset endpoint |
| QUO-ABUSE | Abuse prevention (double-charge, leakage, overspend races, retry amplification, fallback misaccounting, cancelled-charge) | IMPLEMENTED | Single-process serialized state ops; ledger written once per completed token-bearing request; 499 path charges nothing; bounded retries | platform/gateway tests | IMPLEMENTED within single-instance design (see QUO-ATOMIC) |
| QUO-ATOMIC | Atomic/concurrent-safe quota | PARTIAL | Synchronous in-process mutations; atomic file writes | store tests | PARTIAL — cross-process atomicity needs PG/Redis (F-15 decision) |

## §9 Security foundation — see SECURITY_FINDINGS.md / REMEDIATION_REGISTER.md

| ID | Requirement | State | Final status |
|---|---|---|---|
| SEC-AUTHN | Admin/API-key/account auth, brute-force, bootstrap, timing-safety, logout, expiry | IMPLEMENTED | IMPLEMENTED (F-01/F-03/F-10 fixed; logout tested) |
| SEC-ENC | Encryption + fail-fast + no plaintext leakage | IMPLEMENTED (rotation PARTIAL) | PARTIAL — key-rotation tooling absent |
| SEC-NET | SSRF/IPv6/mapped/DNS-rebinding/redirects/embedded-creds/timeouts | IMPLEMENTED | IMPLEMENTED (F-08; classification tests) |
| SEC-WEB | CORS/CSP/HSTS/nosniff/clickjacking/size-limits/JSON-errors/rate-limits/validation | IMPLEMENTED | IMPLEMENTED (F-05/F-06/F-07; 413 tested) |
| SEC-APP | Traversal/command/XSS/IDOR/upload/ZIP/deps/secrets/audit-tamper | IMPLEMENTED (scoped) | IMPLEMENTED for existing surfaces; SQLi/ZIP N/A (no such components) |
| SEC-DOCS | Baseline + threat model + remediation register | IMPLEMENTED | IMPLEMENTED (`docs/security/`) |

## §10 Reliability & data integrity

| ID | Requirement | State | Final status · Next action |
|---|---|---|---|
| REL-ERR | Centralized errors + async protection | IMPLEMENTED | IMPLEMENTED |
| REL-REQID | Request correlation IDs | IMPLEMENTED | IMPLEMENTED |
| REL-GRACEFUL | Graceful shutdown | IMPLEMENTED | IMPLEMENTED (SIGTERM smoke) |
| REL-CANCEL | Cancellation propagation | IMPLEMENTED | IMPLEMENTED |
| REL-TIMEOUT | Upstream timeouts everywhere | IMPLEMENTED | IMPLEMENTED (Gemini 120 s default; safe client 30 s; media 60 s) |
| REL-STREAM | Streaming cleanup on disconnect/error | IMPLEMENTED | IMPLEMENTED |
| REL-CONC | Concurrency control | IMPLEMENTED | IMPLEMENTED |
| REL-CBREAK | Circuit breakers | IMPLEMENTED | IMPLEMENTED |
| REL-RETRY | Retry limits | PARTIAL | PARTIAL — job attempts bounded (≤3 recovery), candidate fallback; no same-provider retries (RT-RETRY) |
| REL-ATOMIC | Atomic persistence | IMPLEMENTED | IMPLEMENTED (temp+fsync+rename) |
| REL-BACKUP | Backup recovery | IMPLEMENTED | IMPLEMENTED (`.bak` + quarantine; tested) |
| REL-SCHEMA | Schema validation (state + restore) | IMPLEMENTED | IMPLEMENTED (load guards/backfills; Zod restore) |
| REL-PG | PostgreSQL/Redis evaluation | IMPLEMENTED (decision documented) | IMPLEMENTED as evaluation — deferral with triggers in ARCHITECTURE_MAP; migration itself BLOCKED on owner approval + HA requirement |

## §11 Open-source integration program

Common: source+license reviewed, contract defined, gateway-side registry +
probe implemented and tested. Runtime verification blocked by sandbox
toolchains/GUIs/accounts — tracked per row. Full evidence:
`docs/integrations/inspections.md`.

| ID | Project → Target | State | Final status · Next action |
|---|---|---|---|
| INT-TTS | Pocket TTS → Voice Studio | PARTIAL | PARTIAL — PyPI wheel proven; live worker BLOCKED in sandbox (torch CPU index egress). Next: install on worker host → probe → promote |
| INT-V2 | V2 → Video Factory | PARTIAL | PARTIAL — CLI contract from source; needs Go+ffmpeg host; then allowlist v2 verbs |
| INT-PHOTO | PhotoCraft → Image Studio | PARTIAL | PARTIAL — file-handoff contract; needs desktop install to verify |
| INT-FLUID | FluidVoice → Desktop Dictation | PARTIAL | PARTIAL — GPL boundary respected; needs macOS device |
| INT-FREE | Freefall → Computer Agent | PARTIAL | PARTIAL — OpenAI-compatible endpoint contract; needs desktop install |
| INT-AFFINE | AFFiNE → Knowledge Workspace | BLOCKED | BLOCKED for embedding (non-SPDX license) pending owner license review; API-boundary only until then |
| INT-SIGN | SignuDoc → E-Sign | BLOCKED | BLOCKED — external-account deployment needs owner approval; self-host path documented |

## §12 ALO AgentOS

| ID | Requirement | State | Final status · Next action |
|---|---|---|---|
| AOS-REG | Agent registry + creation/config/lifecycle | IMPLEMENTED | IMPLEMENTED (agents CRUD + status) |
| AOS-PERM | Agent permissions (tool allowlist) | IMPLEMENTED | IMPLEMENTED (`toolIds` enforcement) |
| AOS-TOOLREG | Tool registry + permissions | IMPLEMENTED | IMPLEMENTED (builtin/http/mcp, approval flags, test endpoint) |
| AOS-A2A | Agent-to-agent communication | IMPLEMENTED | IMPLEMENTED (`agentos.delegate`, depth-bounded) |
| AOS-PLAN | Task planning | PARTIAL | PARTIAL — caller-declared steps; no LLM planner (by design, deterministic) |
| AOS-EXEC | Task execution | IMPLEMENTED | IMPLEMENTED (sequential, fail-fast) |
| AOS-SCHED | Task scheduling | IMPLEMENTED | IMPLEMENTED (job `scheduledAt`) |
| AOS-JOBS | Background jobs | IMPLEMENTED | IMPLEMENTED (durable queue + recovery) |
| AOS-MEM | Memory/context management | PARTIAL | PARTIAL — run/step records persist context; no long-term memory store |
| AOS-HIST | Execution history | IMPLEMENTED | IMPLEMENTED (runs API + audit) |
| AOS-USAGE | Usage tracking | PARTIAL | PARTIAL — job/run records + ledger for inference; per-run token budgets not enforced |
| AOS-APPROVE | Approval workflows | IMPLEMENTED | IMPLEMENTED (gating + terminal decisions) |
| AOS-RECOVER | Failure recovery | PARTIAL | PARTIAL — job requeue after restart; no automatic step retry |
| AOS-HEALTH | Agent health/observability | PARTIAL | PARTIAL — runs/jobs/metrics visibility; no per-agent health probe |
| AOS-TIME | Max execution time | IMPLEMENTED | IMPLEMENTED (`maxRuntimeMs`, agent-configurable) |
| AOS-TCALLS | Max tool calls | IMPLEMENTED | IMPLEMENTED (≤20 steps/run) |
| AOS-TTOK | Max token usage | PARTIAL | PARTIAL — recorded, not capped per run |
| AOS-CONC | Max concurrent jobs | PARTIAL | PARTIAL — sweep cap 5, single worker (documented) |
| AOS-CANCEL | Cancellation | IMPLEMENTED | IMPLEMENTED (endpoint + cooperative flag) |
| AOS-RETRYLIM | Retry limits | IMPLEMENTED | IMPLEMENTED (recovery attempts ≤3) |
| AOS-ESC | No permission self-escalation | IMPLEMENTED | IMPLEMENTED (registry-side flags; agents cannot approve) |

## §13 Autonomous Coding Agent

| ID | Workflow step | State | Final status · Next action |
|---|---|---|---|
| COD-RECEIVE | Receive task | IMPLEMENTED | Run creation (task text persisted) |
| COD-INSPECT | Inspect repository | IMPLEMENTED | File list/read + git-status in workspace |
| COD-PLAN | Implementation plan | PARTIAL | PARTIAL — deterministic evidence trail; no LLM-generated plan artifact |
| COD-FILES | Identify affected files | PARTIAL | PARTIAL — via git status/diff after changes |
| COD-RISK | Risk evaluation | PARTIAL | PARTIAL — approval gate on consequential tools |
| COD-ISO | Isolated workspace/branch | IMPLEMENTED | IMPLEMENTED (contained dirs; git-init available) |
| COD-IMPL | Implement changes | IMPLEMENTED | IMPLEMENTED (workspace.write + AgentOS steps) |
| COD-TEST | Run tests | IMPLEMENTED | IMPLEMENTED (allowlisted npm-test) |
| COD-DIFF | Review diff | IMPLEMENTED | IMPLEMENTED (git-diff allowlisted) |
| COD-REGRESS | Detect regressions | IMPLEMENTED | IMPLEMENTED (independent verify re-run) |
| COD-SECCHK | Security checks | PARTIAL | PARTIAL — lint only; no vuln/secret scanning of workspace diffs yet |
| COD-EVIDENCE | Generate evidence | IMPLEMENTED | IMPLEMENTED (structured run/verify evidence) |
| COD-REPORT | Review report | IMPLEMENTED | IMPLEMENTED (run records + verify evidence + audit) |
| COD-APPROVE | Approval where required | IMPLEMENTED | IMPLEMENTED (`codeagent.run` gated) |
| COD-GH | GitHub repo/issue/PR workflows | PARTIAL | PARTIAL — git CLI inside workspace works; **PR creation NOT IMPLEMENTED** (needs owner-scoped token plumbing) |
| COD-BROWSER | Browser automation | MISSING | MISSING — deliberately excluded (unrestricted network/browser is against §13 security requirements until a scoped design is approved) |
| COD-SANDBOX | Sandboxed terminal | IMPLEMENTED | IMPLEMENTED (fixed argv, no shell, timeouts, caps) |
| COD-AUDIT | Task-level audit log | IMPLEMENTED | IMPLEMENTED (audit events per action) |

## §14 Control Center (28 sections)

All IMPLEMENTED against live endpoints (no mock data; admin-gated views
prompt for auth): Overview (existing) · AI Gateway + Free/Paid Routes
(`GatewayView`) · Providers · Provider Accounts (Credential Pool) · Models ·
Model Routing · API Keys · Users and Access (User Portal + Auth Center) ·
Quotas (`PlatformView`) · Usage and Costs (LogsView + Metrics) · Inference
Logs · Streaming Monitor (`StreamingMonitorView`) · AgentOS + Coding Agent
(`PlatformView`) · Open-Source Integrations (`PlatformView` + surface
views) · Voice · Video · Image Studio · Knowledge Workspace · Document
Signing (`MediaSurfaceView` ×5) · Security Center (`SecurityCenterView`) ·
Audit Events (LogsView audit tab) · System Health (`SystemHealthView`) ·
Background Jobs (`PlatformView`) · Configuration (`ConfigurationView`) ·
Documentation (DocsView) · Approval Queue (`ApprovalsQueueView`).
Frontend DOM tests: PARTIAL (TST-FE) — `tests/dom/ui.test.tsx` (13 jsdom tests, run by `npm test`) cover the admin login/claim modal and the Security Center alerts panel (unauthorized, loading, error, empty, populated, evaluate success and failure). Other views are NOT covered by DOM tests. Gate H evidence is build + contract tests + DOM tests for the listed components.

## §15 Observability · §16 Performance

| ID | Requirement | State | Final status · Next action |
|---|---|---|---|
| OBS-LOG | Structured logs | IMPLEMENTED | IMPLEMENTED (request logs + audit; redacted) |
| OBS-CORR | Request correlation | IMPLEMENTED | IMPLEMENTED (requestId) |
| OBS-HLTH | Provider/model/gateway/agent health | PARTIAL | PARTIAL — gateway + provider health endpoints; per-agent health is runs-based |
| OBS-QMET | Queue metrics | IMPLEMENTED | IMPLEMENTED (`/admin/platform/metrics`) |
| OBS-LAT | Latency metrics | IMPLEMENTED | IMPLEMENTED (avg/p95 over bounded window) |
| OBS-ERR | Error rates | IMPLEMENTED | IMPLEMENTED (errorRate + status classes) |
| OBS-USE | Usage metrics | IMPLEMENTED | IMPLEMENTED |
| OBS-RES | Resource monitoring | PARTIAL | PARTIAL — no CPU/memory endpoint (process-level only via host) |
| OBS-AUDIT | Audit events | IMPLEMENTED | IMPLEMENTED |
| OBS-ALERT | Alert conditions | PARTIAL | Alert engine `src/server/alerts.ts` + pure rules `src/server/alertRules.ts` + bounded signal counters `src/server/signals.ts`; 10 categories with validated thresholds/windows/severities; dedupe (one event per fingerprint), 30-min reminder cooldown, resolve-on-clear, audited open/resolve/rule changes, 200-event history that never drops firing alerts; delivery abstraction (`AlertChannel`) with HTTPS webhook (`ALO_ALERT_WEBHOOK_URL`, SSRF-safe client, no secrets); admin API `GET/PUT /admin/alerts*`; periodic evaluation (`ALO_ALERT_EVAL_INTERVAL_SECONDS`, default 60, cleared on shutdown) | `tests/alerts.test.ts` (21 tests: each rule, MIN_SAMPLE, windows, 503/499 exclusion, circuit breaker, per-key rate-limit abuse, quota, agent/job failure windows, storage failure via real save failure, dedupe/cooldown/resolve, failing channel, history trim, webhook https-only, admin auth, rule validation, failed-login audit without password, no secret exposure) | PARTIAL — `gateway_downtime` is NOT evaluated in-process by design (external probe recipe in docs/operations/ALERTING.md; not yet deployed). Signal counters are process-local (single-instance). Live webhook delivery NOT TESTED (no receiver). No paid pager integration (needs owner approval). Control Center panel added to `SecurityCenterView` (`src/components/AlertsPanel.tsx`): Refresh and Evaluate-now call `GET /admin/alerts` and `POST /admin/alerts/evaluate`; the sign-in button opens the real admin modal; rule editing is API-only (`PUT /admin/alerts/rules`) and is stated as such in the panel. DOM tests: `tests/dom/ui.test.tsx`. |
| PRF-LIMITS | Limits & backpressure | IMPLEMENTED | IMPLEMENTED (concurrency, RPM, bounded windows/caps) |
| PRF-CANCEL | Cancellation/resource cleanup | IMPLEMENTED | IMPLEMENTED (tested) |
| PRF-SINGLE | Single-instance limits documented | IMPLEMENTED | IMPLEMENTED (README + ARCHITECTURE_MAP) |
| PRF-LOAD | Throughput/load evaluation | NOT TESTED | NOT TESTED — no load test performed; do not claim scale figures |

## §17 API documentation

| ID | Requirement | State |
|---|---|---|
| API-OPENAPI | OpenAPI specification | IMPLEMENTED (`docs/api/openapi.yaml`, 41 paths — all cross-checked in code) |
| API-GUIDES | Auth/streaming/error/rate-limit/quota/SDK/dev/deploy/troubleshooting guides | IMPLEMENTED (`docs/api/guides.md` + README runbook) |
| API-PROVIDER | Provider integration guide | IMPLEMENTED (guides.md §) |
| API-ROUTING | Model routing guide | IMPLEMENTED (guides.md §) |
| API-INTEG | Per-integration guides ×7 | IMPLEMENTED (`docs/integrations/inspections.md` + surface contracts) |
| API-SYNC | Docs match implementation; no dead env vars | IMPLEMENTED (env extraction-diff; path cross-check) |

## §18 Testing · §19 CI/CD · §20 Data governance

| ID | Requirement | State | Final status · Next action |
|---|---|---|---|
| TST-UNIT | Unit tests (services/router/auth/validation/quota/persistence/errors/security) | IMPLEMENTED | IMPLEMENTED (28 gateway + 14 module + pure platform units) |
| TST-INT | Integration tests (auth/admin/routing/fallback/streaming/cancel/quota/rotation/recovery/config/rate-limit/audit) | IMPLEMENTED | IMPLEMENTED (12 HTTP + 17 platform + 7 media + 6 agentos2) |
| TST-SEC | Security tests (unauthz, privesc gating, brute force, CORS, SSRF/DNS/redirect, IPv6, leakage, size, malformed, traversal, injection, sessions) | IMPLEMENTED | IMPLEMENTED (security.test.ts + modules/http/platform coverage) |
| TST-FE | Frontend tests (login/dashboard/providers/models/routing/playground/streaming/errors/responsive/a11y/states/permissions) | PARTIAL | PARTIAL — jsdom 31.3.0 harness (`tests/dom/setup.ts`, `tests/dom/helpers.tsx`) with 13 passing tests for AdminAuthModal (closed, sign-in, wrong password, token stays in memory, claim validation, close) and AlertsPanel (unauthorized, loading, error, empty, populated, evaluate success/failure). Not covered: dashboard, providers, models, routing, playground, streaming, responsive, a11y. Next: extend to those views. F-18 stays open. |
| TST-E2E | End-to-end user→provider workflows | PARTIAL | PARTIAL — full flows proven against loopback/stub upstreams; real-provider e2e NOT TESTED (credentials) |
| TST-PROD | Production-mode tests (clean install/TS/lint/tests/build/start/headers/SPA/errors/graceful) | IMPLEMENTED | IMPLEMENTED (check + smoke evidence) |
| TST-DOCKER | Docker tested when available | NOT TESTED | NOT TESTED — no daemon in sandbox; CI/owner build required (F-19) |
| CI-PIPELINE | ci install/lockfile/types/lint/tests/security/build/artifacts | IMPLEMENTED | IMPLEMENTED (`.github/workflows/ci.yml` incl. audit + artifact steps added this change; green run to be observed on PR) |
| CI-NODE | Node version declared | IMPLEMENTED | IMPLEMENTED (engines ≥22, .nvmrc/.node-version, setup-node 22) |
| CI-START | Production start runs built server | IMPLEMENTED | IMPLEMENTED (`node dist/server.js`; smoke-verified) |
| CI-DOCKER | Dockerfile/.dockerignore/env/health/graceful + deploy/backup/rollback docs | IMPLEMENTED (docs) / NOT TESTED (build) | PARTIAL — see TST-DOCKER |
| DAT-ENV | Env audit + contract | IMPLEMENTED | IMPLEMENTED (`ENVIRONMENT_CONTRACT.md`; extraction-diff clean) |
| DAT-STARTUP | Startup config validation | IMPLEMENTED | IMPLEMENTED (prod encryption fail-fast; `/ready` semantics) |
| DAT-SCHEMA | Persisted-state + restore schema validation | IMPLEMENTED | IMPLEMENTED |
| DAT-COMPAT | Backward compatibility | IMPLEMENTED | IMPLEMENTED (additive-only schema + backfills this program) |

## Gates (§23) — honest roll-up

A PASSED · B Security: verified except F-18 (PARTIAL: DOM harness for login and alerts only) and F-19 (Docker, NOT TESTED) open (not PASSED) · C Gateway: PASSED for implemented surface; transcription (GW-08) implemented and mock-verified, live STT NOT TESTED · D Providers/Routing: PARTIAL (live providers NOT TESTED) · E AgentOS: PARTIAL (AOS-MEM/USAGE/RECOVER/HEALTH/TTOK/CONC partials) · F Coding Agent: PARTIAL (plan/PR/browser/security-scan gaps) · G Integrations: PARTIAL (2 BLOCKED, rest runtime-unverified) · H Control Center: PARTIAL (DOM tests cover login and alerts panel only) · I Reliability: PASSED within single-instance scope (limits documented) · J Release: PARTIAL (Docker unverified; deploy APPROVAL REQUIRED).

## Addendum — Master Directive (2026-12-27, commits 7e85c3d, 27f0e4b, ddb9ed8)

| ID | Item | Status | Evidence |
|---|---|---|---|
| GW-ROT | Pool token reaches executors; intra-provider rotation on 401/403/429/quota | IMPLEMENTED | rotationAndVision.test.ts (real local upstream: token-A 401 → token-B serves same request) |
| GW-ROT2 | Router accepts pool-managed providers | IMPLEMENTED | router credential check + rotation test |
| GW-DISC | Client-disconnect aborts upstream | IMPLEMENTED (bugfix: res.on('close')) | disconnect test in rotationAndVision.test.ts |
| GW-ALIAS | `alo-vision` vision-only alias | IMPLEMENTED | alias union + router gate + test |
| GW-KEYROT | Encryption-key rotation endpoint | IMPLEMENTED | /admin/security/rotate-encryption-key + test (old key no longer decrypts) |
| GW-FINISH | finish-connect (health+discover+register) + UI | IMPLEMENTED | endpoint + ProvidersView button + test |
| GW-P0 | P0 endpoint auth + public-catalog leak stripping | IMPLEMENTED | p0Security.test.ts (100→101 tests) |
| OPS-CLI | `./alo-gateway` setup/start/stop/backup/restore/doctor/audit/production-check | IMPLEMENTED (validated live ×2) | setup phases 1-9 executed; backup/restore checksum-verified |
| DB-PG | PostgreSQL/Redis | DOCUMENTED DECISION (not implemented) | Single-instance JSON store; triggers + path in IMPLEMENTATION_PLAN §DB |
| PV-LIVE | Live provider inference verification | NOT TESTED (needs operator credentials) | Mocked-upstream HTTP tests only; see ALO_AI_GATEWAY_PROVIDER_VERIFICATION.md |

Suite now: 101/101 tests, strict tsc clean, production build green.

## Addendum — automated rotation program (2026-12-27, commit `cb9aacd`)

Independent review + fixes + Control Center UI. Full evidence:
`docs/reports/ROTATION_ACCEPTANCE_REPORT.md`; design:
`docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md`. Feature flag
`ALO_ROTATION_LOOP_ENABLED` remains **default OFF**. No live provider was
contacted; staging verification is NOT TESTED (no credentials/authorization).

| ID | Item | State | Evidence | Final status · Next action |
|---|---|---|---|---|
| ROT-LOOP | Automated free-endpoint rotation loop (agentic health checks) | IMPLEMENTED | `rotationLoop.ts`, `healthAgent.ts`; 25 loop/agent tests; integration start/stop/autostart | IMPLEMENTED (mock-verified). Live provider health NOT TESTED. |
| ROT-POLICY | Reason-code classification, Retry-After/backoff, six health decisions | IMPLEMENTED | `rotationPolicy.ts`; 35 tests incl. full reason-code × decision matrix and all-actions coverage | IMPLEMENTED |
| ROT-GUARD | Per-account RPM window + atomic daily-quota reservations | IMPLEMENTED (single process) | `accountGuard.ts`; committed-usage getter and hold-until-commit fixes (§3.1/3.2 of acceptance report); 10 guard tests + burst test | IMPLEMENTED within single-instance scope; cluster-wide atomicity depends on DB-PG |
| ROT-STORE | Rotation persistence, recovery and guard telemetry | IMPLEMENTED | additive `rotation` store section; `rotationRecovery.test.ts` (corrupt primary → backup restores events/summary); snapshot exposes RPM/reserved fields | IMPLEMENTED |
| ROT-API | Rotation control plane (`/api/gateway/rotation/*`) | IMPLEMENTED | 7 routes behind `requireAdminOrSession`; 8 integration tests (401 sweep, ALO-key rejection, session cookie, audit entries, no-secret scan) | IMPLEMENTED |
| ROT-UI | Control Center rotation panel | IMPLEMENTED (markup-verified) | `RotationControlCenter.tsx` mounted in Observability → Rotation Control; 4 SSR tests assert controls, telemetry, strategy, no credential previews | IMPLEMENTED; browser DOM/E2E harness still absent (F-18) |
| QUO-HEALTH | Account health | IMPLEMENTED (continuous, flag-gated) | agentic sweep + rotation events; scheduled probes no longer flood the admin audit log | IMPLEMENTED; live probes NOT TESTED |
| QUO-PERPROV | Hard per-provider/account token budget | PARTIAL → improved | daily account token quota now enforced with RPM + in-flight reservations; monthly and per-route caps remain open | PARTIAL — add monthly/route caps |
| QUO-ATOMIC | Atomic/concurrent-safe quota | PARTIAL (unchanged scope, stronger ordering) | reservation ordering + live committed usage; store transactions serialized per process | PARTIAL — cross-process atomicity needs PG/Redis (F-15/DB-PG) |
| RT-RETRY | Retry policy | PARTIAL (deliberate) | one attempt per candidate; no same-provider retry loop | PARTIAL — unchanged |
| RT-AVAIL | Availability/health-aware account selection | IMPLEMENTED | strategies `health_based`/`free_first`/`quota_aware_priority` + guard filters; candidate tests | IMPLEMENTED (mock-verified) |
| SEC-AUDIT | Administrative action auditing | IMPLEMENTED | `rotation.sweep/loop_start/loop_stop` audition asserted; unattended probes excluded by design | IMPLEMENTED |
| SEC-CSRF | CSRF defence on admin actions | PARTIAL | `HttpOnly; SameSite=Strict` session cookie asserted; no CSRF token/Origin allowlist | PARTIAL — add token/Origin allowlist before multi-subdomain deployment |
| OPS-MULTI | Multi-process/cluster rotation | PARTIAL | no cross-process election; JSON store is single-process (documented) | PARTIAL — one replica per data dir or shared store |
| TST-ROT | Rotation test evidence | IMPLEMENTED | 338 unit (334 pass, 4 todo, 0 fail) · 95/95 integration · lint/architecture/build/coverage green | IMPLEMENTED |
| PV-LIVE | Live provider/staging verification | NOT TESTED | no real credentials or authorized staging supplied | NOT TESTED — owner must provision staging + keys |

Gate impact (honest): rotation surface PASSED for the mock-verified implemented
scope; security PASSED with SEC-CSRF as an accepted residual; reliability PASSED
within single-instance scope; live providers, staging, browser E2E and cluster
deployment remain NOT TESTED/BLOCKED. The program is **not** complete.

## Addendum — reliability, CSRF, DOM harness (2026-12-27, same feature branch)

Follow-up to the rotation program; code is committed on branch
`arena/4a75b131-alo-api-free`. Evidence: `docs/reports/ROTATION_ACCEPTANCE_REPORT.md` §11,
`docs/operations/SCALABILITY.md`.

| ID | Item | Previous | Now | Evidence |
|---|---|---|---|---|
| OPS-MULTI | Multi-process safety of guards/quota/scheduler | PARTIAL (single process) | **PARTIAL — cross-process correct on one host/data dir** | `tests/integration/multiProcess.test.ts` 6/6 with independent OS processes; file locks + durable guards + tick lease. HTTP tier still one writer per store. |
| SEC-CSRF | CSRF on admin mutations | PARTIAL (SameSite only) | **IMPLEMENTED** | double-submit session-bound token + Origin/Referer policy; rejection and success tests: `adminCsrf.test.ts` 8, `csrf.test.ts` 7, `csrfFetch.dom.test.ts` 2 |
| ROT-UI | Control Center rotation panel | IMPLEMENTED (markup-verified) | **IMPLEMENTED (DOM-verified)** | `rotationControl.dom.test.ts` 7/7 (jsdom): actions, state, error surfacing |
| NAV-15 | All 15 admin sections reachable | UNVERIFIED | **DOM-VERIFIED** | `gatewayHub.dom.test.ts` 2/2 |
| TST-ROT | Test evidence | 338 unit / 95 integration | **380 unit (376 pass, 4 todo) / 108 integration / coverage gate green** | §11.4 |
| E2E-BROWSER | Real-browser E2E (Playwright/Chromium) | NOT TESTED | **NOT TESTED** | DOM harness is jsdom; no browser binary or CI browser run |

Residuals: shared-DB HTTP scaling, monthly/per-route quota caps,
same-provider retry, live provider/staging verification, real-browser E2E.
