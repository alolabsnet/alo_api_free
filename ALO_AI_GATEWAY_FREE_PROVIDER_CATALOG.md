# ALO AI Gateway — Free Provider Catalog (Directive Part 3)

Date: 2026-12-27 · Source of truth: `src/server/providerPresets.ts` (49 presets, admin UI renders the same data).

## Honesty rules

- **Access class describes the documented access model, not a promise of free inference for your account.** Free-tier eligibility, quotas and billing linkage are decided by each provider per account. The gateway never invents quota numbers.
- Classes: `FREE_NO_AUTH` (documented no-key access), `FREE_OAUTH`, `FREE_API_KEY` (free tier exists, key required), `PAID_API`, `LOCAL` (self-hosted on your machine/network), `TRIAL_OR_LIMITED`, `UNVERIFIED`, `UNAVAILABLE`.
- Only **Pollinations** carries an explicit `FREE_NO_AUTH` preset (documented zero-friction API; optional key). Every other non-local preset is conservatively `FREE_API_KEY` — `presetAccessClass()` never infers no-auth access.
- Anything not listed here is `UNVERIFIED` by definition. The gateway **never** reverse-engineers consumer web UIs, scrapes cookies, or collects provider passwords. OAuth connection ≠ free inference eligibility.
- Live status for every row in this environment: **NOT TESTED** (no authorized credentials were available during the audit — see `ALO_AI_GATEWAY_PROVIDER_VERIFICATION.md`). Rows become confirmed only when an operator connects credentials and a health check passes in *their* deployment.

## Catalog (generated from the preset registry)

