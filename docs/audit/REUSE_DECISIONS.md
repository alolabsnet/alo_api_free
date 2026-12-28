# Reuse Decisions

**Date:** 2026-12-28 · Statuses: REUSE / ADAPT / REBUILD / REJECT / BLOCKED / NOT APPLICABLE

| Component | Source | Decision | Reason / evidence |
|---|---|---|---|
| Brahma Core, Zara capabilities, specialist agents | Repo A (`don-t-know`) | **BLOCKED** | No license detected (GitHub API `license: null`). Do not copy code until the rights holder grants written authorization or publishes a license. Concepts may inform *new* ALO-owned implementations. |
| Memory tiers, HMAC capability tokens, tool allowlists (concept) | Repo A | **ADAPT (concept only)** | Design patterns re-implemented ALO-side where needed (capability-kind guard in `router.ts`, tiered memory design in `docs/MEMORY_ARCHITECTURE.md`). No code lifted. |
| SMS platform backend (`platform/`) | Repo B (`ALO-SMS-Gateway`) | **BLOCKED** for code; **ADAPT** as external service | No license detected. Integration only via controlled API/tool adapter when/if licensed & credentialed. Canonical dir is `platform/`; `alo-gateway-platform/` is deprecated — do not revive. |
| Android SIM gateway, SMS queue, OTP DB | Repo B | **REJECT** (for this platform) | Out of scope for the AI router by design (master prompt §14). Never merge into inference path. |
| OmniRoute | Prompt URL `BlockRunAI/omniroute` does not resolve (verified). Actual MIT-licensed project found: `cheaper-inference/OmniRoute` | **ADAPT (reference)** | MIT license verified via GitHub API. Use as behavioural reference (routing, quota-aware fallback, coding-client compat). Do not vendor wholesale without a pinned-version audit; no code copied in this engagement. |
| OpenRouter | `openrouter.ai` docs/OpenAPI | **REFERENCE ONLY** | API-experience reference (aliases, fallback, usage). Explicitly **not** a runtime dependency. Note: the free-agent loop currently syncs OpenRouter's public $0 catalog (`freeApiAgent.ts`) — that is public-catalog discovery, not inference routing; keep it that way unless a key relationship is formally approved. |
| LiteLLM | `BerriAI/litellm` | **ADAPT (optional upstream)** | Core is MIT; `litellm/enterprise/` is separately licensed (verified from LICENSE file head). Existing config-export (`/admin/routing/litellm-config`) already supports treating LiteLLM as an optional upstream provider. No enterprise code. |
| vLLM / Ollama / llama.cpp | Upstream projects | **REUSE as local upstreams** | Reached only as OpenAI-compatible local endpoints (presets exist). Version/license pinning required before production enablement. |
| MCP / A2A reference implementations | `modelcontextprotocol.io`, `a2a-protocol.org` | **REBUILD (not yet started)** | No implementation exists in the live server path yet. Implement ALO-owned gateway/connector per `docs/MCP_A2A.md`; do not expose arbitrary public MCP servers. |
| Existing gateway in this repo (`server.ts` + `src/server/*`) | This repo | **REUSE + REBUILD incrementally** | Working Express gateway with routing/credential pool. This engagement: wired `/v1/responses`, `/v1/models/:id`, `/v1/key`, `alo-embedding`, honest 501s, `alo-api` CLI, lockfile + test-boot fixes. Legacy `src/core/gateway/*` surface: **REJECT as production path** (473 type errors, browser-side); keep only where tests/features still depend on it, quarantine from release claims. |
| Stale `/api/gateway/*` integration tests | `tests/integration/*` | **BLOCKED** | Target a removed API surface (verified 404s). Rewrite against `/admin/*` + `/v1/*` or restore the surface deliberately — decision required from maintainers; tests were **not** deleted. |
| PostgreSQL / Redis | Upstream | **REBUILD (planned)** | Required for HA/multi-replica. Not wired today; do not claim otherwise. See `docs/PRODUCTION_STATUS.md`. |

No code was copied from Repositories A or B in this engagement.
