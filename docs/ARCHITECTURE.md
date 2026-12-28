# ALO Universal AI Platform — Architecture

**Canonical domain:** `https://api.alolabs.net/v1` · **Brand:** ALO Labs.
This document is the master-program architecture record. Prior detail:
`docs/architecture/system-overview.md`, `docs/audit/ARCHITECTURE_MAP.md`,
`docs/audit/ARCHITECTURE_INVENTORY.md`. On conflict, running code wins.

## Principles (non-negotiable)

1. `api.alolabs.net` is the independent platform; it must keep working if
   `alolabs.net` is down. Consumer apps hold only ALO-issued keys.
2. Provider credentials live only in the encrypted control plane — never in
   browsers, consumer responses, logs, or git.
3. Routing is capability-aware; a provider is never advertised as supporting
   a capability it does not support.
4. Free/local first; **paid fallback is OFF by default** per key and per policy.
5. Agent execution is isolated from the gateway and from other tenants.
6. Unsupported operations return honest errors (501/503), never fake success.

## Layers

```
Consumers (ALO apps, external projects, coding clients)
        │  Authorization: Bearer sk-alo-ai-…  (one scoped key per project)
        ▼
┌───────────────────────────────────────────────────────────────┐
│ ALO API Gateway (Express, this repo)                          │
│  /v1/chat/completions · /v1/responses · /v1/messages          │
│  /v1/embeddings · /v1/images/generations · /v1/audio/*        │
│  /v1/videos(+/video/generations) · /v1/search · /v1/models    │
│  Honest 501: batches, images/edits, audio/translations,       │
│  video job retrieval (see docs/API_REFERENCE.md)              │
├───────────────────────────────────────────────────────────────┤
│ Router (free-first, capability guard, circuit breakers,      │
│ credential-pool rotation + quota reservation, idempotency)   │
├───────────────────────────────────────────────────────────────┤
│ Provider adapters: Gemini · Anthropic · OpenAI-compatible     │
│ (OpenAI/OpenRouter-as-upstream/Ollama/vLLM/LiteLLM/custom),   │
│ ElevenLabs TTS · Tavily search                                │
├───────────────────────────────────────────────────────────────┤
│ Control plane: providers · models · credentials · keys ·     │
│ routing policy · usage/quota ledger · jobs · approvals ·     │
│ AgentOS runs · Code Agent workspaces · backup · audit        │
├───────────────────────────────────────────────────────────────┤
│ State: gateway-state.json (atomic writes, .bak rollback),    │
│ AES-256-GCM credential vault. Target: PostgreSQL + Redis      │
│ (NOT yet wired — single-node waiver required for prod).       │
└───────────────────────────────────────────────────────────────┘
        │
        ▼  isolated, permissioned
Agent Runtime / Sandboxes / MCP / A2A — PARTIAL/BLOCKED, see
docs/AGENT_RUNTIME.md and docs/MCP_A2A.md before relying on them.
```

## Model aliases (stable consumer contract)

`alo-auto` · `alo-free` · `alo-free-coding` · `alo-coding` · `alo-local` ·
`alo-fast` · `alo-reasoning` · `alo-vision` · `alo-image` · `alo-video` ·
`alo-audio` · **`alo-embedding`** (added 2026-12-28; served by
`POST /v1/embeddings`, rejected by chat routing with a pointer to the
capability endpoint, like the other media aliases).

Consumers use aliases; underlying provider ids stay private when the brand
shield is on.

## Tenancy & keys

- One scoped ALO API key per project (`sk-alo-ai-…` today; the prefix is an
  implementation detail — consumers treat the key as opaque). Hashes only at
  rest; shown once at creation; revocable/rotatable/expirable per key;
  per-key model allowlist, paid-model permission, RPM and daily-token limits.
- Platform layer additionally models organizations/workspaces/projects with
  a signed append-only quota ledger (`/admin/platform/*`).

## Deployment shape

Docker (multi-stage, non-root, volume-backed state) or bare-metal
`npm run build && npm start`, always behind TLS termination with
`TRUST_PROXY=1`. Operator CLI: `./alo-api` (spec-named) delegating
lifecycle to `./alo-gateway`. See `docs/DEPLOYMENT.md`.

## Explicit non-goals / honest gaps

- No MCP gateway, no A2A connector, no batch API, no async video jobs,
  no image-edit multipart forwarding, no audio translation — each returns a
  documented 501 (or 503 when merely unconfigured) instead of pretending.
- `src/core/gateway/*` is a legacy browser-side surface with many type
  errors; the production path is `server.ts` + `src/server/*`. Do not build
  new production features on the legacy surface.
- PostgreSQL/Redis HA is designed-for but not implemented; state is
  single-node JSON until the migration in `docs/PRODUCTION_STATUS.md`.
