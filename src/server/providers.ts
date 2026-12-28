import type {
  ProviderRecord,
  ModelRecord,
  GatewayDatabaseState,
  UnifiedInferenceRequest,
  UnifiedInferenceResponse,
  DiagnosticCategory,
} from './types.ts';
import { decryptCredential, estimateTokenCount, sanitizeLogMessage } from './security.ts';
import { executeGeminiRequest, executeGeminiStream, probeGeminiHealth } from './gemini.ts';
import { fetchWithTimeout } from './httpClient.ts';
import { elevenLabsDiscoverTtsModels, isSpecialtyProvider, specialtyBase } from './specialtyAdapters.ts';

export interface NormalizedProviderError {
  status: number;
  category: DiagnosticCategory;
  message: string;
  retryable: boolean;
  quotaExhausted: boolean;
}

const HOST_ENV_KEY_MAP: Record<string, string> = {
  'generativelanguage.googleapis.com': 'GEMINI_API_KEY',
  'openrouter.ai': 'OPENROUTER_API_KEY',
  'api.anthropic.com': 'ANTHROPIC_API_KEY',
  'api.openai.com': 'OPENAI_API_KEY',
  'api.groq.com': 'GROQ_API_KEY',
  'api.elevenlabs.io': 'ELEVENLABS_API_KEY',
  'api.tavily.com': 'TAVILY_API_KEY',
  'api.cerebras.ai': 'CEREBRAS_API_KEY',
  'models.inference.ai.azure.com': 'GITHUB_MODELS_TOKEN',
  'api.mistral.ai': 'MISTRAL_API_KEY',
  'api.cohere.ai': 'COHERE_API_KEY',
  'integrate.api.nvidia.com': 'NVIDIA_API_KEY',
  'router.huggingface.co': 'HF_TOKEN',
  'api.sambanova.ai': 'SAMBANOVA_API_KEY',
  'api.siliconflow.cn': 'SILICONFLOW_API_KEY',
  'llm.chutes.ai': 'CHUTES_API_KEY',
  'api.cloudflare.com': 'CLOUDFLARE_API_TOKEN',
  'api.together.xyz': 'TOGETHER_API_KEY',
  'api.fireworks.ai': 'FIREWORKS_API_KEY',
  'api.deepseek.com': 'DEEPSEEK_API_KEY',
  'api.x.ai': 'XAI_API_KEY',
  'api-inference.modelscope.cn': 'MODELSCOPE_API_KEY',
  'api.scaleway.ai': 'SCW_SECRET_KEY',
  'api.kilo.ai': 'KILO_API_KEY',
  'api.unorouter.com': 'UNOROUTER_API_KEY',
  'api.novita.ai': 'NOVITA_API_KEY',
  'api.tokenfactory.nebius.com': 'NEBIUS_API_KEY',
  'api.electronhub.ai': 'ELECTRONHUB_API_KEY',
  'api.inferbase.ai': 'INFERBASE_API_KEY',
  'oai.aihorde.net': 'AI_HORDE_API_KEY',
  'api.jamaibase.com': 'JAMAIBASE_API_KEY',
  'api.aclide.com': 'ACLIDE_API_KEY',
  'api.waterfall.ai': 'WATERFALL_API_KEY',
  'api.tokenreply.com': 'TOKENREPLY_API_KEY',
  'api.agnes.ai': 'AGNES_API_KEY',
  'api.moondream.ai': 'MOONDREAM_API_KEY',
  'api.opentyphoon.ai': 'TYPHOON_API_KEY',
  'api.plugsky.com': 'PLUGSKY_API_KEY',
  'api.hyperbolic.xyz': 'HYPERBOLIC_API_KEY',
  'api.kluster.ai': 'KLUSTER_API_KEY',
  'api.publicai.co': 'PUBLICAI_API_KEY',
  'api.aimlapi.com': 'AIMLAPI_API_KEY',
  'opencode.ai': 'OPENCODE_API_KEY',
};

export function resolveEnvKeyNameForProvider(provider: ProviderRecord): string | null {
  if (provider.type === 'litellm') {
    if (process.env.LITELLM_API_KEY?.trim()) return 'LITELLM_API_KEY';
    if (process.env.LITELLM_MASTER_KEY?.trim()) return 'LITELLM_MASTER_KEY';
  }
  try {
    const host = new URL(provider.baseUrl).hostname.toLowerCase();
    return HOST_ENV_KEY_MAP[host] || null;
  } catch {
    return null;
  }
}

export function resolveProviderApiKey(
  state: GatewayDatabaseState,
  provider: ProviderRecord
): string | null {
  // Prefer an explicitly stored per-provider credential first, then strictly host-matched env secret
  const cred = state.providerCredentials.find((c) => c.providerId === provider.id);
  if (cred) {
    const decrypted = decryptCredential(cred);
    if (decrypted) return decrypted;
  }

  const envName = resolveEnvKeyNameForProvider(provider);
  if (envName) {
    const envVal = process.env[envName]?.trim();
    if (envVal) return envVal;
  }

  return null;
}

function normalizeCleanBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

export function normalizeLiteLLMOrigin(baseUrl: string): string {
  const clean = normalizeCleanBase(baseUrl);
  return clean.replace(/\/v1$/i, '');
}

export function normalizeLiteLLMV1Base(baseUrl: string): string {
  const clean = normalizeCleanBase(baseUrl);
  return clean.endsWith('/v1') ? clean : `${clean}/v1`;
}

function parseLiteLLMTelemetryHeaders(headers: Headers): {
  attemptedRetries?: number;
  attemptedFallbacks?: number;
  modelGroup?: string | null;
  responseCostUsd?: number | null;
} {
  const parseIntHeader = (name: string): number | undefined => {
    const raw = headers.get(name);
    if (raw == null || raw.trim() === '') return undefined;
    const n = Number(raw.trim());
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : undefined;
  };
  const costRaw = headers.get('x-litellm-response-cost');
  const costParsed = costRaw != null && costRaw.trim() !== '' ? Number(costRaw.trim()) : NaN;
  const modelGroup = headers.get('x-litellm-model-group')?.trim() || null;
  const attemptedRetries = parseIntHeader('x-litellm-attempted-retries');
  const attemptedFallbacks = parseIntHeader('x-litellm-attempted-fallbacks');
  return {
    ...(attemptedRetries !== undefined ? { attemptedRetries } : {}),
    ...(attemptedFallbacks !== undefined ? { attemptedFallbacks } : {}),
    modelGroup,
    responseCostUsd: Number.isFinite(costParsed) && costParsed >= 0 ? costParsed : null,
  };
}