| Provider | Preset | Access class | Tier | Base URL | Key required | Notes |
|---|---|---|---|---|---|---|
| Cerebras Inference | `cerebras` | FREE_API_KEY | free_and_paid | `https://api.cerebras.ai/v1` | yes | Free daily token tier for high-speed Llama and Qwen inference. |
| Chutes AI | `chutes` | FREE_API_KEY | free_and_paid | `https://llm.chutes.ai/v1` | yes | Serverless open-source model hosting with free/low-cost options. |
| Cloudflare Workers AI | `cloudflare_ai` | FREE_API_KEY | free_and_paid | `https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1` | yes | 10,000 free Neurons/day. Replace ACCOUNT_ID in Base URL with your Cloudflare ID. |
| Cohere | `cohere` | FREE_API_KEY | free_and_paid | `https://api.cohere.ai/compatibility/v1` | yes | Free trial API key for Command, Embed, and Rerank models (non-commercial RPM). |
| Custom OpenAI-Compatible API | `custom_openai` | FREE_API_KEY | free_and_paid | `https://api.example.com/v1` | yes | Add ANY free or paid OpenAI-compatible endpoint (HTTPS or local loopback). |
| DeepInfra | `deepinfra` | FREE_API_KEY | free_and_paid | `https://api.deepinfra.com/v1/openai` | yes | Low-cost open-weight model hosting with OpenAI-compatible API. |
| Fireworks AI | `fireworks` | FREE_API_KEY | free_and_paid | `https://api.fireworks.ai/inference/v1` | yes | Fast serverless open-weight inference with free starter credits. |
| GitHub Models | `github_models` | FREE_API_KEY | free_tier | `https://models.inference.ai.azure.com` | yes | Free rate-limited developer tier using a GitHub Personal Access Token. |
| Glama AI Gateway | `glama` | FREE_API_KEY | free_and_paid | `https://glama.ai/api/gateway/openai/v1` | yes | OpenAI-compatible LLM & MCP gateway supporting multiple providers. |
| Google Gemini API | `gemini` | FREE_API_KEY | free_and_paid | `https://generativelanguage.googleapis.com` | yes | Free model-dependent quota via Google AI Studio API keys. |
| Groq | `groq` | FREE_API_KEY | free_and_paid | `https://api.groq.com/openai/v1` | yes | Generous free RPM/RPD tier for ultra-fast Llama, Qwen, DeepSeek & Whisper models. |
| Hugging Face Router | `huggingface` | FREE_API_KEY | free_and_paid | `https://router.huggingface.co/v1` | yes | Monthly free inference credits across hundreds of open-weight models. |
| Kilo Gateway | `kilo_gateway` | FREE_API_KEY | free_and_paid | `https://api.kilo.ai/api/gateway` | yes | Unified OpenAI-compatible gateway offering designated `:free` model routes. |
| LLM7.io | `llm7` | FREE_API_KEY | free_tier | `https://api.llm7.io/v1` | no | Anonymous rate-limited free OpenAI-compatible tier with optional token upgrade. |
| MiniMax | `minimax` | FREE_API_KEY | free_and_paid | `https://api.minimax.io/v1` | yes | OpenAI-compatible MiniMax text and thinking API. |
| Mistral AI | `mistral` | FREE_API_KEY | free_and_paid | `https://api.mistral.ai/v1` | yes | Free Experiment tier with rate limits for Mistral, Codestral & Pixtral. |
| ModelScope (Alibaba) | `modelscope` | FREE_API_KEY | free_tier | `https://api-inference.modelscope.cn/v1` | yes | Permanent free daily API-Inference quota for Qwen, DeepSeek & GLM open models. |
| Moonshot (Kimi) | `moonshot` | FREE_API_KEY | free_and_paid | `https://api.moonshot.ai/v1` | yes | Long-context Kimi coding and reasoning models (OpenAI-compatible). |
| Nebius Token Factory | `nebius` | FREE_API_KEY | free_and_paid | `https://api.tokenfactory.nebius.com/v1` | yes | Free sign-up testing credits for Llama, DeepSeek & Qwen open models. |
| Novita AI | `novita` | FREE_API_KEY | free_and_paid | `https://api.novita.ai/openai/v1` | yes | Trial/onboarding credits plus low-cost serverless open-weight model API. |
| NVIDIA NIM | `nvidia_nim` | FREE_API_KEY | free_and_paid | `https://integrate.api.nvidia.com/v1` | yes | Free developer credits for Llama, DeepSeek, Qwen, Mistral & Nemotron models. |
| OpenCode (Zen) | `opencode` | FREE_API_KEY | free_and_paid | `https://opencode.ai/zen/v1` | yes | Hosted model gateway endpoint template. Confirm live reachability with the provider health check after creating the provider. |
| OpenRouter | `openrouter` | FREE_API_KEY | free_and_paid | `https://openrouter.ai/api/v1` | yes | Dozens of `:free` ($0/token) models plus live pricing across 200+ hosted models. |
| Qwen (DashScope) | `qwen_dashscope` | FREE_API_KEY | free_and_paid | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | yes | Free starter token quota across Qwen coding and multimodal models. |
| Requesty | `requesty` | FREE_API_KEY | free_and_paid | `https://router.requesty.ai/v1` | yes | Unified OpenAI-compatible router with fallback and usage tracking. |
| SambaNova Cloud | `sambanova` | FREE_API_KEY | free_and_paid | `https://api.sambanova.ai/v1` | yes | Free tier rate-limited fast inference for Llama & DeepSeek models. |
| Scaleway Generative APIs | `scaleway` | FREE_API_KEY | free_and_paid | `https://api.scaleway.ai/v1` | yes | 1,000,000 free tokens allowance on EU GDPR-compliant OpenAI-compatible endpoints. |
| SiliconFlow | `siliconflow` | FREE_API_KEY | free_and_paid | `https://api.siliconflow.cn/v1` | yes | Selected open-weight models offered at zero price with account rate limits. |
| Together AI | `together` | FREE_API_KEY | free_and_paid | `https://api.together.xyz/v1` | yes | Starter credits & fast open-weight model catalog (Llama, DeepSeek, Qwen). |
| UnoRouter | `unorouter` | FREE_API_KEY | free_and_paid | `https://api.unorouter.com/v1` | yes | Community multi-protocol router referenced by awesome-freellm-apis. |
| Z.ai / Zhipu GLM | `zhipu_glm` | FREE_API_KEY | free_and_paid | `https://open.bigmodel.cn/api/paas/v4` | yes | Offers free GLM Flash models alongside paid flagship GLM tiers. |
| Pollinations.ai | `pollinations` | FREE_NO_AUTH | free_tier | `https://gen.pollinations.ai/v1` | no | Free zero-friction OpenAI-compatible text/multimodal API (optional key at enter.pollinations.ai). |
| FreeLLMAPI Proxy | `freellmapi_proxy` | LOCAL | local | `http://127.0.0.1:3001/v1` | no | Connect a self-hosted FreeLLMAPI instance as an OpenAI-compatible upstream. |
| Jan.ai (Local) | `jan_local` | LOCAL | local | `http://127.0.0.1:1337/v1` | no | 100% free offline desktop AI with built-in OpenAI-compatible local server. |
| KoboldCpp (Local) | `koboldcpp` | LOCAL | local | `http://127.0.0.1:5001/v1` | no | Single-binary free GGUF local inference server with OpenAI compatibility. |
| LiteLLM Proxy | `litellm_proxy` | LOCAL | local | `http://127.0.0.1:4000/v1` | no | Connect a self-hosted LiteLLM proxy serving 100+ upstream providers. |
| llama.cpp Server | `llamacpp` | LOCAL | local | `http://127.0.0.1:8080/v1` | no | Lightweight GGUF local server on CPU/GPU with OpenAI compatibility. |
| LM Studio (Local) | `lmstudio` | LOCAL | local | `http://127.0.0.1:1234/v1` | no | Local desktop OpenAI-compatible server; no API key required. |
| LocalAI | `localai` | LOCAL | local | `http://127.0.0.1:8081/v1` | no | Drop-in self-hosted OpenAI-compatible local AI stack. |
| Ollama (Local) | `ollama` | LOCAL | local | `http://127.0.0.1:11434` | no | 100% free local open-weight models; zero cloud quota. |
| OmniRoute Proxy | `omniroute_proxy` | LOCAL | local | `http://127.0.0.1:20128/v1` | no | Chain your self-hosted OmniRoute instance directly as an upstream pool. |
| OpenLapwing Proxy | `openlapwing_proxy` | LOCAL | local | `http://127.0.0.1:8399/v1` | no | Local multi-provider free-tier aggregator from the awesome-freellm-apis ecosystem. |
| TabbyAPI (Local GPU) | `tabbyapi` | LOCAL | local | `http://127.0.0.1:5000/v1` | no | Free self-hosted ExLlamaV2 GPU server with OpenAI-compatible endpoint. |
| vLLM (Local GPU) | `vllm` | LOCAL | local | `http://127.0.0.1:8000` | no | High-throughput self-hosted GPU serving via OpenAI-compatible API. |
| Anthropic Claude | `anthropic` | PAID_API | paid | `https://api.anthropic.com/v1` | yes | Metered paid API key required (strictly blocked from silent free-first fallback). |
| DeepSeek | `deepseek` | PAID_API | paid | `https://api.deepseek.com/v1` | yes | Low-cost reasoning and coding models via OpenAI-compatible API. |
| OpenAI | `openai` | PAID_API | paid | `https://api.openai.com/v1` | yes | Metered paid API key required (strictly blocked from silent free-first fallback). |
| Perplexity Sonar | `perplexity` | PAID_API | paid | `https://api.perplexity.ai` | yes | Web-grounded search & answer models via OpenAI-compatible API. |
| xAI (Grok) | `xai` | PAID_API | paid | `https://api.x.ai/v1` | yes | Metered Grok API (occasional developer promo credits). |

