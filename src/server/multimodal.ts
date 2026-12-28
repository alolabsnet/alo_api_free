import type { GatewayDatabaseState, ProviderRecord } from './types.ts';
import { resolveProviderApiKey } from './providers.ts';
import { sanitizeLogMessage, validateProviderBaseUrl } from './security.ts';

function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function buildOpenAICompatUrl(baseUrl: string, suffixPath: string): string {
  const clean = normalizeBase(baseUrl);
  const cleanSuffix = suffixPath.startsWith('/') ? suffixPath : `/${suffixPath}`;
  // Avoid double /v1 when provider baseUrl already includes /v1
  if (/\/v1$/i.test(clean) && cleanSuffix.startsWith('/v1/')) {
    return `${clean}${cleanSuffix.slice(3)}`;
  }
  return `${clean}${cleanSuffix}`;
}

export function selectCompatibleMediaProviders(
  state: GatewayDatabaseState,
  options: {
    requestedModel?: string;
    allowGemini?: boolean;
    preferredHostPatterns?: RegExp[];
  } = {}
): { provider: ProviderRecord; apiKey: string | null }[] {
  const eligible = state.providers
    .filter((p) => p.enabled)
    .filter((p) => {
      if (p.type === 'anthropic') return false;
      if (p.type === 'gemini' && !options.allowGemini) return false;
      return true;
    })
    .filter((p) => {
      if (!p.requiresApiKey) return true;
      return Boolean(resolveProviderApiKey(state, p));
    })
    .sort((a, b) => a.priority - b.priority);

  const requested = (options.requestedModel || '').toLowerCase();
  const explicitPrefix = requested.includes(':') ? requested.split(':')[0] : '';

  const scored = eligible.map((provider) => {
    let score = 0;
    if (explicitPrefix && provider.id.toLowerCase().includes(explicitPrefix)) score += 100;
    if (options.preferredHostPatterns?.some((rx) => rx.test(provider.baseUrl))) score += 50;
    if (provider.healthStatus === 'healthy') score += 20;
    if (!provider.isLocal) score += 5;
    return { provider, score, apiKey: resolveProviderApiKey(state, provider) };
  });

  scored.sort((a, b) => b.score - a.score || a.provider.priority - b.provider.priority);
  return scored.map(({ provider, apiKey }) => ({ provider, apiKey }));
}

export async function forwardOpenAIMultimodalJson(params: {
  state: GatewayDatabaseState;
  endpointPath: string;
  body: Record<string, unknown>;
  requestedModel?: string;
  timeoutMs?: number;
  preferredHostPatterns?: RegExp[];
}): Promise<
  | { ok: true; status: number; data: unknown; providerId: string; latencyMs: number }
  | { ok: false; status: number; error: string; providerId: string | null; latencyMs: number }
> {
  const started = Date.now();
  const candidates = selectCompatibleMediaProviders(params.state, {
    requestedModel: params.requestedModel,
    allowGemini: false,
    preferredHostPatterns: params.preferredHostPatterns,
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      status: 503,
      providerId: null,
      latencyMs: Date.now() - started,
      error: `No configured OpenAI-compatible provider is available for ${params.endpointPath}. Add an API key in Providers (e.g. OpenAI, Together, Fireworks, Groq, or a local Ollama/vLLM endpoint).`,
    };
  }

  let lastStatus = 503;
  let lastError = `All candidate providers failed for ${params.endpointPath}.`;
  let lastProviderId: string | null = null;

  for (const { provider, apiKey } of candidates) {
    const check = validateProviderBaseUrl(provider.baseUrl, provider.type, {
      isLocal: provider.isLocal,
      allowCustomHost: true,
    });
    if (!check.valid) {
      lastError = check.reason || 'Blocked provider URL.';
      continue;
    }

    const url = buildOpenAICompatUrl(provider.baseUrl, params.endpointPath);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 45_000);
    lastProviderId = provider.id;

    try {
      const upstream = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(params.body),
        signal: ctrl.signal,
      });
      const text = await upstream.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = { raw: text.slice(0, 1000) };
      }
      if (upstream.ok) {
        return {
          ok: true,
          status: upstream.status,
          data: parsed,
          providerId: provider.id,
          latencyMs: Date.now() - started,
        };
      }
      lastStatus = upstream.status;
      const errObj = parsed as { error?: { message?: string } | string };
      const msg =
        typeof errObj?.error === 'string'
          ? errObj.error
          : errObj?.error?.message || `HTTP ${upstream.status} from ${provider.name}`;
      lastError = sanitizeLogMessage(msg);
      if (upstream.status === 400 || upstream.status === 401) {
        continue;
      }
    } catch (err) {
      lastStatus = 503;
      lastError = sanitizeLogMessage((err as Error)?.message || `Request failed to ${provider.name}.`);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    status: lastStatus,
    providerId: lastProviderId,
    latencyMs: Date.now() - started,
    error: lastError,
  };
}

export async function forwardOpenAIAudioSpeech(params: {
  state: GatewayDatabaseState;
  body: Record<string, unknown>;
  requestedModel?: string;
  timeoutMs?: number;
}): Promise<
  | { ok: true; status: number; contentType: string; buffer: Buffer; providerId: string; latencyMs: number }
  | { ok: false; status: number; error: string; providerId: string | null; latencyMs: number }
> {
  const started = Date.now();
  const candidates = selectCompatibleMediaProviders(params.state, {
    requestedModel: params.requestedModel,
    allowGemini: false,
    preferredHostPatterns: [/api\.openai\.com/i, /api\.groq\.com/i, /api\.siliconflow\.cn/i],
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      status: 503,
      providerId: null,
      latencyMs: Date.now() - started,
      error: 'No configured speech synthesis provider is available for /v1/audio/speech. Connect OpenAI, SiliconFlow, or an OpenAI-compatible TTS proxy in Providers.',
    };
  }

  let lastStatus = 503;
  let lastError = 'All speech synthesis providers failed.';
  let lastProviderId: string | null = null;

  for (const { provider, apiKey } of candidates) {
    const check = validateProviderBaseUrl(provider.baseUrl, provider.type, {
      isLocal: provider.isLocal,
      allowCustomHost: true,
    });
    if (!check.valid) continue;

    const url = buildOpenAICompatUrl(provider.baseUrl, '/audio/speech');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 45_000);
    lastProviderId = provider.id;

    try {
      const upstream = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(params.body),
        signal: ctrl.signal,
      });
      if (upstream.ok) {
        const arr = await upstream.arrayBuffer();
        return {
          ok: true,
          status: upstream.status,
          contentType: upstream.headers.get('content-type') || 'audio/mpeg',
          buffer: Buffer.from(arr),
          providerId: provider.id,
          latencyMs: Date.now() - started,
        };
      }
      const errText = await upstream.text().catch(() => '');
      lastStatus = upstream.status;
      lastError = sanitizeLogMessage(errText.slice(0, 400) || `HTTP ${upstream.status} from ${provider.name}`);
    } catch (err) {
      lastStatus = 503;
      lastError = sanitizeLogMessage((err as Error)?.message || `Speech request failed for ${provider.name}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    status: lastStatus,
    providerId: lastProviderId,
    latencyMs: Date.now() - started,
    error: lastError,
  };
}
