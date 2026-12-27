# System Architecture Overview (Stage 1)

## Shape

The gateway is a single Node ≥22 process: an Express 4 API server
(`server.ts`, with logic factored into `src/server/*`) serving both the
JSON API and the built React SPA from `dist/`. State persists to one JSON
file through `src/server/store.ts` (atomic temp-write + fsync + rename,
previous good file kept as `.bak`, corrupt primaries quarantined — never
silently overwritten).

```
Clients ──HTTPS──> Reverse proxy (deployment-owned) ──> Express app
                                                        ├─ /v1/*          inference (API-key auth)
                                                        ├─ /api/*         account, playground, OAuth, docs
                                                        ├─ /admin/*       admin API (session bearer)
                                                        │    ├─ providers/models/keys/credentials
                                                        │    ├─ ecosystem, backup, routing, usage
                                                        │    └─ platform/* (this work)
                                                        └─ /*             SPA + JSON 404 fallbacks
State: gateway-state.json (single file, single instance)
Code workspaces: $ALO_CODE_WORKSPACE_ROOT or <dataDir>/code-workspaces/<id>/
```

## Core modules (`src/server/`)

| Module | Responsibility |
|---|---|
| `store.ts` | State load/save, backfills (`normalizeLoadedState`), seed build, append-only quota hook in `appendRequestLog`, audit append |
| `security.ts` | scrypt password hashing, timing-safe compares, SSRF URL/DNS validation, log redaction, rate buckets |
| `httpClient.ts` | Outbound fetch with timeouts, DNS-rebinding checks, manual redirect revalidation (≤3), auth stripping cross-origin, private/metadata blocking |
| `providers.ts` | Provider executors (OpenAI-compatible, Gemini, Anthropic-shaped), error normalization/classification |
| `gemini.ts` | Gemini SDK adapter with configurable timeout |
| `protocols.ts` | OpenAI ↔ Anthropic message/tool conversions |
| `router.ts` | Alias resolution (`alo-auto` default), policy gates (paid/local/free), capability-kind guard, circuit breakers, concurrency |
| `credentialPool.ts` / `oauthHelpers.ts` | Stored-credential resolution/refresh, OAuth device + PKCE flows |
| `providerPresets.ts` | 49 provider presets for one-click provider creation |
| `ecosystemSeed.ts` | 218-resource ecosystem catalog seed |
| `platform.ts` | Integration/tool registries (evidence-seeded), quota balance math, approval transitions, endpoint probes |
| `jobs.ts` | Durable in-state job queue; handlers: `integration-healthcheck`, `codeagent-verify`, `agentos-run`; drained on enqueue and at boot |
| `agentOs.ts` | Sequential tool-step orchestration with approval gating; fail-fast step semantics; every transition audit-logged |
| `codeAgent.ts` | Restricted workspaces: path containment, size caps, fixed-argv command allowlist (no shell), independent verification evidence |
| `platformRoutes.ts` | `/admin/platform/*` + `/admin/code-agent/*` HTTP surface (admin middleware injected from `server.ts`) |

## Data model additions (additive, backfilled)

`organizations`, `workspaces`, `projects`, `quotaLedger` (signed
`grant|consume|adjustment|refund` entries), `platformJobs`, `approvals`,
`tools`, `agents`, `integrations`, `codeWorkspaces`, `agentRuns`.
Older state files are backfilled in `normalizeLoadedState`; missing
registries are re-seeded from evidence defaults. `ModelRecord.kind`
(optional `ProviderCapabilityKind`) defaults to chat behavior when absent.

## Key flows

**Inference:** API-key auth → alias/policy routing (`router.ts`, paid
fallback never silent, `alo-local` never escalates) → provider execution
with timeouts and circuit breaking → usage accounting (`appendRequestLog`
also appends a signed quota-ledger consumption entry when tokens > 0).

**Quota:** ledger is append-only; balances are computed (`computeQuotaBalances`),
never stored mutably. Admin adjustments are first-class entries with actor
and reason.

**Jobs:** enqueue persists a `queued` job; `kickJobProcessing()` drains up
to 5 jobs per sweep (also once at boot, so restarts resume queued work).
Handlers are fixed kinds — no caller-supplied code.

**AgentOS:** run creation validates tools against the registry (and the
agent's allowed toolset). If any step tool or the agent requires approval,
the run is created `awaiting_approval` with a linked `ApprovalRecord`;
deciding approval queues it into the job system. Steps execute
sequentially and stop at the first failure (later steps `skipped`).

**Code Agent:** workspaces are directories under a single root. Reads/writes
prove path containment on every operation. Commands are a fixed allowlist
(`node --version`, `git init/status/diff`, `npm test/lint/build`) executed
via `execFile` without a shell, time-boxed, output-capped.
`verifyWorkspace` independently re-runs `npm test` + `npm run lint` and
returns raw evidence; the run tool itself is never trusted as verification.

**Integrations:** registry entries carry inspection evidence and start
`inspected` + disabled. Configuring an endpoint changes nothing about
verification status; only a successful live probe (`integration-healthcheck`
job) promotes `inspected → integration_verified`. Desktop-class upstreams
(PhotoCraft, FluidVoice, Freefall) integrate at file/API boundaries only.

## Trust boundaries

1. **Internet ↔ gateway:** API-key auth for `/v1`, admin bearer sessions for
   `/admin`, account sessions for `/api/account/*`; exact-match CORS,
   security headers, JSON 404s, central error sanitization.
2. **Gateway ↔ upstreams:** all egress via `httpClient.ts` (SSRF defenses) or
   provider SDKs with timeouts; secrets stored AES-256-GCM encrypted, never
   returned after creation.
3. **Gateway ↔ Code Agent workspaces:** admin-only, path-contained,
   fixed-argv; workspace `npm` scripts execute workspace code by design —
   that is the feature's purpose, gated by admin auth (direct runs) or
   explicit approval (AgentOS `codeagent.run`).
4. **Gateway ↔ integration workers:** admin-configured endpoints probed via
   the safe fetch client; loopback workers allowed explicitly by hostname
   check, cloud-metadata addresses always blocked.