## Local engines (gateway must work local-only)

| Engine | Preset | Address (default) | Access class |
|---|---|---|---|
| Ollama | `ollama` | `http://127.0.0.1:11434` | LOCAL |
| vLLM | `vllm` | `http://127.0.0.1:8000/v1` | LOCAL |
| LM Studio | `lmstudio` | `http://127.0.0.1:1234/v1` | LOCAL |
| llama.cpp server | `llamacpp` | `http://127.0.0.1:8080/v1` | LOCAL |
| KoboldCpp | `koboldcpp` | `http://127.0.0.1:5000/v1` | LOCAL |
| Jan | `jan_local` | `http://127.0.0.1:1337/v1` | LOCAL |
| LocalAI / TabbyAPI | `localai` / `tabbyapi` | per install | LOCAL |

`./alo-gateway setup` phase 6 probes the first three defaults and reports reachability without requiring any of them.

## Routing order (free-first, admin-configurable)

local → `FREE_NO_AUTH` → `FREE_OAUTH` → `FREE_API_KEY` → other authorized → paid **only** when an admin separately enables paid models/fallback (default OFF).
Aliases: `alo-auto`, `alo-free`, `alo-free-coding`, `alo-fast`, `alo-reasoning`, `alo-local`, `alo-vision` (+ media: `alo-image`, `alo-video`, `alo-audio`).
