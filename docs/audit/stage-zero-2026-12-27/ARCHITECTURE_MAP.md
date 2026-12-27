# ALO AI — Architecture Map

Verified from code at `a47925a`. Only paths confirmed by reading or grep are listed.

## Runtime

```
Browser (React/Vite SPA, src/)
   │  same-origin /api/*  (admin session cookie)
   ▼
Express server (server.ts → dist/server.cjs)          ── /healthz, /api/health (public)
   ├─ /api/session        admin login (token → HttpOnly cookie), login throttle
   ├─ /api/gateway/*      operator control plane (requireAdminOrSession)
   ├─ /v1/*               OpenAI-compatible public API (gateway client key)
   ├─ /api/tool/run, /api/code/sandbox, /api/swarm/run, /api/agents/plan, /api/codebase
   └─ other /api/*        chat, RAG, media, memory (admin-guarded)
   │
   ▼
Gateway core (src/core/gateway/)
   ├─ gatewayRouter.ts    HTTP surface for /v1 and /api/gateway; request ids; SSE shim
   ├─ gatewayEngine.ts    provider selection, failover, cost, ledger, reservations
   ├─ gatewayStore.ts     JSON store (encrypted credentials), reservations, corruption recovery
   ├─ providerRegistry.ts 24 provider ids
   └─ translator.ts       protocol translation (OpenAI / Anthropic / Gemini shapes)
   │
   ▼
Outbound (src/core/security/)
   ssrf.ts → outboundTransport.ts (DNS pinned) → safeFetch.ts (per-redirect revalidation)
   │
   ▼
Upstream providers (HTTPS only, private ranges blocked unless ALO_ALLOW_PRIVATE_UPSTREAM)
```

## Persistence

- Single JSON file `alo_gateway_store.json` under `ALO_GATEWAY_DATA_DIR` (default `./tmp`), mode 0600.
- Writes: temp file → rename. `<store>.bak` holds the previous committed state. Corrupt primary is quarantined to `<store>.corrupt-<ts>`.
- Credentials encrypted with AES-256-GCM. Master key from `ALO_GATEWAY_SECRET` (SHA-256 derived) or a key file; **the key file takes precedence when both exist** (`gatewayStore.ts` `getMasterKeyBuffer`).
- Serialization: in-process `writeChain` only. **Not safe across multiple processes or instances.**
- Quota: in-flight reservations held in process memory; usage ledger appended after completion.

## Control plane and admin

- Admin token ≥16 chars, required in production (fails closed with 503 when unset).
- Session cookie: HttpOnly, SameSite=Strict, Secure in production, 12h.
- No CSRF token; SameSite=Strict is the only cross-site defence.

## Model routing

- Stable aliases (defaults in `getDefaultCombos`): `alo-auto`, `alo-free`, `alo-coding`, `alo-reasoning`, `alo-fast`, `alo-image`, `alo-video`, `alo-audio`, `alo-local`.
- `alo/*` combos: `alo/coding-free-cascade`, `alo/reasoning-pro`, `alo/ultra-fast`, `alo/vision-omni`.
- `alo-free` sets `allowPaidFallback: false`.
- Unrecognized model names route to **openrouter** (`inferProviderFromModel`). Any name containing `/` also routes there.

## Streaming (current)

- Upstream calls are hard-coded `stream: false` (`gatewayEngine.ts` ~519).
- `/v1/chat/completions` waits for the full completion, then splits the text into 48-character SSE chunks (`gatewayRouter.ts` ~257). This is a **simulated** stream. It is not real token streaming.

## Frontend

- 11 top-level navigation tabs (`src/components/Sidebar.tsx` 73–83): Chat, Code IDE, Data & RAG, Research, Media Hub, Memory, Ubuntu Tools, ALO Gateway OS, Free AI Tier, Open Routing, Providers & Settings.

## Companion tooling

- `alo-gateway` (repo root): operator CLI for the alo-ai contract. Commands: start, stop, status, security audit, providers verify, backup, production-check. Smoke-tested on a throwaway data directory; `production-check` exits 1 by design when `APP_URL` is not HTTPS.
