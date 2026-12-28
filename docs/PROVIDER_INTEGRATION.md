# Provider Integration

**Date:** 2026-12-28 · Code: `src/server/providers.ts`, `providerPresets.ts`,
`credentialPool.ts`, `router.ts`, `gemini.ts`. Admin UX: Providers /
Credential Pool / Models views.

## Adapter contract (implemented shape)

Every provider record carries: type, base URL, priority, `isLocal`,
`requiresApiKey`, access class, health status, quota status, cooldown,
concurrency cap. The execution layer provides, per provider type:

- credential resolution (env key by strict host mapping, stored encrypted
  credential, or credential-pool entry with quota reservation),
- model discovery (`GET /models`-style probes with base-URL normalization —
  including the LiteLLM double-`/v1` fix),
- request execution: Gemini SDK, Anthropic native (`x-api-key`,
  `anthropic-version`), generic OpenAI-compatible JSON + SSE streaming,
- error normalization/classification (401/403/429/quota/auth vs retryable),
  circuit breakers, cooldowns,
- specialty adapters only where real: ElevenLabs TTS, Tavily search.

Adding a provider = add a preset (or create via admin API /
`./alo-api providers add <file.json>`), attach a credential in the control
plane, run discovery, then verify. **A provider shows “connected” only after
a successful probe** (`POST /admin/providers/:id/test`,
`./alo-api providers verify`).

## Authentication types supported

API keys (env or encrypted pool), OAuth 2.0 + PKCE, GitHub device flow,
approved CLI-import of a credential the operator already holds, and
no-auth local endpoints (Ollama/vLLM/LM Studio class). No extraction of
private credentials from browsers/devices — nothing in this codebase does
that, and nothing may be added that does.

## Credential pool & rotation (honest summary)

- Pool entries: encrypted token, owner/org scoping, expiry/refresh state,
  quota reservation/release, health marking on 401/429/quota outcomes,
  cooldown, last-success timestamps.
- Rotation triggers only on credential-attributable failures; a failed
  non-idempotent request is not blindly retried against another credential
  mid-stream. Streaming never switches provider after bytes have started
  (fallback only before first byte / on retryable pre-stream errors).
- Rotation respects provider terms: no account farming, no CAPTCHA bypass,
  no rate-limit circumvention, no deceptive credential sharing.
- The deterministic core is unit-tested (`rotationPolicy`, `rotationLoop`,
  `accountGuard`, quota reservation suites in `tests/unit/`); live rotation
  against a real multi-account pool is **NOT TESTED** in this environment.

## Free-first routing order

1. Eligible free models (`free_hosted` / `free_restricted`)
2. Local models (when enabled)
3. Administrator-approved low-cost models
4. Paid models — **only** when policy `enablePaidModels` +
   `allowPaidFallback` **and** the calling key's `allowPaidModels` all hold

`alo-free-coding` hard-restricts to free/local + tool-calling models.
Capability-kind guard: non-chat models (embeddings/image/video/tts/stt…)
are never silently selected for chat, and media aliases are rejected by
chat routing with a pointer to their capability endpoint.

## Capability honesty

Models declare `kind`, modalities, and boolean capabilities
(toolCalling, vision, streaming, reasoning, structuredOutput). Routing
rejects incompatible models with recorded reasons (`rejectedReasons` in
request logs). Advertised ≠ supported is treated as a defect.

## Presets & discovery

~48 presets in `providerPresets.ts` (free-tier, free+paid, local, paid).
`POST /admin/providers/seed-free` seeds free/local presets;
`POST /admin/models/discover` (or `./alo-api models discover`) discovers
models per provider. The autonomous free-API discovery loop
(`freeApiAgent.ts`, scheduled job) probes reachable providers and promotes
healthy free models into the `alo-free` loop; it also syncs OpenRouter's
**public $0 catalog** (metadata only — never an inference dependency).

## Not yet supported (501/503, documented in API_REFERENCE)

Batch jobs, multipart image edits, audio translation, async video job
retrieval. Embeddings/images/video/speech/transcriptions forward to a
registered model of the matching `kind`, else return an honest 503 naming
the missing kind.
