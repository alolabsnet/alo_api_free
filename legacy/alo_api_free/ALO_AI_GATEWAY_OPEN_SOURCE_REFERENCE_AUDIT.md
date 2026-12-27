# ALO AI Gateway — Open-Source Reference Repository Audit

**Audit Date:** 2026-12-26  
**Status:** Public documentation/metadata audited via web inspection. Full source trees are **not** locally cloned into `/app/applet`; line-by-line code security audits should be performed before adopting any upstream package directly.

---

## Summary Comparison Matrix

| Repository | Primary License | Core Stack | Auth & OAuth | Multi-Account / Rotation | Key Fit for ALO AI Gateway |
| --- | --- | --- | --- | --- | --- |
| [`cheaper-inference/omniroute`](https://github.com/cheaper-inference/omniroute) | MIT | Node.js / TypeScript | API keys, keyless endpoints, CLI/OAuth integrations | Quota-aware routing & automatic fallback | **Primary functional reference** for provider catalog, free-tier tracking, health probes, and ranking patterns. Do not fork blindly as ALO Labs. |
| [`anomalyco/opencode`](https://github.com/anomalyco/opencode) | MIT | TypeScript / Terminal + Desktop | API keys + interactive OAuth / device flows; local `auth.json` vault | Per-provider credential storage | Reference for decoupled provider/auth separation and official device-code UX. |
| [`lotrez/opencode-oauth-provider`](https://github.com/lotrez/opencode-oauth-provider) | MIT (ecosystem plugin) | TypeScript | OAuth 2.0 + PKCE + refresh token lifecycle | Token refresh rotation | Reference for concurrency-safe refresh-token rotation and explicit OpenCode auth plugin conventions. |
| [`BerriAI/litellm`](https://github.com/BerriAI/litellm) | Permissive OSS core + commercial enterprise tier | Python SDK + Rust core + Proxy | Virtual keys, budgets, upstream API keys | Latency/weighted routing, cooldowns, Redis queues | Strong reference for cooldowns, weighted routing, and budget guards. Do not delegate ALO identity authority to LiteLLM. |
| [`QuantumNous/new-api`](https://github.com/QuantumNous/new-api) | **AGPL-3.0 (strong copyleft)** | Go + Web Console + SQL | Token/channel keys, multi-vendor console | Channel balancing, weighted routing, cost accounting | Reference for admin dashboard UX and channel grouping only — **do not copy code** into proprietary/closed modules due to AGPL-3.0 obligations. |
| [`openhinge/openhinge`](https://github.com/openhinge/openhinge) | Verify repo LICENSE before reuse | Self-hosted gateway | OAuth subscription bridging + API keys | Unified OpenAI/Anthropic routing | Reference for dual-protocol compatibility; ensure every OAuth subscription integration explicitly complies with provider ToS. |
| [`daokimluc/X-Router`](https://github.com/daokimluc/X-Router) | Verify repo LICENSE before reuse | LLM gateway / router | API keys & client bridges | Multi-backend bridging | Reference for client setup guides (Claude Code, Cursor, Cline, Windsurf). |
| [`envielxyz/SwayRouter`](https://github.com/envielxyz/SwayRouter) | Verify repo LICENSE before reuse | AI gateway | Multi-provider routing | Unified API endpoint | Secondary reference for lightweight routing abstraction. |

---

## Detailed Findings & Reuse Decisions

### 1. OmniRoute (Primary Functional Reference)
- **What to adopt conceptually:** Provider catalog taxonomy (OAuth / Device Code / API Key / Official CLI / No-Auth & Local), live free-tier metadata checks (never hardcoding "permanently free"), Arena/quality-informed alias ranking, and transparent fallback tracing.
- **What to build independently inside ALO Labs:** User/admin authentication, `sk-alo-ai-...` key governance, multi-ownership credential pools (platform vs user vs organization), AES-256-GCM encrypted vault, and strict compliance locks.

### 2. OpenCode & `opencode-oauth-provider`
- **What to adopt conceptually:** Separation between inference loop and credential vault; explicit PKCE & device authorization UX; single-flight token refresh before expiry.
- **Compliance boundary:** Only support **explicit, user-authorized** CLI credential import (never scrape browser cookies, OS keychains, or unrelated applications).

### 3. LiteLLM
- **What to adopt conceptually:** Cooldown windows distinguishing temporary `429` vs permanent `401/403`, weighted round-robin / lowest-utilization strategies, and virtual-key rate limits.
- **Why not deploy as auth authority:** ALO Labs must remain the single source of truth for identity, API keys, ownership boundaries, and audit records.

### 4. New API (`QuantumNous/new-api`)
- **Licensing caution:** Licensed under **AGPL-3.0**. Studying UI concepts is safe; copying source files into ALO Labs would trigger network-copyleft source disclosure obligations. ALO implements its own control plane natively in TypeScript.

### 5. OpenHinge, X-Router, SwayRouter
- **Compliance caution:** Flat-rate consumer subscription bridging via OAuth must never violate provider Terms of Service or bypass per-account quotas. Verify each repository's current `LICENSE` and upstream provider policy before any direct integration.
- **Independent Implementation Decision:** ALO AI Gateway implements its own clean-room TypeScript Universal Auth Center, Credential Pool, Quota Engine, and Automatic Rotation engine directly in `src/server/`.

---

## Components Independently Implemented in ALO AI Gateway

- **Universal Auth Center** (`/admin/ai/providers` view): 5 auth categories (Official OAuth + PKCE, Device Authorization, Encrypted API Key, Explicit CLI Import, No-Auth/Local).
- **Universal Credential Pool:** Multi-account encrypted records with explicit ownership modes (`platform`, `user`, `organization`) and sharing flags.
- **Automatic Token Refresh Lock:** Per-credential single-flight concurrency lock preventing simultaneous refresh races.
- **Quota & Availability Engine:** Standardized 8-state status model (`AVAILABLE`, `LOW_QUOTA`, `RATE_LIMITED`, `QUOTA_EXHAUSTED`, `TOKEN_EXPIRED`, `AUTH_REVOKED`, `PROVIDER_OFFLINE`, `UNKNOWN`) with reservation tracking and zero fabricated balances.
- **Automatic Rotation Engine:** 7 configurable strategies (`quota_aware_priority`, `least_recently_used`, `lowest_utilization`, `weighted_round_robin`, `health_based`, `provider_affinity`, `cost_aware`) preserving the single ALO API key and capability requirements.
