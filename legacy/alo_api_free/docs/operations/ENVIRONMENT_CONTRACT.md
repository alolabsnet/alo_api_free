# Environment Contract (Directive §20)

Every variable read from `process.env` in server/frontend code, verified by
extraction (`process.env.<NAME>` scan) and cross-checked against
`.env.example` on 2026-12-27. Sensitivity: **S** = secret — never commit,
never share in chat. Production-required means the production boot/behavior
depends on it.

| Variable | Purpose | Required | Default when unset | Sensitivity |
|---|---|---|---|---|
| `NODE_ENV` | `production` enables HSTS, encryption-key fail-fast, claim lockout | Production: must be `production` | development behavior | — |
| `PORT` | Listen port (`startServer`, binds 0.0.0.0) | No | `3000` | — |
| `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` | AES-256-GCM key for stored provider credentials | **Production: required (boot fails without it)** | dev: generated per-process (credentials lost on restart) | **S** |
| `ALO_ADMIN_PASSCODE` | Admin login passcode (env-managed admin) | Production: recommended; alternative is one-time claim flow | claim flow via `/api/auth/claim-admin` | **S** |
| `APP_URL` | Canonical origin for gateway URL + CORS candidates | No | `https://ai.alolabs.net` (display), CORS derives from request host rules | — |
| `ALO_AI_GATEWAY_URL` | Explicit gateway URL shown to clients/docs; takes precedence over `APP_URL` | No | falls back to `APP_URL` chain | — |
| `ALO_APP_URL` | Additional CORS origin candidate | No | — | — |
| `ALO_CORS_ORIGINS` | Extra comma-separated CORS origins | No | — | — |
| `TRUST_PROXY` | Express `trust proxy` hops for correct client-IP behind proxies | Set explicitly if >1 proxy hop | `1` | — (mis-set weakens rate-limit IP accuracy) |
| `ALO_GATEWAY_DATA_DIR` | State directory (`gateway-state.json` lives here) | No | `./data` | Path only |
| `GATEWAY_DATA_DIR` | Legacy alias for `ALO_GATEWAY_DATA_DIR` (fallback when the former is unset) | No — deprecated | — | Path only |
| `ALO_CODE_WORKSPACE_ROOT` | Code Agent workspace root | No | `<dataDir>/code-workspaces` | Path only |
| `GEMINI_API_KEY` | Env credential for `gemini`-type providers | Only if using env-managed Gemini | stored credentials used instead | **S** |
| `OPENROUTER_API_KEY` | Env credential for `openrouter`-type providers | Only if env-managed OpenRouter | stored credentials | **S** |
| `ANTHROPIC_API_KEY` | Env credential for `anthropic`-type providers | Only if env-managed Anthropic | stored credentials | **S** |
| `OPENAI_API_KEY` | Env credential fallback for OpenAI-type providers | Only if env-managed OpenAI | stored credentials | **S** |
| `GEMINI_TIMEOUT_MS` | Gemini request timeout (clamped 1 s–10 min) | No | `120000` | — |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | Google OAuth app for device/PKCE credential flows | Only for Google OAuth catalog entries | catalog entries needing them are unavailable | **S** (secret) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth app for device/PKCE flows | Only for GitHub OAuth catalog entries | unavailable without | **S** (secret) |
| `OLLAMA_BASE_URL` | Seed URL for local Ollama provider | No | `http://127.0.0.1:11434` | — |
| `VLLM_BASE_URL` | Seed URL for local vLLM provider | No (empty = provider seeded unconfigured) | empty | — |
| `ALO_API_KEY` | **Not server configuration.** Appears only as a client-side placeholder in DocsView examples (end users export it in their own apps, e.g. Claude Code) | — | — | Client-held secret pattern |
| `PATH` | Inherited process PATH; passed through to Code Agent command execution env | — (platform-provided) | OS default | — |

## Dynamic provider env mapping (added with owner's mainline env-mapping work)

Beyond the statically-read variables above, `resolveProviderApiKey`
(`src/server/providers.ts`) and `syncEnvProviderFlags` (`src/server/store.ts`)
resolve a provider's env credential by **hostname** via `HOST_ENV_KEY_MAP`.
Precedence: explicitly stored per-provider credential first, then the
host-matched env var. Because access is `process.env[mappedName]`, static
extraction scans cannot see these names — this table is the contract:

| Provider host | Env var |
|---|---|
| generativelanguage.googleapis.com | `GEMINI_API_KEY` |
| openrouter.ai | `OPENROUTER_API_KEY` |
| api.anthropic.com | `ANTHROPIC_API_KEY` |
| api.openai.com | `OPENAI_API_KEY` |
| api.groq.com | `GROQ_API_KEY` |
| api.cerebras.ai | `CEREBRAS_API_KEY` |
| models.inference.ai.azure.com | `GITHUB_MODELS_TOKEN` |
| api.mistral.ai | `MISTRAL_API_KEY` |
| api.cohere.ai | `COHERE_API_KEY` |
| integrate.api.nvidia.com | `NVIDIA_API_KEY` |
| router.huggingface.co | `HF_TOKEN` |
| api.elevenlabs.io | `ELEVENLABS_API_KEY` |
| api.tavily.com | `TAVILY_API_KEY` |
| api.sambanova.ai | `SAMBANOVA_API_KEY` |
| api.siliconflow.cn | `SILICONFLOW_API_KEY` |
| llm.chutes.ai | `CHUTES_API_KEY` |
| api.cloudflare.com | `CLOUDFLARE_API_TOKEN` |
| api.together.xyz | `TOGETHER_API_KEY` |
| api.fireworks.ai | `FIREWORKS_API_KEY` |
| api.deepseek.com | `DEEPSEEK_API_KEY` |
| api.x.ai | `XAI_API_KEY` |
| api-inference.modelscope.cn | `MODELSCOPE_API_KEY` |
| api.scaleway.ai | `SCW_SECRET_KEY` |
| api.kilo.ai | `KILO_API_KEY` |
| api.unorouter.com | `UNOROUTER_API_KEY` |
| api.novita.ai | `NOVITA_API_KEY` |
| api.tokenfactory.nebius.com | `NEBIUS_API_KEY` |

All values are secrets (**S**). Providers whose host is not in the map use
stored credentials only.

Startup validation: production boot asserts the encryption key (fails fast);
`/ready` reports provider configuration separately from liveness.
Config schema validation also applies to persisted state (load-time
backfills + structural guards) and backup restore (Zod schemas).

Drift rule: when adding a `process.env` read, add the row here and to
`.env.example` in the same commit (Phase-2-established convention, kept by
extraction-diff checks in audits).

## Alerting (added with OBS-ALERT)

| Variable | Purpose | Required | Default when unset | Sensitivity |
|---|---|---|---|---|
| `ALO_ALERT_WEBHOOK_URL` | HTTPS webhook that receives alert open/reminder/resolve notifications. Must be `https://`, no embedded credentials; delivery uses the SSRF-safe HTTP client. | No | No external channel (alerts are still recorded in history and the audit log) | S — treat the URL as a secret if it embeds a token |
| `ALO_ALERT_EVAL_INTERVAL_SECONDS` | Interval for periodic alert evaluation. `0` disables the timer (use `POST /admin/alerts/evaluate`). Minimum effective value 10. | No | `60` | — |
