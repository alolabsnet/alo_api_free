# ALO AI API Guides (Directive §17)

Companion to `openapi.yaml`. All examples use the canonical base
`https://api.alolabs.net/v1` (self-hosted: `http://localhost:<PORT>`).
Secrets shown are placeholders only.

## Authentication guide

| Surface | Credential | How |
|---|---|---|
| Inference (`/v1/*`) | API key `sk-alo-ai-…` | `Authorization: Bearer <key>` or `x-api-key: <key>` |
| Admin (`/admin/*`) | Admin session `alo_sess_…` | `POST /api/auth/login` with passcode → send as `Authorization: Bearer` |
| Account (`/api/account/*`) | User session | `POST /api/account/register` or `/login` → bearer token |
| Public | none | `/health`, `/ready`, `/api/public/overview` (redacted by design) |

Keys are created by an admin (Dashboard → API Keys, or `POST /admin/keys`),
shown **once** at creation, and stored server-side as SHA-256 hashes.
Per-key controls: scopes, model allowlist, paid-model permission, RPM,
daily token limit, expiry.

## Streaming guide

```bash
curl -N https://api.alolabs.net/v1/chat/completions \
  -H "Authorization: Bearer $ALO_API_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"alo-auto","stream":true,
       "messages":[{"role":"user","content":"Say hello in one short sentence."}]}'
```

SSE `data:` frames carry OpenAI-shaped chunks; the stream ends with
`data: [DONE]`. Client disconnects abort the upstream request and release
concurrency slots without touching circuit-breaker state. There is **no
mid-stream fallback**: if a provider fails after streaming started, the
stream surfaces the error instead of silently restarting on another model.

## Error reference

OpenAI-shaped errors on capability/inference endpoints:

```json
{ "error": { "message": "...", "type": "service_unavailable", "param": null, "code": 503 } }
```

| HTTP | type (where OpenAI-shaped) | Meaning |
|---|---|---|
| 400 | `invalid_request_error`-family | Validation failure (Zod issues included on admin APIs) |
| 401 | — | Missing/invalid API key, admin session, or account session |
| 404 | — | Unknown model/route; unknown API paths return JSON (never HTML) |
| 413 | — | Body over the 4 MB limit |
| 429 | — | Rate limited (login 10/min/IP; console 30/min; per-key RPM) |
| 499 | — | Client disconnected (logged; no quota/circuit penalty) |
| 501 | `not_implemented` | Capability endpoint exists but is not implemented (transcriptions) |
| 502 | `upstream_error` | Upstream provider unreachable/invalid/non-JSON |
| 503 | `service_unavailable` | No eligible model for the capability/route, or not ready |

Gateway-internal errors are sanitized (no stack traces/secrets) and carry a
`request_id` for correlation with logs.

## Rate limits & quota

- Per-key RPM + daily token limit on inference; provider-side RPM/concurrency
  and circuit breakers protect upstreams.
- Every token-bearing chat inference appends a signed entry to the quota
  ledger (`consume`); admins record `grant`/`adjustment`/`refund` entries
  with reasons. Balances are computed, never mutated in place.
- Media endpoints (embeddings/images/video/speech) are request-logged with
  token accounting `unavailable` — they do not fabricate token counts.

## Model routing guide

Aliases: `alo-auto` (default), `alo-free`, `alo-coding`, `alo-free-coding`,
`alo-reasoning`, `alo-fast`, `alo-local`, plus capability aliases
`alo-image`, `alo-video`, `alo-audio`, and the `alo/<name>` namespace
(`alo/auto` ≡ `alo-auto`). Policies: paid models are never used silently
(explicit policy + key permission required); `alo-local` never falls back
to hosted models; `alo-free-coding` never escalates to paid models and
requires tool-calling. Non-chat model kinds are rejected from chat routing
with an explicit reason. Costs shown in the dashboard are estimates labeled
as such unless the provider reports actuals.

## SDK examples

Node (fetch):

```js
const res = await fetch('https://api.alolabs.net/v1/chat/completions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.ALO_API_KEY}` },
  body: JSON.stringify({ model: 'alo-auto', messages: [{ role: 'user', content: 'Hello' }] }),
});
console.log(await res.json());
```

Python (requests):

```python
import os, requests
r = requests.post(
    'https://api.alolabs.net/v1/embeddings',
    headers={'Authorization': f"Bearer {os.environ['ALO_API_KEY']}"},
    json={'model': 'alo-embeddings-model-id', 'input': 'hello world'},
    timeout=60,
)
r.raise_for_status()
print(r.json()['data'][0]['embedding'][:3])
```

OpenAI SDK pointed at ALO: set `baseURL`/`base_url` to
`https://api.alolabs.net/v1` and the API key to your `sk-alo-ai-…` key; chat,
embeddings, images, and speech calls map to the endpoints above.

## Provider integration guide

1. Dashboard → Providers → create from one of 50 presets (or Custom
   OpenAI-Compatible) → base URL validated (SSRF/DNS) at save time.
2. Add credentials in Credential Pool (API key, OAuth device/PKCE import, or
   local CLI import) — encrypted at rest, resumable/rotatable per record.
3. Run provider/model health checks; discover models; review capability
   flags (tool calling, vision, streaming, reasoning, structured output)
   and kind (`chat` by default; set `embeddings|tts|image-generation|…`
   for capability endpoints).
4. Bind models to aliases in Routing & Decisions; verify with Playground.
   A provider existing in the registry never implies it works — health
   evidence does.

## Local development & deployment

Quick start, env table, Docker/bare-metal deployment, bootstrap, backup &
rollback: see `README.md` (kept as the operational runbook) and
`docs/operations/release-readiness.md`. Verify any checkout with
`npm ci && npm run check` (strict TS + 88 tests + build).

## Troubleshooting

| Symptom | Likely cause | Check |
|---|---|---|
| 503 on capability endpoint | No eligible kind-registered model | Register + enable a model of the matching kind; check key allowlist/paid gate |
| 401 on `/v1/*` | Missing/invalid key | Key header name; key revoked/expired in Dashboard → API Keys |
| 400 with `issues` | Schema validation | Match the endpoint's documented fields (OpenAPI) |
| Stream hangs | Upstream slow / no timeout hit yet | Provider timeouts are enforced; check `/admin/platform/metrics` p95 |
| Admin login 400 "not claimed" | No passcode env and no claimed admin | Set `ALO_ADMIN_PASSCODE` or claim via first-login flow |
| Boot exits immediately in production | Missing encryption key | Set `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (≥32 bytes) |