export function normalizeProviderError(
  err: unknown,
  provider: ProviderRecord
): NormalizedProviderError {
  const e = err as Error & { status?: number; statusCode?: number; code?: string };
  const rawMessage = sanitizeLogMessage(e?.message || String(err));
  const status = e?.status || e?.statusCode || 503;

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|unauthorized/i.test(rawMessage)) {
    return {
      status: status === 403 ? 403 : 401,
      category: 'provider_credentials',
      message: rawMessage,
      retryable: false,
      quotaExhausted: false,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return {
      status: 429,
      category: 'provider_quota',
      message: rawMessage,
      retryable: true,
      quotaExhausted: true,
    };
  }
  if (/timed out|timeout/i.test(rawMessage)) {
    return {
      status: 504,
      category: provider.isLocal ? 'local_inference' : 'provider_availability',
      message: rawMessage,
      retryable: true,
      quotaExhausted: false,
    };
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|abort/i.test(rawMessage)) {
    return {
      status: 503,
      category: provider.isLocal ? 'local_inference' : 'network_or_tls',
      message: rawMessage,
      retryable: true,
      quotaExhausted: false,
    };
  }
  if (status >= 500 && status <= 504) {
    return {
      status,
      category: provider.isLocal ? 'local_inference' : 'provider_availability',
      message: rawMessage,
      retryable: true,
      quotaExhausted: false,
    };
  }
  if (status === 400 || status === 404) {
    return {
      status,
      category: 'request_translation',
      message: rawMessage,
      retryable: false,
      quotaExhausted: false,
    };
  }
  return {
    status: 503,
    category: 'provider_availability',
    message: rawMessage,
    retryable: true,
    quotaExhausted: false,
  };
}

