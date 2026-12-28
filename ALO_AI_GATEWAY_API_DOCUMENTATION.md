# ALO AI Gateway — API Documentation

Base URL: `https://api.alolabs.net` (or current preview `APP_URL`)

## Core Public Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness probe |
| `GET` | `/ready` | Readiness check (200 if at least one usable provider is configured) |
| `GET` | `/v1/models` | List enabled models, capabilities, pricing notes, and aliases |
| `GET` | `/v1/providers` | List providers with public health status & circuit breaker state |
| `GET` | `/v1/models/availability` | Real-time model availability matrix |

## Authenticated Inference Endpoints

Auth headers supported:
- `Authorization: Bearer sk-alo-ai-...`
- `x-api-key: sk-alo-ai-...`

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/v1/messages` | Anthropic Messages API (system, messages, tools, SSE streaming, stop reasons) |
| `POST` | `/v1/messages/count_tokens` | Estimated token count (`~4 chars/token`, explicitly labeled `estimated`) |
| `POST` | `/v1/chat/completions` | OpenAI Chat Completions API (messages, tools, JSON mode, SSE streaming) |
| `GET` | `/v1/usage` | Usage and recent sanitized logs for the authenticating API key |

## Intelligent Routing & High Thinking Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/decisions/classify` | Gemini Decision 2 (`v1beta`) calibrated `noul` / `choice` / `score` router (0 output tokens) |
| `POST` | `/api/thinking/analyze` | Gemini 4 Carbon (`thinking_level: "high"`, no `max_output_tokens`) diagnostics |

## Protected Administrative Endpoints

Requires `Authorization: Bearer <admin_session_token>` from `POST /api/auth/login` or `POST /api/auth/claim-admin`.

- `GET /admin/overview`, `GET /admin/health`, `GET /admin/usage`, `GET /admin/errors`, `GET /admin/logs`, `GET /admin/audit`
- `GET/POST /admin/providers`, `PATCH/DELETE /admin/providers/:id`, `POST /admin/providers/:id/test`
- `GET /admin/models`, `POST /admin/models/discover`, `PATCH /admin/models/:id`, `POST /admin/models/:id/validate`
- `GET/PATCH /admin/routing`
- `GET/POST /admin/keys`, `PATCH/DELETE /admin/keys/:id`

## Routing Aliases

- `alo-auto` — Balanced free-first automatic routing
- `alo-free` — Strictly free-tier eligible models
- `alo-coding` — Code generation and debugging priority chain
- `alo-local` — Strictly local inference engines (Ollama / vLLM); never falls back to hosted APIs
- `alo-fast` — Low-latency tier (`gemini-3.5-flash-lite` priority)
- `alo-reasoning` — Deep reasoning tier (`gemini-4-carbon` when explicitly permitted)
