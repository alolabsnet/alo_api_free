# ALO AI Gateway — Architecture & Design

## Logical Pipeline

```text
Client (Claude Code / OpenAI SDK / ALO Console)
  -> Unified Auth (Bearer sk-alo-ai-... OR x-api-key) -> SHA-256 lookup + revocation + RPM/daily cap
  -> Protocol Normalizer (/v1/messages OR /v1/chat/completions -> UnifiedInferenceRequest)
  -> Intelligent Free-First Router
       - Capability filter (tools, vision, streaming, reasoning, structured JSON, context window)
       - Strict paid-fallback lock (allowPaidFallback: false by default)
       - Optional Gemini Decision 2 pre-router (noul / choice / score, 0 output tokens)
       - Circuit breaker check (CLOSED / OPEN / HALF_OPEN) + concurrency cap
  -> Provider Adapter Layer
       - Google Gemini API (@google/genai Interactions API + Decisions API v1beta)
       - OpenRouter (REST /models discovery + OpenAI-compatible chat completions)
       - Ollama (local /api/tags + /v1/chat/completions)
       - vLLM (local OpenAI-compatible /v1/models + /v1/chat/completions)
  -> Streaming-Safe Fallback Engine (fallback ONLY before first SSE chunk)
  -> Protocol Response Normalizer (Anthropic SSE/JSON or OpenAI SSE/JSON)
  -> Sanitized Request Log & Transactional Token Accounting (provider_reported vs estimated)
```

## Module Map

- `server.ts` — Express 4 HTTP server, auth middleware, core & admin routes, Vite dev middleware
- `src/server/types.ts` — Shared control plane and unified protocol types
- `src/server/security.ts` — AES-256-GCM encryption, SHA-256 API key hashing, `scrypt` admin auth, SSRF validator, log redactor, RPM limiter
- `src/server/store.ts` — Atomic file-backed relational state store (`data/gateway-state.json`, gitignored)
- `src/server/gemini.ts` — `@google/genai` Interactions API, `gemini-4-carbon` High Thinking (`thinking_level: "high"`, no `max_output_tokens`), and `gemini-decision-2` Decisions API (`apiVersion: "v1beta"`)
- `src/server/providers.ts` — Provider adapters, live health probes, discovery, cost estimation, and error normalization
- `src/server/router.ts` — Free-first priority resolver, alias chains, capability matcher, circuit breakers, jittered backoff
- `src/server/oauthHelpers.ts` — Official OAuth 2.0 + PKCE (`S256`), single-use state/nonce CSRF validation, RFC 8628 GitHub Device Flow, provider catalog
- `src/server/credentialPool.ts` — AES-256-GCM multi-account pool, ownership isolation, single-flight token refresh lock, 8-state quota engine, 7 rotation algorithms, explicit CLI JSON import parser
- `src/server/protocols.ts` — Anthropic Messages API and OpenAI Chat Completions parsers & SSE formatters
- `src/components/*` — Control plane dashboard, Universal Auth Center, Credential Pool & Rotation Console, User Portal, Playground & High Thinking console, and client integration guides

## Key Invariants

1. **Zero silent paid escalation:** Paid models (`paid_hosted`) are excluded from automatic routing unless `enablePaidModels`, `allowPaidFallback`, AND per-key `allowPaidModels` are all explicitly true.
2. **Zero mid-stream model switching:** Once SSE bytes begin streaming to a client, errors emit a clean SSE error frame instead of concatenating incompatible outputs.
3. **Zero fake data:** All metrics, percentiles, error breakdowns, quota counters, and validation statuses reflect real recorded calls.
4. **Official authorization only:** OAuth 2.0 + PKCE, RFC 8628 Device Flow, encrypted API keys, explicit CLI exports, or local no-auth endpoints; never password collection or cookie scraping.