export async function checkProviderHealth(
  state: GatewayDatabaseState,
  provider: ProviderRecord
): Promise<{
  status: ProviderRecord['healthStatus'];
  message: string;
  latencyMs: number;
  httpStatus: number;
  retryAfterSeconds?: number;
}> {
  const apiKey = resolveProviderApiKey(state, provider);

  if (provider.requiresApiKey && !apiKey) {
    return {
      status: 'unconfigured',
      message: `No API credential configured for ${provider.name}.`,
      latencyMs: 0,
      httpStatus: 401,
    };
  }

  if (provider.type === 'gemini') {
    const res = await probeGeminiHealth(apiKey || undefined);
    return {
      status: res.healthy ? 'healthy' : res.status === 429 ? 'degraded' : 'offline',
      message: res.message,
      latencyMs: res.latencyMs,
      httpStatus: res.status,
    };
  }

  if (provider.type === 'tavily') {
    // Tavily exposes no free, side-effect-free health endpoint (every search
    // consumes credits). Report honestly instead of spending credits to probe.
    return {
      status: 'unknown',
      message: 'Tavily has no free health endpoint; the key is validated on the first search request.',
      latencyMs: 0,
      httpStatus: 0,
    };
  }

  const started = Date.now();
  try {
    let url = '';
    const headers: Record<string, string> = {};
    const cleanBase = normalizeCleanBase(provider.baseUrl);
    if (provider.type === 'elevenlabs') {
      url = `${specialtyBase(provider.baseUrl)}/v1/models`;
      if (apiKey) headers['xi-api-key'] = apiKey;
    } else if (provider.type === 'openrouter') {
      url = `${cleanBase}/models`;
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    } else if (provider.type === 'ollama') {
      url = `${cleanBase}/api/tags`;
    } else if (provider.type === 'vllm') {
      url = cleanBase.endsWith('/v1') ? `${cleanBase}/models` : `${cleanBase}/v1/models`;
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    } else if (provider.type === 'litellm') {
      const origin = normalizeLiteLLMOrigin(provider.baseUrl);
      const v1Base = normalizeLiteLLMV1Base(provider.baseUrl);
      const authHeaders: Record<string, string> = {};
      if (apiKey) authHeaders['Authorization'] = `Bearer ${apiKey}`;

      // Probe LiteLLM native readiness -> liveliness -> /v1/models fallback
      const probes = [
        `${origin}/health/readiness`,
        `${origin}/health/liveliness`,
        `${v1Base}/models`,
      ];
      let lastResp: Response | null = null;
      let lastUrl = probes[0];
      for (const probeUrl of probes) {
        lastUrl = probeUrl;
        const r = await fetchWithTimeout(probeUrl, {
          method: 'GET',
          headers: authHeaders,
          timeoutMs: 6000,
          allowPrivateHosts: provider.isLocal,
        });
        lastResp = r;
        if (r.headers.get('x-alo-request-id')) {
          return {
            status: 'offline',
            message: `Self-loop blocked: ${probeUrl} routes back to ALO AI Gateway itself instead of an independent upstream server.`,
            latencyMs: Date.now() - started,
            httpStatus: 508,
          };
        }
        if (r.ok || r.status === 429 || r.status === 401 || r.status === 403) break;
      }
      const latencyMs = Date.now() - started;
      if (!lastResp) {
        return { status: 'offline', message: `Unable to reach ${provider.name}.`, latencyMs, httpStatus: 503 };
      }
      if (!lastResp.ok) {
        let retryAfterSeconds: number | undefined;
        if (lastResp.status === 429) {
          const ra = lastResp.headers.get('retry-after');
          const asNum = ra ? Number(ra.trim()) : NaN;
          if (Number.isFinite(asNum) && asNum > 0) retryAfterSeconds = Math.ceil(asNum);
        }
        return {
          status: lastResp.status === 429 ? 'degraded' : 'offline',
          message:
            retryAfterSeconds !== undefined
              ? `${provider.name} returned HTTP ${lastResp.status} (Retry-After: ${retryAfterSeconds}s).`
              : `${provider.name} returned HTTP ${lastResp.status} at ${lastUrl}.`,
          latencyMs,
          httpStatus: lastResp.status,
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        };
      }
      const ct = (lastResp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        return {
          status: 'offline',
          message: `${provider.name} returned an HTML web page instead of a JSON API response.`,
          latencyMs,
          httpStatus: 502,
        };
      }
      return {
        status: 'healthy',
        message: `Connected to LiteLLM router (${lastUrl.replace(origin, '') || '/'}) in ${latencyMs} ms.`,
        latencyMs,
        httpStatus: lastResp.status,
      };
    } else if (provider.type === 'anthropic') {
      url = cleanBase.endsWith('/v1') ? `${cleanBase}/models` : `${cleanBase}/v1/models`;
      if (apiKey) headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      url = `${cleanBase}/models`;
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const resp = await fetchWithTimeout(url, {
      method: 'GET',
      headers,
      timeoutMs: 8000,
      allowPrivateHosts: provider.isLocal,
    });
    const latencyMs = Date.now() - started;

    // Self-loop guard: never treat ALO AI Gateway's own proxied response (e.g. nginx on :8080) as a healthy upstream.
    if (resp.headers.get('x-alo-request-id')) {
      return {
        status: 'offline',
        message: `Self-loop blocked: ${url} routes back to ALO AI Gateway itself instead of an independent upstream server.`,
        latencyMs,
        httpStatus: 508,
      };
    }

    if (!resp.ok) {
      let retryAfterSeconds: number | undefined;
      if (resp.status === 429) {
        const raHeader = resp.headers.get('retry-after');
        if (raHeader) {
          const asNum = Number(raHeader.trim());
          if (Number.isFinite(asNum) && asNum > 0) {
            retryAfterSeconds = Math.ceil(asNum);
          } else {
            const asDate = Date.parse(raHeader);
            if (Number.isFinite(asDate) && asDate > Date.now()) {
              retryAfterSeconds = Math.ceil((asDate - Date.now()) / 1000);
            }
          }
        }
      }
      return {
        status: resp.status === 429 ? 'degraded' : 'offline',
        message:
          retryAfterSeconds !== undefined
            ? `${provider.name} returned HTTP ${resp.status} (Retry-After: ${retryAfterSeconds}s).`
            : `${provider.name} returned HTTP ${resp.status}.`,
        latencyMs,
        httpStatus: resp.status,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      };
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      return {
        status: 'offline',
        message: `${provider.name} returned an HTML web page instead of a JSON API response.`,
        latencyMs,
        httpStatus: 502,
      };
    }

    return {
      status: 'healthy',
      message: `Connected to ${provider.name} in ${latencyMs} ms.`,
      latencyMs,
      httpStatus: resp.status,
    };
  } catch (err) {
    return {
      status: 'offline',
      message: sanitizeLogMessage((err as Error).message || `Unable to reach ${provider.name}.`),
      latencyMs: Date.now() - started,
      httpStatus: 503,
    };
  }
}

export async function discoverModelsFromProvider(
  state: GatewayDatabaseState,
  provider: ProviderRecord
): Promise<{
  discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[];
  message: string;
}> {
  const apiKey = resolveProviderApiKey(state, provider);

  if (provider.type === 'gemini') {
    if (!apiKey) {
      return { discovered: [], message: 'GEMINI_API_KEY is not configured.' };
    }
    // Live verified catalog of supported modern Gemini models (never deprecated 1.5/pro models)
    const now = new Date().toISOString();
    const candidates: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = [
      {
        id: 'gemini:gemini-helium',
        providerId: provider.id,
        providerModelId: 'gemini-helium',
        displayName: 'Gemini Helium',
        classification: 'free_restricted',
        validationStatus: 'pending',
        enabled: true,
        contextWindow: 1048576,
        inputModalities: ['text', 'image', 'audio', 'video', 'document'],
        outputModalities: ['text'],
        capabilities: { toolCalling: true, vision: true, streaming: true, reasoning: true, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
          note: 'Free-tier availability depends on Google AI project limits.',
          source: 'policy_note',
        },
        rateLimitNote: 'Project RPM/RPD limit applies.',
        availability: 'unverified',
        priority: 10,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-auto', 'alo-free', 'alo-coding'],
        notes: 'Discovered from ALO Gemini adapter catalog.',
      },
      {
        id: 'gemini:gemini-3.5-flash-lite',
        providerId: provider.id,
        providerModelId: 'gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash Lite',
        classification: 'free_restricted',
        validationStatus: 'pending',
        enabled: true,
        contextWindow: 1048576,
        inputModalities: ['text', 'image', 'audio'],
        outputModalities: ['text'],
        capabilities: { toolCalling: true, vision: true, streaming: true, reasoning: false, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
          note: 'Low-latency tier; verify account quota.',
          source: 'policy_note',
        },
        rateLimitNote: 'Project RPM/RPD limit applies.',
        availability: 'unverified',
        priority: 15,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-fast', 'alo-free'],
        notes: 'Discovered from ALO Gemini adapter catalog.',
      },
      {
        id: 'gemini:gemini-4-neon',
        providerId: provider.id,
        providerModelId: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        classification: 'paid_hosted',
        validationStatus: 'pending',
        enabled: true,
        contextWindow: 1048576,
        inputModalities: ['text', 'image', 'audio', 'video', 'document'],
        outputModalities: ['text'],
        capabilities: { toolCalling: true, vision: true, streaming: true, reasoning: true, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
          note: 'Requires billing-enabled API key.',
          source: 'policy_note',
        },
        rateLimitNote: 'Paid-tier billing key required.',
        availability: 'unverified',
        priority: 50,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-coding'],
        notes: 'Complex coding & STEM model.',
      },
      {
        id: 'gemini:gemini-4-carbon',
        providerId: provider.id,
        providerModelId: 'gemini-4-carbon',
        displayName: 'Gemini 4 Carbon (High Thinking)',
        classification: 'paid_hosted',
        validationStatus: 'pending',
        enabled: true,
        contextWindow: 1048576,
        inputModalities: ['text', 'image', 'document'],
        outputModalities: ['text'],
        capabilities: { toolCalling: true, vision: true, streaming: true, reasoning: true, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
          note: 'Requires billing-enabled API key; high thinking enabled.',
          source: 'policy_note',
        },
        rateLimitNote: 'Paid-tier billing key required.',
        availability: 'unverified',
        priority: 60,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-reasoning'],
        notes: 'Deep architectural reasoning.',
      },
      {
        id: 'gemini:gemini-decision-2',
        providerId: provider.id,
        providerModelId: 'gemini-decision-2',
        displayName: 'Gemini Decision 2',
        classification: 'free_restricted',
        validationStatus: 'pending',
        enabled: true,
        contextWindow: 262144,
        inputModalities: ['text', 'image', 'audio', 'video', 'document'],
        outputModalities: ['calibrated_probabilities'],
        capabilities: { toolCalling: false, vision: true, streaming: false, reasoning: false, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: null,
          outputPerMillionUsd: 0,
          note: 'Zero generated output tokens via Decisions API.',
          source: 'policy_note',
        },
        rateLimitNote: 'Up to 1,000 batched questions per call.',
        availability: 'unverified',
        priority: 5,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: [],
        notes: 'Routing, safety gates, and rubric scoring.',
      },
    ];
    return { discovered: candidates, message: `Refreshed ${candidates.length} Gemini catalog entries (pending live validation).` };
  }

  try {
    if (provider.type === 'openrouter') {
      const cleanBase = normalizeCleanBase(provider.baseUrl);
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const resp = await fetchWithTimeout(`${cleanBase}/models`, {
        headers,
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      });
      if (!resp.ok) throw new Error(`OpenRouter /models returned HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
          architecture?: { input_modalities?: string[]; output_modalities?: string[] };
          supported_parameters?: string[];
        }>;
      };
      const items = json.data || [];
      const now = new Date().toISOString();
      // Prioritize live zero-priced models first, cap import at 30 so registry stays crisp
      const sorted = items
        .map((m) => {
          const promptPrice = Number(m.pricing?.prompt ?? NaN);
          const compPrice = Number(m.pricing?.completion ?? NaN);
          const isZero = promptPrice === 0 && compPrice === 0;
          return { m, promptPrice, compPrice, isZero };
        })
        .sort((a, b) => Number(b.isZero) - Number(a.isZero))
        .slice(0, 30);

      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = sorted.map(({ m, promptPrice, compPrice, isZero }) => ({
        id: `openrouter:${m.id}`,
        providerId: provider.id,
        providerModelId: m.id,
        displayName: m.name || m.id,
        classification: isZero ? 'free_restricted' : 'paid_hosted',
        validationStatus: 'pending',
        enabled: false, // Per spec: new discovered models never auto-enable
        contextWindow: m.context_length || 32768,
        inputModalities: m.architecture?.input_modalities || ['text'],
        outputModalities: m.architecture?.output_modalities || ['text'],
        capabilities: {
          toolCalling: Boolean(m.supported_parameters?.includes('tools')),
          vision: Boolean(m.architecture?.input_modalities?.includes('image')),
          streaming: true,
          reasoning: Boolean(m.supported_parameters?.includes('reasoning')),
          structuredOutput: Boolean(m.supported_parameters?.includes('response_format')),
        },
        pricing: {
          inputPerMillionUsd: Number.isFinite(promptPrice) ? promptPrice * 1_000_000 : null,
          outputPerMillionUsd: Number.isFinite(compPrice) ? compPrice * 1_000_000 : null,
          note: isZero
            ? 'OpenRouter metadata reports $0/token (subject to upstream free-tier rate limits).'
            : 'OpenRouter metadata reports non-zero per-token pricing.',
          source: 'provider_reported',
        },
        rateLimitNote: isZero ? 'Subject to OpenRouter free-tier RPM/RPD limits.' : 'Metered billing.',
        availability: 'unverified',
        priority: isZero ? 25 : 80,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: [],
        notes: 'Discovered live from OpenRouter /models; awaiting admin approval and probe.',
      }));
      return {
        discovered,
        message: `Discovered ${discovered.length} models from OpenRouter (${sorted.filter((s) => s.isZero).length} zero-priced). All entered pending validation.`,
      };
    }

    if (provider.type === 'ollama') {
      const resp = await fetchWithTimeout(`${provider.baseUrl}/api/tags`, {
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      });
      if (!resp.ok) throw new Error(`Ollama /api/tags returned HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        models?: Array<{ name: string; size?: number; details?: { parameter_size?: string; family?: string } }>;
      };
      const now = new Date().toISOString();
      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = (json.models || []).map((m) => {
        // Capability honesty (production finding 2026-12-28): an embedding
        // model such as nomic-embed-text must never be registered as a chat
        // model. Name-based classification mirrors the generic discovery
        // branch below; the router's kind guard then keeps it out of chat.
        const isEmbedding = /embed/i.test(m.name);
        const isStt = /whisper|transcri|stt/i.test(m.name);
        return {
        id: `ollama:${m.name}`,
        providerId: provider.id,
        providerModelId: m.name,
        displayName: m.name,
        kind: isEmbedding ? 'embeddings' as const : isStt ? 'stt' as const : 'chat' as const,
        classification: 'local',
        validationStatus: 'pending',
        enabled: false,
        contextWindow: 32768,
        inputModalities: ['text'],
        outputModalities: ['text'],
        capabilities: {
          toolCalling: false,
          vision: false,
          streaming: !isEmbedding && !isStt,
          reasoning: false,
          structuredOutput: !isEmbedding && !isStt,
        },
        pricing: {
          inputPerMillionUsd: 0,
          outputPerMillionUsd: 0,
          note: 'Local host inference; bounded by available RAM/CPU/GPU.',
          source: 'policy_note',
        },
        rateLimitNote: 'Local concurrency limit applies.',
        availability: 'unverified',
        priority: 5,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: isEmbedding || isStt ? [] : ['alo-local'],
        notes: `Size: ${m.size ? `${(m.size / 1e9).toFixed(1)} GB` : 'unknown'}.`,
        };
      });
      return {
        discovered,
        message: `Discovered ${discovered.length} local Ollama models. Entered pending validation.`,
      };
    }

    if (provider.type === 'vllm') {
      const cleanBase = normalizeCleanBase(provider.baseUrl);
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const resp = await fetchWithTimeout(cleanBase.endsWith('/v1') ? `${cleanBase}/models` : `${cleanBase}/v1/models`, {
        headers,
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      });
      if (!resp.ok) throw new Error(`vLLM /v1/models returned HTTP ${resp.status}`);
      const json = (await resp.json()) as { data?: Array<{ id: string; max_model_len?: number }> };
      const now = new Date().toISOString();
      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = (json.data || []).map((m) => ({
        id: `vllm:${m.id}`,
        providerId: provider.id,
        providerModelId: m.id,
        displayName: m.id,
        classification: 'local',
        validationStatus: 'pending',
        enabled: false,
        contextWindow: m.max_model_len || 32768,
        inputModalities: ['text'],
        outputModalities: ['text'],
        capabilities: { toolCalling: true, vision: false, streaming: true, reasoning: false, structuredOutput: true },
        pricing: {
          inputPerMillionUsd: 0,
          outputPerMillionUsd: 0,
          note: 'Local GPU inference engine.',
          source: 'policy_note',
        },
        rateLimitNote: 'Local concurrency limit applies.',
        availability: 'unverified',
        priority: 6,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-local'],
        notes: 'Discovered from vLLM /v1/models.',
      }));
      return { discovered, message: `Discovered ${discovered.length} vLLM models. Entered pending validation.` };
    }

    if (provider.type === 'elevenlabs') {
      if (!apiKey) return { discovered: [], message: 'ELEVENLABS_API_KEY / stored credential is not configured.' };
      const models = await elevenLabsDiscoverTtsModels(provider, apiKey);
      const now = new Date().toISOString();
      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = models.map((m) => ({
        id: `elevenlabs:${m.providerModelId}`,
        providerId: provider.id,
        providerModelId: m.providerModelId,
        displayName: m.displayName,
        kind: 'tts',
        classification: 'paid_hosted',
        validationStatus: 'pending',
        enabled: false,
        contextWindow: m.maxInputChars ?? 5000,
        inputModalities: ['text'],
        outputModalities: ['audio'],
        capabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
        pricing: {
          inputPerMillionUsd: 0,
          outputPerMillionUsd: 0,
          note: 'ElevenLabs bills per character by plan; no per-token price is modeled.',
          source: 'policy_note',
        },
        rateLimitNote: 'Plan-based character and concurrency limits.',
        availability: 'unverified',
        priority: 7,
        lastHealthCheckAt: now,
        lastSuccessfulInferenceAt: null,
        aliases: ['alo-audio'],
        notes: 'Discovered from ElevenLabs GET /v1/models (can_do_text_to_speech). Entered pending validation.',
      } as unknown as Omit<ModelRecord, 'createdAt' | 'updatedAt'>));
      return { discovered, message: `Discovered ${discovered.length} ElevenLabs TTS models. Entered pending validation.` };
    }

    if (provider.type === 'tavily') {
      return { discovered: [], message: 'Tavily has no model catalog. Register a model with kind "search" manually.' };
    }

    if (provider.type === 'litellm') {
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const v1Base = normalizeLiteLLMV1Base(provider.baseUrl);
      const origin = normalizeLiteLLMOrigin(provider.baseUrl);
      const now = new Date().toISOString();
      const slug = provider.id.replace(/[^a-zA-Z0-9_-]/g, '');

      // Prefer LiteLLM's rich /model/info catalog; fall back to OpenAI-compatible /v1/models
      const infoResp = await fetchWithTimeout(`${origin}/model/info`, {
        headers,
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      }).catch(() => null);

      if (infoResp && infoResp.ok) {
        const infoJson = (await infoResp.json()) as {
          data?: Array<{
            model_name?: string;
            litellm_params?: { model?: string };
            model_info?: {
              id?: string;
              mode?: string;
              max_input_tokens?: number;
              supports_function_calling?: boolean;
              supports_vision?: boolean;
              supports_reasoning?: boolean;
              input_cost_per_token?: number;
              output_cost_per_token?: number;
            };
          }>;
        };
        const items = (infoJson.data || []).filter((m) => typeof m.model_name === 'string' && m.model_name.trim().length > 0);
        const capped = items.slice(0, 60);
        const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = capped.map((m) => {
          const modelName = m.model_name!.trim();
          const info = m.model_info || {};
          const inPerM = typeof info.input_cost_per_token === 'number' ? info.input_cost_per_token * 1_000_000 : null;
          const outPerM = typeof info.output_cost_per_token === 'number' ? info.output_cost_per_token * 1_000_000 : null;
          const isZeroCost = inPerM === 0 && outPerM === 0;
          const isPaid = (inPerM != null && inPerM > 0) || (outPerM != null && outPerM > 0);
          const classification: ModelRecord['classification'] = provider.isLocal
            ? 'local'
            : isZeroCost
              ? 'free_hosted'
              : isPaid
                ? 'paid_hosted'
                : 'free_restricted';
          return {
            id: `${slug}:${modelName}`,
            providerId: provider.id,
            providerModelId: modelName,
            displayName: modelName,
            classification,
            validationStatus: 'pending',
            enabled: false,
            contextWindow: info.max_input_tokens || 32768,
            inputModalities: info.supports_vision ? ['text', 'image'] : ['text'],
            outputModalities: ['text'],
            capabilities: {
              toolCalling: Boolean(info.supports_function_calling ?? !/embed|whisper|tts|rerank/i.test(modelName)),
              vision: Boolean(info.supports_vision),
              streaming: !/embed|rerank|moderation/i.test(modelName),
              reasoning: Boolean(info.supports_reasoning ?? /r1|reason|think|o1|o3|o4/i.test(modelName)),
              structuredOutput: !/embed|whisper|tts|rerank/i.test(modelName),
            },
            pricing: {
              inputPerMillionUsd: inPerM,
              outputPerMillionUsd: outPerM,
              note:
                inPerM != null || outPerM != null
                  ? 'Reported by LiteLLM /model/info metadata.'
                  : 'LiteLLM upstream router model; verify upstream billing tier.',
              source: inPerM != null || outPerM != null ? 'provider_reported' : 'policy_note',
            },
            rateLimitNote: 'Managed by LiteLLM router retries, cooldowns, and upstream provider limits.',
            availability: 'unverified',
            priority: provider.isLocal ? 3 : isZeroCost ? 12 : 40,
            lastHealthCheckAt: now,
            lastSuccessfulInferenceAt: null,
            aliases: provider.isLocal ? ['alo-local'] : isZeroCost ? ['alo-free'] : [],
            notes: `Discovered via LiteLLM /model/info (upstream adapter); awaiting admin validation.`,
          };
        });
        return {
          discovered,
          message: `Discovered ${discovered.length} model(s) from LiteLLM /model/info. All entered pending validation.`,
        };
      }

      // Fallback: OpenAI-compatible /v1/models
      const resp = await fetchWithTimeout(`${v1Base}/models`, {
        headers,
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      });
      if (!resp.ok) throw new Error(`${provider.name} /models returned HTTP ${resp.status}`);
      const json = (await resp.json()) as { data?: Array<{ id?: string; display_name?: string; context_length?: number }> };
      const capped = (json.data || []).filter((m) => typeof m.id === 'string' && m.id.trim().length > 0).slice(0, 60);
      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = capped.map((m) => {
        const modelId = m.id!.trim();
        return {
          id: `${slug}:${modelId}`,
          providerId: provider.id,
          providerModelId: modelId,
          displayName: m.display_name || modelId,
          classification: provider.isLocal ? 'local' : 'free_restricted',
          validationStatus: 'pending',
          enabled: false,
          contextWindow: m.context_length || 32768,
          inputModalities: ['text'],
          outputModalities: ['text'],
          capabilities: {
            toolCalling: !/embed|whisper|tts|rerank/i.test(modelId),
            vision: /vision|4o|gemini|pixtral|llava|vl|claude-3|claude-4/i.test(modelId),
            streaming: !/embed|rerank|moderation/i.test(modelId),
            reasoning: /r1|reason|think|o1|o3|o4/i.test(modelId),
            structuredOutput: !/embed|whisper|tts|rerank/i.test(modelId),
          },
          pricing: {
            inputPerMillionUsd: provider.isLocal ? 0 : null,
            outputPerMillionUsd: provider.isLocal ? 0 : null,
            note: 'Discovered via LiteLLM /v1/models fallback; verify upstream pricing before enabling.',
            source: 'policy_note',
          },
          rateLimitNote: 'Managed by LiteLLM router retries, cooldowns, and upstream provider limits.',
          availability: 'unverified',
          priority: provider.isLocal ? 3 : 20,
          lastHealthCheckAt: now,
          lastSuccessfulInferenceAt: null,
          aliases: provider.isLocal ? ['alo-local'] : [],
          notes: `Discovered via LiteLLM /v1/models fallback; awaiting admin validation.`,
        };
      });
      return {
        discovered,
        message: `Discovered ${discovered.length} model(s) from LiteLLM /v1/models. All entered pending validation.`,
      };
    }

    if (provider.type === 'openai' || provider.type === 'anthropic') {
      const headers: Record<string, string> = {};
      if (provider.type === 'anthropic') {
        if (apiKey) headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
      const cleanBase = normalizeCleanBase(provider.baseUrl);
      const modelsUrl =
        provider.type === 'anthropic' && !cleanBase.endsWith('/v1')
          ? `${cleanBase}/v1/models`
          : `${cleanBase}/models`;
      const resp = await fetchWithTimeout(modelsUrl, {
        headers,
        timeoutMs: 12000,
        allowPrivateHosts: provider.isLocal,
      });
      if (resp.headers.get('x-alo-request-id')) {
        throw new Error(`Self-loop blocked: ${modelsUrl} routes back to ALO AI Gateway itself.`);
      }
      if (!resp.ok) throw new Error(`${provider.name} /models returned HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        data?: Array<{ id?: string; display_name?: string; context_length?: number; max_model_len?: number; owned_by?: string }>;
        models?: Array<{ id?: string; name?: string; display_name?: string }>;
      };
      const rawItems = (json.data || json.models || []).filter((m) => typeof m.id === 'string' && m.id.trim().length > 0);
      const capped = rawItems.slice(0, 40);
      const now = new Date().toISOString();
      const slug = provider.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const discovered: Omit<ModelRecord, 'createdAt' | 'updatedAt'>[] = capped.map((m) => {
        const modelId = m.id || '';
        const isFreeHint = provider.isLocal || /:free\b|flash|lite|nano|mini|haiku/i.test(modelId);
        const classification: ModelRecord['classification'] = provider.isLocal
          ? 'local'
          : isFreeHint
            ? 'free_restricted'
            : 'paid_hosted';
        return {
          id: `${slug}:${modelId}`,
          providerId: provider.id,
          providerModelId: modelId,
          displayName: m.display_name || (m as { name?: string }).name || modelId,
          classification,
          validationStatus: 'pending',
          enabled: false,
          contextWindow: (m as { context_length?: number; max_model_len?: number }).context_length || (m as { max_model_len?: number }).max_model_len || 32768,
          inputModalities: ['text'],
          outputModalities: ['text'],
          capabilities: {
            toolCalling: !/embed|whisper|tts|rerank|moderation/i.test(modelId),
            vision: /vision|4o|gemini|pixtral|llava|vl|claude-3|claude-4/i.test(modelId),
            streaming: !/embed|rerank|moderation/i.test(modelId),
            reasoning: /r1|reason|think|o1|o3|o4|opus|sonnet/i.test(modelId),
            structuredOutput: !/embed|whisper|tts|rerank/i.test(modelId),
          },
          pricing: {
            inputPerMillionUsd: provider.isLocal ? 0 : null,
            outputPerMillionUsd: provider.isLocal ? 0 : null,
            note: provider.isLocal
              ? 'Local / self-hosted endpoint; zero external token charge.'
              : `Discovered live from ${provider.name} /models. Verify account free-tier or billing status before enabling.`,
            source: 'policy_note',
          },
          rateLimitNote: provider.isLocal ? 'Local hardware limits apply.' : 'Provider account RPM/RPD limits apply.',
          availability: 'unverified',
          priority: provider.isLocal ? 4 : isFreeHint ? 15 : 50,
          lastHealthCheckAt: now,
          lastSuccessfulInferenceAt: null,
          aliases: provider.isLocal ? ['alo-local'] : [],
          notes: `Discovered live from ${provider.name} /models; awaiting admin approval and probe.`,
        };
      });
      return {
        discovered,
        message: `Discovered ${discovered.length} model(s) from ${provider.name}. All entered pending validation.`,
      };
    }

    return { discovered: [], message: `Discovery not yet implemented for provider type ${provider.type}.` };
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error).message || 'Provider discovery failed.');
    throw new Error(msg);
  }
}

export async function executeOpenAICompatibleRequest(
  provider: ProviderRecord,
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  apiKey: string | null,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<UnifiedInferenceResponse> {
  try {
    const cleanBase = normalizeCleanBase(provider.baseUrl);
    const endpoint =
      provider.type === 'litellm'
        ? `${normalizeLiteLLMV1Base(cleanBase)}/chat/completions`
        : (provider.type === 'ollama' || provider.type === 'vllm') && !cleanBase.endsWith('/v1')
          ? `${cleanBase}/v1/chat/completions`
          : `${cleanBase}/chat/completions`;

    const messages: Array<Record<string, unknown>> = [];
    if (req.systemInstruction) {
      messages.push({ role: 'system', content: req.systemInstruction });
    }
    for (const msg of req.messages) {
      if (msg.role === 'tool') {
        const tr = msg.parts.find((p) => p.type === 'tool_result');
        messages.push({
          role: 'tool',
          tool_call_id: tr?.toolUseId || 'call_unknown',
          content: tr?.toolResultContent || '',
        });
      } else {
        const textContent = msg.parts
          .filter((p) => p.type === 'text' && p.text)
          .map((p) => p.text)
          .join('\n');
        const toolUses = msg.parts.filter((p) => p.type === 'tool_use');
        if (toolUses.length > 0 && msg.role === 'assistant') {
          messages.push({
            role: 'assistant',
            content: textContent || null,
            tool_calls: toolUses.map((tu) => ({
              id: tu.toolUseId || `call_${Date.now()}`,
              type: 'function',
              function: {
                name: tu.toolName || 'tool',
                arguments: JSON.stringify(tu.toolInput || {}),
              },
            })),
          });
        } else {
          messages.push({ role: msg.role, content: textContent });
        }
      }
    }

    const body: Record<string, unknown> = {
      model: model.providerModelId,
      messages,
      stream: false,
    };
    if (req.maxTokens) body.max_tokens = req.maxTokens;
    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    if (provider.type === 'litellm') {
      headers['x-litellm-timeout'] = String(Math.max(1, Math.ceil(timeoutMs / 1000)));
    }

    const resp = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      timeoutMs,
      allowPrivateHosts: provider.isLocal,
      signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const err = new Error(`${provider.name} HTTP ${resp.status}: ${sanitizeLogMessage(errText.slice(0, 300))}`);
      (err as Error & { status?: number }).status = resp.status;
      throw err;
    }

    const data = (await resp.json()) as {
      id?: string;
      choices?: Array<{
        message?: {
          content?: string;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
        finish_reason?: string;
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    const choice = data.choices?.[0];
    const text = choice?.message?.content || '';
    const toolCalls = (choice?.message?.tool_calls || []).map((tc, i) => {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        parsedArgs = {};
      }
      return {
        id: tc.id || `call_${i + 1}`,
        name: tc.function?.name || 'tool',
        arguments: parsedArgs,
      };
    });

    const hasUsage = typeof data.usage?.prompt_tokens === 'number';
    const inputTokens = data.usage?.prompt_tokens ?? req.estimatedInputTokens;
    const outputTokens = data.usage?.completion_tokens ?? estimateTokenCount(text);

    const routerTelemetry = provider.type === 'litellm' ? parseLiteLLMTelemetryHeaders(resp.headers) : undefined;
    const estimatedCostUsd =
      routerTelemetry?.responseCostUsd != null
        ? routerTelemetry.responseCostUsd
        : model.pricing?.inputPerMillionUsd != null && model.pricing?.outputPerMillionUsd != null
          ? (inputTokens / 1_000_000) * model.pricing.inputPerMillionUsd +
            (outputTokens / 1_000_000) * model.pricing.outputPerMillionUsd
          : 0;

    return {
      id: data.id || `msg_${Date.now()}`,
      modelId: model.id,
      providerId: provider.id,
      providerModelId: model.providerModelId,
      classification: model.classification,
      isLocal: provider.isLocal,
      text,
      thoughts: [],
      toolCalls,
      stopReason: toolCalls.length > 0 ? 'tool_use' : 'end_turn',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: data.usage?.total_tokens ?? inputTokens + outputTokens,
        source: hasUsage ? 'provider_reported' : 'estimated',
      },
      estimatedCostUsd,
      routerAdapter: provider.type === 'litellm' ? 'litellm' : 'direct',
      ...(routerTelemetry ? { routerTelemetry } : {}),
    };
  } catch (err) {
    // fetchWithTimeout already enforces the deadline; rethrow unwrapped so
    // normalizeProviderError can classify timeouts/aborts accurately.
    throw err;
  }
}

function buildAnthropicMessagesPayload(
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  stream: boolean
): Record<string, unknown> {
  const messages: Array<Record<string, unknown>> = [];
  for (const msg of req.messages) {
    if (msg.role === 'tool') {
      const tr = msg.parts.find((p) => p.type === 'tool_result');
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: tr?.toolUseId || 'tool_unknown',
            content: tr?.toolResultContent || '',
          },
        ],
      });
    } else if (msg.role === 'assistant') {
      const content: Array<Record<string, unknown>> = [];
      for (const p of msg.parts) {
        if (p.type === 'text' && p.text) content.push({ type: 'text', text: p.text });
        if (p.type === 'tool_use') {
          content.push({
            type: 'tool_use',
            id: p.toolUseId || `toolu_${Date.now()}`,
            name: p.toolName || 'tool',
            input: p.toolInput || {},
          });
        }
      }
      if (content.length > 0) messages.push({ role: 'assistant', content });
    } else {
      const text = msg.parts
        .filter((p) => p.type === 'text' && p.text)
        .map((p) => p.text)
        .join('\n');
      messages.push({ role: 'user', content: text });
    }
  }
  const body: Record<string, unknown> = {
    model: model.providerModelId,
    max_tokens: req.maxTokens || 2048,
    messages,
    stream,
  };
  if (req.systemInstruction) body.system = req.systemInstruction;
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
  }
  return body;
}

export async function executeAnthropicRequest(
  provider: ProviderRecord,
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  apiKey: string | null,
  timeoutMs: number
): Promise<UnifiedInferenceResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanBase = normalizeCleanBase(provider.baseUrl);
    const endpoint = cleanBase.endsWith('/v1') ? `${cleanBase}/messages` : `${cleanBase}/v1/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) headers['x-api-key'] = apiKey;

    const resp = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildAnthropicMessagesPayload(model, req, false)),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const err = new Error(`${provider.name} HTTP ${resp.status}: ${sanitizeLogMessage(errText.slice(0, 300))}`);
      (err as Error & { status?: number }).status = resp.status;
      throw err;
    }

    const data = (await resp.json()) as {
      id?: string;
      content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const text = (data.content || [])
      .filter((c) => c.type === 'text' && c.text)
      .map((c) => c.text)
      .join('');
    const toolCalls = (data.content || [])
      .filter((c) => c.type === 'tool_use')
      .map((c, idx) => ({
        id: c.id || `toolu_${idx + 1}`,
        name: c.name || 'tool',
        arguments: c.input || {},
      }));

    const hasUsage = typeof data.usage?.input_tokens === 'number';
    const inputTokens = data.usage?.input_tokens ?? req.estimatedInputTokens;
    const outputTokens = data.usage?.output_tokens ?? estimateTokenCount(text);
    const estimatedCostUsd =
      model.pricing.inputPerMillionUsd != null && model.pricing.outputPerMillionUsd != null
        ? (inputTokens / 1_000_000) * model.pricing.inputPerMillionUsd +
          (outputTokens / 1_000_000) * model.pricing.outputPerMillionUsd
        : 0;

    return {
      id: data.id || `msg_${Date.now()}`,
      modelId: model.id,
      providerId: provider.id,
      providerModelId: model.providerModelId,
      classification: model.classification,
      isLocal: provider.isLocal,
      text,
      thoughts: [],
      toolCalls,
      stopReason: toolCalls.length > 0 ? 'tool_use' : data.stop_reason === 'max_tokens' ? 'max_tokens' : 'end_turn',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        source: hasUsage ? 'provider_reported' : 'estimated',
      },
      estimatedCostUsd,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function* executeAnthropicStream(
  provider: ProviderRecord,
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  apiKey: string | null,
  timeoutMs: number
): AsyncGenerator<
  | { type: 'text'; text: string }
  | { type: 'done'; usage: UnifiedInferenceResponse['usage']; stopReason: UnifiedInferenceResponse['stopReason'] },
  void,
  unknown
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanBase = normalizeCleanBase(provider.baseUrl);
    const endpoint = cleanBase.endsWith('/v1') ? `${cleanBase}/messages` : `${cleanBase}/v1/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) headers['x-api-key'] = apiKey;

    const resp = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildAnthropicMessagesPayload(model, req, true)),
      signal: controller.signal,
    });

    if (!resp.ok || !resp.body) {
      const errText = await resp.text().catch(() => '');
      const err = new Error(`${provider.name} stream HTTP ${resp.status}: ${sanitizeLogMessage(errText.slice(0, 200))}`);
      (err as Error & { status?: number }).status = resp.status;
      throw err;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalText = '';
    let inputTokens = req.estimatedInputTokens;
    let outputTokens: number | null = null;
    let hasReportedUsage = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const ev = JSON.parse(payload) as {
            type?: string;
            message?: { usage?: { input_tokens?: number } };
            delta?: { type?: string; text?: string };
            usage?: { output_tokens?: number };
          };
          if (ev.type === 'message_start' && typeof ev.message?.usage?.input_tokens === 'number') {
            inputTokens = ev.message.usage.input_tokens;
            hasReportedUsage = true;
          } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
            totalText += ev.delta.text;
            yield { type: 'text', text: ev.delta.text };
          } else if (ev.type === 'message_delta' && typeof ev.usage?.output_tokens === 'number') {
            outputTokens = ev.usage.output_tokens;
            hasReportedUsage = true;
          }
        } catch {
          // ignore non-JSON SSE keepalives
        }
      }
    }

    const finalOut = outputTokens ?? estimateTokenCount(totalText);
    yield {
      type: 'done',
      stopReason: 'end_turn',
      usage: {
        inputTokens,
        outputTokens: finalOut,
        totalTokens: inputTokens + finalOut,
        source: hasReportedUsage ? 'provider_reported' : 'estimated',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeProviderModelRequest(
  state: GatewayDatabaseState,
  provider: ProviderRecord,
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  timeoutMs: number,
  signal?: AbortSignal,
  apiKeyOverride?: string | null
): Promise<UnifiedInferenceResponse> {
  const apiKey = apiKeyOverride !== undefined ? apiKeyOverride : resolveProviderApiKey(state, provider);
  if (provider.requiresApiKey && !apiKey) {
    const err = new Error(`No API credential configured for ${provider.name}.`);
    (err as Error & { status?: number }).status = 401;
    throw err;
  }

  if (isSpecialtyProvider(provider)) {
    const err = new Error(`Provider ${provider.name} (${provider.type}) is a capability-only provider and cannot serve chat completions.`);
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  if (provider.type === 'gemini') {
    return executeGeminiRequest(model.providerModelId, req, apiKey || undefined, timeoutMs, signal);
  }
  if (provider.type === 'anthropic') {
    return executeAnthropicRequest(provider, model, req, apiKey, timeoutMs);
  }
  return executeOpenAICompatibleRequest(provider, model, req, apiKey, timeoutMs, signal);
}

export async function* executeProviderModelStream(
  state: GatewayDatabaseState,
  provider: ProviderRecord,
  model: ModelRecord,
  req: UnifiedInferenceRequest,
  timeoutMs: number,
  signal?: AbortSignal,
  apiKeyOverride?: string | null
): AsyncGenerator<
  | { type: 'thought'; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; arguments: Record<string, unknown> }
  | { type: 'done'; usage: UnifiedInferenceResponse['usage']; stopReason: UnifiedInferenceResponse['stopReason'] },
  void,
  unknown
> {
  const apiKey = apiKeyOverride !== undefined ? apiKeyOverride : resolveProviderApiKey(state, provider);
  if (provider.requiresApiKey && !apiKey) {
    const err = new Error(`No API credential configured for ${provider.name}.`);
    (err as Error & { status?: number }).status = 401;
    throw err;
  }

  if (isSpecialtyProvider(provider)) {
    const err = new Error(`Provider ${provider.name} (${provider.type}) is a capability-only provider and cannot serve chat completions.`);
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  if (provider.type === 'gemini') {
    yield* executeGeminiStream(model.providerModelId, req, apiKey || undefined, timeoutMs, signal);
    return;
  }
  if (provider.type === 'anthropic') {
    yield* executeAnthropicStream(provider, model, req, apiKey, timeoutMs);
    return;
  }

  // Fallback non-Gemini OpenAI-compatible SSE stream.
  // Overall deadline covers the whole stream; fetchWithTimeout covers the
  // initial response. Caller disconnect (signal) cancels the upstream read.
  const startedAt = Date.now();
  try {
    const cleanBase = provider.baseUrl.replace(/\/+$/, '');
    const endpoint =
      provider.type === 'litellm'
        ? `${normalizeLiteLLMV1Base(cleanBase)}/chat/completions`
        : (provider.type === 'ollama' || provider.type === 'vllm') && !cleanBase.endsWith('/v1')
          ? `${cleanBase}/v1/chat/completions`
          : `${cleanBase}/chat/completions`;
    const messages: Array<Record<string, unknown>> = [];
    if (req.systemInstruction) messages.push({ role: 'system', content: req.systemInstruction });
    for (const msg of req.messages) {
      messages.push({
        role: msg.role,
        content: msg.parts
          .filter((p) => p.type === 'text' && p.text)
          .map((p) => p.text)
          .join('\n'),
      });
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    if (provider.type === 'litellm') {
      headers['x-litellm-timeout'] = String(Math.max(1, Math.ceil(timeoutMs / 1000)));
    }

    const resp = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.providerModelId, messages, stream: true }),
      timeoutMs,
      allowPrivateHosts: provider.isLocal,
      signal,
    });

    if (!resp.ok || !resp.body) {
      const errText = await resp.text().catch(() => '');
      const err = new Error(`${provider.name} stream HTTP ${resp.status}: ${sanitizeLogMessage(errText.slice(0, 200))}`);
      (err as Error & { status?: number }).status = resp.status;
      throw err;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalText = '';

    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        throw signal.reason instanceof Error ? signal.reason : new Error('Stream aborted by client.');
      }
      if (Date.now() - startedAt > timeoutMs) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`${provider.name} stream timed out after ${timeoutMs}ms.`);
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const deltaText = parsed.choices?.[0]?.delta?.content;
          if (deltaText) {
            totalText += deltaText;
            yield { type: 'text', text: deltaText };
          }
        } catch {
          // ignore malformed SSE comment lines
        }
      }
    }

    const outTokens = estimateTokenCount(totalText);
    yield {
      type: 'done',
      stopReason: 'end_turn',
      usage: {
        inputTokens: req.estimatedInputTokens,
        outputTokens: outTokens,
        totalTokens: req.estimatedInputTokens + outTokens,
        source: 'estimated',
      },
    };
  } catch (err) {
    throw err;
  }
}
