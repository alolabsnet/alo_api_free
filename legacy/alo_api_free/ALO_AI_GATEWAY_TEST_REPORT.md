# ALO AI Gateway — Test Report

## Test Categories

- **Unit tests (`tests/gateway.test.ts`):** Executed via `npm test` (`tsx --test tests/gateway.test.ts`) covering AES-256-GCM encryption, SHA-256 API key hashing, `scrypt` admin verification, SSRF validator, log sanitization, Bearer/`x-api-key` extraction, RPM limiter, Anthropic/OpenAI protocol parsing, paid-fallback lock, and circuit breaker transitions.
- **Build & Type Check:** Executed via `npm run build` and `npm run lint` (`tsc --noEmit`).
- **Live Provider Verification:** Dependent on configured credentials (`GEMINI_API_KEY` is present in preview; `OPENROUTER_API_KEY`, Ollama, and vLLM are not configured here).
- **Claude Code / Claude Desktop Binary Acceptance Tests:** `NOT TESTED` inside this headless web container.
- **Ubuntu Production Deployment Verification:** `BLOCKED` pending server access.

See the latest live Release Gate table inside the dashboard Overview tab for up-to-date evidence statuses.
