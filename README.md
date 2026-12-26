# ALO AI Gateway

Multi-provider AI inference gateway and control plane for **ALO Labs** (`ai.alolabs.net`).

## Key Capabilities

- Unified `sk-alo-ai-...` API keys (SHA-256 hashed at rest, constant-time verified, RPM & daily token limits, revocation, expiration)
- Dual protocol support: Anthropic Messages API (`POST /v1/messages`) and OpenAI Chat Completions (`POST /v1/chat/completions`) with SSE streaming and tool translation
- Free-first intelligent router with strict paid-fallback lock, capability filtering, circuit breakers (`CLOSED` / `OPEN` / `HALF_OPEN`), and streaming-safe fallback
- Modular provider adapters for Google Gemini (`@google/genai`), OpenRouter, Ollama, and vLLM with AES-256-GCM encrypted credential storage and SSRF validation
- **Decisions API Router & Policy Gate** (`gemini-decision-2` via `v1beta`) returning calibrated `noul` / `choice` / `score` decisions with zero output tokens
- **High Thinking Diagnostics** (`gemini-4-carbon`, `thinking_level: "high"`) for complex architecture and failure-mode analysis

## Commands

- `npm run dev` — Start full-stack Express + Vite server on port 3000
- `npm test` — Run deterministic unit test suite
- `npm run lint` — TypeScript check (`tsc --noEmit`)
- `npm run build` — Production frontend & server bundle
