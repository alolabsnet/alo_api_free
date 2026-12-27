/**
 * Open-source gateway/sidecar ecosystem catalog (UnifiedGatewayHub data).
 *
 * Restored 2026-12-27 (see defaultSystemPrompts.ts header). Shape derived
 * from the consumer: src/components/UnifiedGatewayHub.tsx renders name,
 * defaultBaseUrl, standoutFeature, filters on category/name/repo/feature,
 * and "Attach Sidecar" posts an account `{ provider: providerSlug,
 * baseUrl: defaultBaseUrl }` plus a proxy node. Therefore `providerSlug`
 * MUST match the dispatch keys in gatewayEngine.DEFAULT_PROVIDER_URLS (and
 * the sidecar allowances in security/securityPolicy.ts) — every loopback
 * entry below does. Repo attributions were verified against the GitHub API
 * on 2026-12-27 (see docs/RESOURCE_CATALOG.md); `repo` is display/search
 * metadata only and never used for routing.
 */

export type EcosystemCategory =
  | "Free Router"
  | "Coding Gateway"
  | "Local Sidecar"
  | "Enterprise Gateway";

export interface EcosystemGatewayItem {
  id: string;
  name: string;
  repo: string;
  /** Provider id used at dispatch (must exist in DEFAULT_PROVIDER_URLS). */
  providerSlug: string;
  category: EcosystemCategory;
  standoutFeature: string;
  defaultBaseUrl: string;
  defaultPort?: number;
  /** True when the sidecar pools OAuth subscriptions (attach as oauth_proxy). */
  supportsOAuthPool?: boolean;
}

