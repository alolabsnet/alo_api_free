# Architecture Inventory

**Date:** 2026-12-28 · Companion to `docs/audit/FULL_REPOSITORY_AUDIT.md` and
`docs/architecture/system-overview.md` (prior inventories; code wins on conflict).

## Runtime shape (current, verified in source)

```
Consumer app ──Bearer sk-alo-ai-…──▶ Express gateway (server.ts, ~4,950 lines)
                                        │
              ┌─────────────────────────┼──────────────────────────┐
              ▼                         ▼                          ▼
     /v1 inference pipeline     /admin control plane        /api platform
     chat · messages ·          providers · models · keys    organizations ·
     responses · embeddings ·   credentials · rotation       projects · quota
     images · audio · video     routing · usage · backup     ledger · jobs ·
     search · sms · email       OAuth · ecosystem            approvals · AgentOS
              │                         │                          │
              └────────── JSON state store (gateway-state.json, atomic
                           temp-write + fsync + rename, .bak rollback)
                           + AES-256-GCM encrypted credentials
```

- Entry: `server.ts` (Express 4 + Vite middleware in dev). Production bundle:
  `dist/server.cjs` (esbuild). Frontend: React 19 SPA in `src/`.
- Backend modules: `src/server/` (store, router, providers, protocols,
  mediaRoutes, credentialPool, platformRoutes, quotaLedger, jobs, codeAgent,
  agentOs, httpClient, security, …). Client-side agent/gateway experiments
  live in `src/core/` — **note:** much of `src/core/gateway/*` is legacy/
  browser-side code with most of the 473 baseline type errors; the live
  server path is `server.ts` + `src/server/*`.
- Provider adapters: Gemini SDK, Anthropic native, generic
  OpenAI-compatible (incl. Ollama/vLLM/LiteLLM base-URL normalization),
  ElevenLabs (TTS), Tavily (search). Presets: ~48 (`providerPresets.ts`).
- Routing: free-first policy, alias bindings (`alo-auto`, `alo-free`,
  `alo-free-coding`, `alo-coding`, `alo-local`, `alo-fast`, `alo-reasoning`,
  `alo-vision`, `alo-image`, `alo-video`, `alo-audio`, **`alo-embedding`
  added 2026-12-28**), capability-kind guard, paid-fallback OFF gate,
  circuit breakers, credential pool rotation with quota reservation.
- Persistence: single JSON state file (single-instance by design). Sessions
  and rate-limit buckets are in-memory. **PostgreSQL/Redis are NOT wired**
  into the runtime yet — see `docs/PRODUCTION_STATUS.md` for the migration
  position. Optional compose services may be added under a profile; the app
  does not read them today, and no doc may claim otherwise.

## Component status (master-prompt §9–13 mapping)

| Component | Where | Status |
|---|---|---|
| Session Manager | admin/user sessions (`security.ts`), AgentOS runs (`agentOs.ts`, `platformRoutes.ts`) | PARTIAL |
| Agent Harness / Planner | `src/core/agents/*` (client-side), AgentOS tool-runner (server) | PARTIAL |
| Model Selector | `src/server/router.ts` | PASS (unit-tested paths) |
| Tool Router | `src/server/platform.ts` tool registry + approvals | PARTIAL |
| MCP Gateway | **No MCP server/gateway implementation found in the live server path** | BLOCKED (not implemented) |
| A2A Connector | **Not implemented** | BLOCKED |
| Memory Manager | `src/core/memory/*` (browser-side), platform memory collections | PARTIAL |
| Sandbox Manager | `src/core/security/sandboxRunner.ts` (Node `--permission`), Code Agent workspaces (`codeAgent.ts`) | PARTIAL |
| Job Scheduler | `src/server/jobs.ts` durable in-state queue | PASS (basic) |
| Approval Engine | platform approvals (`/admin/platform/approvals`) | PARTIAL |
| Artifact Manager | workspace files + backup snapshots | PARTIAL |
| Multi-agent (manager/worker) | `src/core/swarm/*`, Virtual Office, sector loops | PARTIAL (experimental) |
| Research strategies (§10: ReAct, LLMCompiler, ReWOO, ToT, CodeAct, Self-Refine, Reflexion, MemGPT tiers, Voyager skills) | Partial analogues exist in `src/core/agents`, `src/server/sectorLoops.ts`, `selfEvolutionEngine.ts`; **no strategy is implemented as a selectable, separately-tested orchestration method on the server path** | BLOCKED for production claims; see `docs/AGENT_RUNTIME.md` |

Rule: nothing above marked PARTIAL/BLOCKED may be advertised as production
capability. `docs/AGENT_RUNTIME.md` records the target design per strategy.
