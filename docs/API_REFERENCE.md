# API Reference (summary)

Full machine-readable spec: `docs/api/openapi.yaml` (41 paths) + `docs/api/guides.md`.
Base URL in production: `https://ai.alolabs.net`. Authenticate client calls with
your ALO API key (`sk-alo-ai-…`).

## Client-facing (ALO key)

| Endpoint | Notes |
|---|---|
| `POST /v1/chat/completions` | OpenAI-compatible; `model` may be a real id or alias (`alo-auto`, `alo-free`, `alo-vision`, …); streaming SSE supported |
| `POST /v1/messages` | Anthropic-compatible (Claude Code: `ANTHROPIC_BASE_URL=https://ai.alolabs.net`, `ANTHROPIC_AUTH_TOKEN=<ALO key>`) |
| `POST /v1/embeddings` | Capability route (`alo-*` embedding models) |
| `POST /v1/images/generations`, `POST /v1/video/generations`, `POST /v1/audio/speech`, `POST /v1/audio/transcriptions`, `POST /v1/search` | Capability routes; honest 503 until a matching-kind model is registered. `/v1/search` is served by a Tavily provider (kind `search`); `/v1/audio/speech` serves ElevenLabs when the model is registered on an ElevenLabs provider (voice = ElevenLabs voice id) |
| `GET /v1/models`, `GET /v1/providers` | Public catalogs (no key needed; secret-free) |
| `GET /health` | Public liveness/readiness probe |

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