export const ECOSYSTEM_GATEWAYS: EcosystemGatewayItem[] = [
  {
    id: "omniroute",
    name: "OmniRoute",
    repo: "cheaper-inference/OmniRoute",
    providerSlug: "omniroute",
    category: "Free Router",
    standoutFeature:
      "541 providers behind one OpenAI-compatible endpoint (http://localhost:20128/v1) with quota-aware fallback, 22 routing strategies, and token compression.",
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    defaultPort: 20128,
    supportsOAuthPool: true
  },
  {
    id: "9router",
    name: "9Router",
    repo: "decolua/9router",
    providerSlug: "9router",
    category: "Coding Gateway",
    standoutFeature:
      "Connects Claude Code, Codex, Cursor, and Cline to free Claude/GPT/Gemini tiers via 40+ providers with auto-fallback.",
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    defaultPort: 20128,
    supportsOAuthPool: true
  },
  {
    id: "9routerx",
    name: "9RouterX",
    repo: "yanstd888/9routerx",
    providerSlug: "9routerx",
    category: "Coding Gateway",
    standoutFeature:
      "Self-hosted LLM gateway in a single Go binary: 416 providers, auto-failover, reversible token compaction, per-key budgets.",
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    defaultPort: 20128,
    supportsOAuthPool: true
  },
  {
    id: "vansrouter",
    name: "VansRouter",
    repo: "Cael1107/VansRouter",
    providerSlug: "vansrouter",
    category: "Coding Gateway",
    standoutFeature:
      "Model gateway with per-provider cooldowns, account breaker, combo fast-skip, and a health dashboard.",
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    defaultPort: 20128
  },
  {
    id: "freellmapi",
    name: "FreeLLMAPI",
    repo: "tashfeenahmed/freellmapi",
    providerSlug: "freellmapi",
    category: "Free Router",
    standoutFeature:
      "Aggregates dozens of free LLM providers behind one /v1 endpoint with smart routing, automatic failover, and encrypted keys. Personal experimentation only.",
    defaultBaseUrl: "http://127.0.0.1:3456/v1",
    defaultPort: 3456
  },
  {
    id: "free-llm",
    name: "Free LLM Gateway (8787)",
    repo: "malda231125/free-llm-gateway",
    providerSlug: "free-llm",
    category: "Free Router",
    standoutFeature:
      "AI-routed gateway for free LLM APIs — OpenAI-compatible, streaming, key pooling, persistent quota tracking.",
    defaultBaseUrl: "http://127.0.0.1:8787/v1",
    defaultPort: 8787
  },
  {
    id: "free-llm-gateway",
    name: "Free LLM Gateway",
    repo: "MrFadiAi/free-llm-gateway",
    providerSlug: "free-llm-gateway",
    category: "Free Router",
    standoutFeature:
      "Unified OpenAI-compatible API gateway aggregating 14+ free LLM providers with automatic fallback routing, rate-limit tracking, and a web dashboard.",
    defaultBaseUrl: "http://127.0.0.1:3001/v1",
    defaultPort: 3001
  },
  {
    id: "freelane",
    name: "Freelane",
    repo: "trefeon/freelane",
    providerSlug: "freelane",
    category: "Free Router",
    standoutFeature:
      "Keyless free-AI gateway and LLM router: OpenAI/Anthropic-compatible endpoints over anonymous upstream lanes, with an embedded dashboard.",
    defaultBaseUrl: "http://127.0.0.1:4141/v1",
    defaultPort: 4141
  },
  {
    id: "cliproxyapi",
    name: "CLIProxyAPI",
    repo: "router-for-me/CLIProxyAPI",
    providerSlug: "cliproxyapi",
    category: "Coding Gateway",
    standoutFeature:
      "Wraps subscription CLIs (Claude Code, Codex, Gemini, Grok) as one OpenAI/Gemini/Claude/Codex-compatible API service.",
    defaultBaseUrl: "http://127.0.0.1:8317/v1",
    defaultPort: 8317,
    supportsOAuthPool: true
  },
  {
    id: "aiclient2api",
    name: "AIClient2API",
    repo: "justlovemaki/AIClient2API",
    providerSlug: "aiclient2api",
    category: "Coding Gateway",
    standoutFeature:
      "Self-hosted multi-protocol AI API proxy (OpenAI/Claude/Gemini conversion) with provider pools, smart routing, and automatic failover.",
    defaultBaseUrl: "http://127.0.0.1:3002/v1",
    defaultPort: 3002,
    supportsOAuthPool: true
  },
  {
    id: "magpie",
    name: "Magpie",
    repo: "openbenpayai/magpie-plus",
    providerSlug: "magpie",
    category: "Local Sidecar",
    standoutFeature: "Lightweight local proxy for LLM APIs running on the same host.",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    defaultPort: 8080
  },
  {
    id: "litellm",
    name: "LiteLLM",
    repo: "BerriAI/litellm",
    providerSlug: "litellm",
    category: "Enterprise Gateway",
    standoutFeature:
      "The widely used 100+ provider proxy with budgets, per-key management, load balancing, guardrails, and logging.",
    defaultBaseUrl: "http://127.0.0.1:4000/v1",
    defaultPort: 4000
  },
  {
    id: "gomodel",
    name: "GoModel",
    repo: "ENTERPILOT/GoModel",
    providerSlug: "gomodel",
    category: "Enterprise Gateway",
    standoutFeature:
      "Go AI gateway with unified OpenAI/Gemini/Anthropic APIs, observability, guardrails, streaming, and sticky sessions.",
    defaultBaseUrl: "http://127.0.0.1:8088/v1",
    defaultPort: 8088
  },
  {
    id: "routellm",
    name: "RouteLLM",
    repo: "lm-sys/RouteLLM",
    providerSlug: "routellm",
    category: "Local Sidecar",
    standoutFeature:
      "Cost-aware LLM routing framework (strong/weak model routers) that minimizes cost at a fixed quality level.",
    defaultBaseUrl: "http://127.0.0.1:6060/v1",
    defaultPort: 6060
  },
  {
    id: "clawrouter",
    name: "ClawRouter",
    repo: "BlockRunAI/ClawRouter",
    providerSlug: "clawrouter",
    category: "Enterprise Gateway",
    standoutFeature:
      "Agent-native LLM router: every frontier model behind one wallet with sub-millisecond local routing.",
    defaultBaseUrl: "http://127.0.0.1:8402/v1",
    defaultPort: 8402
  },
  {
    id: "orcarouter",
    name: "OrcaRouter Lite",
    repo: "Continuum-AI-Corp/OrcaRouter-Lite",
    providerSlug: "orcarouter",
    category: "Local Sidecar",
    standoutFeature:
      "Self-hosted OpenAI-compatible LLM router (BYOK, streaming) with a managed fleet safety net.",
    defaultBaseUrl: "http://127.0.0.1:3100/v1",
    defaultPort: 3100
  },
  {
    id: "bifrost",
    name: "Bifrost",
    repo: "maximhq/bifrost",
    providerSlug: "bifrost",
    category: "Enterprise Gateway",
    standoutFeature:
      "High-performance Go AI/MCP gateway: 10,000+ models behind one OpenAI-compatible API with failover, semantic caching, virtual keys, and budgets.",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    defaultPort: 8080
  },
  {
    id: "freemodel",
    name: "FreeModel",
    repo: "freemodel.in",
    providerSlug: "freemodel",
    category: "Free Router",
    standoutFeature:
      "Hosted OpenAI-compatible API: 30 models behind one endpoint; free plan includes 1M tokens/month across 6 models.",
    defaultBaseUrl: "https://freemodel.in/v1"
  }
];
