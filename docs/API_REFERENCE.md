# API Reference (summary)

Full machine-readable spec: `docs/api/openapi.yaml` (41 paths) + `docs/api/guides.md`.
Base URL in production: `https://api.alolabs.net`. Authenticate client calls with
your ALO API key (`sk-alo-ai-…`).

## Client-facing (ALO key)

| Endpoint | Notes |
|---|---|
| `POST /v1/chat/completions` | OpenAI-compatible; `model` may be a real id or alias (`alo-auto`, `alo-free`, `alo-vision`, …); streaming SSE supported |
| `POST /v1/messages` | Anthropic-compatible (Claude Code: `ANTHROPIC_BASE_URL=https://api.alolabs.net`, `ANTHROPIC_AUTH_TOKEN=<ALO key>`) |
| `POST /v1/embeddings` | Capability route (`alo-*` embedding models) |
| `POST /v1/images/generations`, `POST /v1/video/generations`, `POST /v1/audio/speech`, `POST /v1/audio/transcriptions`, `POST /v1/search` | Capability routes; honest 503 until a matching-kind model is registered. `/v1/search` is served by a Tavily provider (kind `search`); `/v1/audio/speech` serves ElevenLabs when the model is registered on an ElevenLabs provider (voice = ElevenLabs voice id) |
| `POST /v1/responses` | OpenAI Responses API; same unified pipeline, Responses-shaped JSON/SSE (`response.created`, `response.output_text.delta`, `response.completed`) |
| `POST /v1/videos` | Alias spelling of `POST /v1/video/generations` (synchronous pass-through; no job store) |
| `GET /v1/models`, `GET /v1/models/:id`, `GET /v1/providers` | Authenticated, secret-free catalogs; active `/v1` routes require an ALO key. `:id` accepts a model id or an alias (`alo-embedding` included); unknown → 404 `model_not_found` |
| `GET /v1/key` | Caller's own sanitized key metadata (requires key; never returns the hash or raw secret) |
| `GET /v1/usage` | Caller's usage + recent request log (requires key) |
| `GET /health`, `GET /healthz`, `GET /ready` | Public liveness / readiness probes |

### Honest unsupported endpoints (501, authenticated)

These routes exist and authenticate, then return `501 not_implemented`
with guidance — never a fabricated success:

| Endpoint | Guidance returned |
|---|---|
| `POST /v1/batches`, `GET /v1/batches/:id`, `DELETE /v1/batches/:id` | Batch jobs are not implemented; submit requests individually |
| `POST /v1/images/edits` | Use `POST /v1/images/generations` with an `image-editing` model |
| `POST /v1/audio/translations` | Use `POST /v1/audio/transcriptions` with an `stt` model |
| `GET /v1/videos/:id` | Video creation is synchronous pass-through; there is no stored job to retrieve |

Transcription (`POST /v1/audio/transcriptions`, multipart `file` + `model`) forwards
the audio to an enabled `stt`-kind model. Without one it returns 503; uploads over
25 MB return 413. Verified against a mock upstream only — live STT providers are
NOT TESTED (no credentials in this environment).

## Admin (admin session via `POST /api/auth/login`)

Providers (`/admin/providers`, `…/:id/finish-connect`, `…/:id/test`, presets at
`/api/providers/presets`), models (`/admin/models`, `/admin/models/discover`),
credential pool (`/admin/credentials`, rotation at `/admin/rotation`), routing
(`/admin/routing`), keys (`/admin/keys`), usage/logs/audit (`/admin/usage`,
`/admin/logs`, `/admin/audit`), security (`POST /admin/security/rotate-encryption-key`).
Decisions/thinking/playground endpoints are admin-only.

Errors use OpenAI/Anthropic-style envelopes (`{type:"error",error:{...}}`) with
`request_id` correlation on chat routes.

## Alerting (admin)

`GET /admin/alerts`, `PUT /admin/alerts/rules`, `POST /admin/alerts/evaluate` (admin session required).
See `docs/operations/ALERTING.md`.
