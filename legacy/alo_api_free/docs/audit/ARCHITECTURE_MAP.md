# Architecture Map (Directive §4)

## Target components → current implementation mapping

| # | Target component | Implementation | Boundary notes |
|---|---|---|---|
| 1 | Control Center | React SPA (`src/App.tsx` + 15 view modules), 23 nav sections | Browser ↔ API only; tokens in memory |
| 2 | Unified AI API Gateway | `server.ts` `/v1/*` + `mediaRoutes.ts` capability endpoints | API-key auth; OpenAI error envelopes |
| 3 | Intelligent Model Router | `src/server/router.ts` | Pure selection over state; explainable rejections |
| 4 | Provider & Account Management | `providers.ts`, `credentialPool.ts`, `providerPresets.ts` (50 presets) | Admin API; multiple credentials per provider |
| 5 | Credential & Secret Management | `credentialPool.ts` + `security.ts` AES-256-GCM | Secrets never returned after creation |
| 6 | Quota/Budget/Usage Engine | `store.ts` ledger hook + `platform.ts` balances + `/admin/platform/quota` | Append-only; computed balances |
| 7 | Streaming & Inference Engine | `server.ts` pipeline (`executeUnifiedInference`) | SSE; no mid-stream fallback; disconnect abort |
| 8 | OSS Integration Registry | `platform.ts` records + probe jobs + surface views | Evidence-based status promotion |
| 9 | ALO AgentOS | `agentOs.ts` + jobs + approvals + registries | Admin-only; approval-gated consequential tools |
| 10 | Autonomous Coding Agent | `codeAgent.ts` restricted workspaces | No shell; fixed argv; contained FS |
| 11 | Security & Governance | `security.ts`, `httpClient.ts`, approval engine, audit log | See SECURITY_FINDINGS.md |
| 12 | Observability & Audit | Request logs, audit events, `/admin/platform/metrics`, `/health` + `/ready` | Bounded windows; no unbounded queries |
| 13 | Approval & Policy Engine | `ApprovalRecord` state machine + routing policy gates | Terminal decisions; free/paid policy in router |
| 14 | Application Integration Layer | Capability endpoints + ecosystem catalog + surface contracts | External apps stay external |
| 15 | Documentation & Dev Platform | `docs/` record set, `docs/api/openapi.yaml`, `/api/docs/*` | Generated from implementation, kept in sync by tests |

Explicitly **not** one process: upstream providers, Pocket TTS/V2 workers,
desktop apps (PhotoCraft/FluidVoice/Freefall), AFFiNE, and SignuDoc are
separate runtimes joined by the HTTP/CLI/file contracts in `platform.ts`.

## Service contracts

| Interface | Producer → Consumer | Contract |
|---|---|---|
| Browser ↔ Gateway API | SPA → Express | JSON REST; `Authorization: Bearer` (admin/user) or `sk-alo-ai-…` keys; 60 s client timeout; admin token memory-only |
| Clients ↔ Inference API | Any OpenAI client → `/v1/*` | OpenAI-compatible bodies/errors; SSE streaming; `alo-auto` default alias; capability kinds gated (503/501 honest) |
| Gateway ↔ Providers | `providers.ts`/`gemini.ts`/`mediaRoutes.ts` → upstream baseUrls | Via `httpClient.ts` (timeout, DNS, redirect, auth-strip) or SDKs with timeouts; errors normalized |
| Gateway ↔ Code workspaces | `codeAgent.ts` internal | FS containment under one root; commands are fixed argv enums; evidence objects out |
| Gateway ↔ Integration workers | Probe jobs → admin-configured endpoints | HTTP GET probe via safe client (loopback allowed by hostname); status promotion on success only |
| Gateway ↔ Desktop apps | File/API handoff | PSD/project files via workspaces; Freefall via OpenAI-compatible config; FluidVoice via streaming endpoints (GPL boundary) |
| Gateway ↔ Persistence | All modules → `store.ts` | Single JSON file, atomic writes, additive schema + backfills; mutations via `saveState` + audit |

## Persistence & concurrency evaluation (§10: PostgreSQL/Redis?)

Current: single-process, single JSON file, in-memory sessions/rate buckets/
concurrency counters. **Decision: retain for the current deployment shape**
(single instance behind a reverse proxy, Docker volume state). Revisit when
any trigger fires:

- a second gateway instance is required (HA/load balancing) → PostgreSQL for
  state/quota/audit + Redis for sessions/rate-limits/concurrency/job locks;
- quota contention or audit volume outgrows JSON scans (metrics already
  bound reads to ≤1,000 log rows / ≤5,000 ledger rows);
- job throughput needs worker processes separate from the web process.

Migration sketch (approval-required, not started): export state JSON →
Postgres schema mirroring `types.ts` records → dual-read shadow → cutover
with `.bak`-equivalent backup + rollback to JSON instance. No production
data migration was attempted or is implied.

## Deployment topology

```
Internet ──HTTPS──> [owner reverse proxy / TLS] ──> gateway container/process
                                                      ├─ dist/ static SPA + API (one port, PORT env)
                                                      ├─ /app/data (volume): gateway-state.json(+bak), code-workspaces/
                                                      └─ egress ──> provider APIs, admin-configured workers (SSRF-guarded)
```

Canonical public URL `https://api.alolabs.net/v1` is deployment config
(`APP_URL`/`ALO_AI_GATEWAY_URL` + proxy), not hard-coded — `gatewayUrl`
defaults to that origin for display/client guidance.
