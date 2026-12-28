import crypto from 'node:crypto';
import type { GatewayDatabaseState, ModelRecord, ProviderRecord } from './types.ts';
import { PROVIDER_PRESETS, presetAccessClass } from './providerPresets.ts';
import {
  checkProviderHealth,
  discoverModelsFromProvider,
  resolveProviderApiKey,
} from './providers.ts';
import {
  sanitizeLogMessage,
  validateProviderBaseUrl,
} from './security.ts';
import { appendAudit, getOrCreateCircuitBreaker, saveState } from './store.ts';
import { fetchWithTimeout } from './httpClient.ts';

export interface FreeApiAgentConfig {
  enabled: boolean;
  intervalMinutes: number;
  autoSeedPresets: boolean;
  autoEnableHealthyFreeModels: boolean;
  autoDisableOfflineModels: boolean;
  probeOpenRouterFreeCatalog: boolean;
  probeNoAuthProviders: boolean;
}

export interface FreeReferenceModelFamily {
  family: string;
  examples: string[];
  modalities: string[];
  typicalProviders: string[];
  accessNote: string;
}

export interface FreeApiAgentRunMetrics {
  presetsSeeded: number;
  providersProbed: number;
  providersHealthy: number;
  providersDegraded: number;
  providersNeedsKey: number;
  providersOffline: number;
  openRouterZeroModels: number;
  modelsDiscovered: number;
  modelsAdded: number;
  modelsEnabled: number;
  modelsDisabled: number;
  loopEligibleModels: number;
}

export interface FreeApiAgentRunRecord {
  id: string;
  trigger: 'manual' | 'scheduled';
  status: 'success' | 'warning' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
  metrics: FreeApiAgentRunMetrics;
  issues: string[];
}

export interface FreeApiAgentStatus {
  config: FreeApiAgentConfig;
  running: boolean;
  lastRunAt: string | null;
  lastSummary: string;
  catalog: {
    totalPresets: number;
    noAuthPresets: number;
    freeKeyPresets: number;
    trialPresets: number;
    localPresets: number;
    paidPresets: number;
  };
  live: {
    connectedProviders: number;
    healthyProviders: number;
    degradedProviders: number;
    needsKeyProviders: number;
    offlineProviders: number;
    discoveredFreeModels: number;
    loopEligibleModels: number;
    openRouterZeroModels: number;
  };
  history: FreeApiAgentRunRecord[];
  referenceFamilies: FreeReferenceModelFamily[];
  compatibilityNotes: Array<{ name: string; status: string; note: string }>;
}

const DEFAULT_CONFIG: FreeApiAgentConfig = {
  enabled: true,
  intervalMinutes: 30,
  autoSeedPresets: true,
  autoEnableHealthyFreeModels: true,
  autoDisableOfflineModels: true,
  probeOpenRouterFreeCatalog: true,
  probeNoAuthProviders: true,
};

const MAX_HISTORY = 30;
const AUTO_LOOP_MARKER = '[auto-loop]';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

export const FREE_REFERENCE_MODEL_FAMILIES: FreeReferenceModelFamily[] = [
  {
    family: 'Qwen 3.8 / 3.7 / 3.6 / 3.5',
    examples: ['qwen/qwen3.8-max:free', 'Qwen3.8-Flash-Next', 'qwen3.8-flash'],
    modalities: ['text', 'tools', 'vision'],
    typicalProviders: ['OpenRouter', 'ACLIDE', 'ModelScope', 'SiliconFlow', 'DashScope'],
    accessNote: 'Live availability & free-tier quota depend on upstream provider account limits.',
  },
  {
    family: 'GLM 5.3 / 5.2 / 4.7 / 4.5',
    examples: ['free/glm-5.3', 'glm-5.3-flash:free'],
    modalities: ['text', 'tools', 'vision'],
    typicalProviders: ['Z.ai / Zhipu GLM', 'OpenRouter', 'ModelScope', 'SiliconFlow'],
    accessNote: 'Flash variants commonly offer permanent free quotas with an API key.',
  },
  {
    family: 'Google Gemini 3.x / Flash & Gemma 4 / 3',
    examples: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-flash-latest', 'gemma-3-27b-it:free'],
    modalities: ['text', 'tools', 'vision', 'audio'],
    typicalProviders: ['Google Gemini API', 'OpenRouter', 'NVIDIA NIM'],
    accessNote: 'Uses project-scoped Google AI Studio RPM/RPD limits or OpenRouter :free endpoints.',
  },
  {
    family: 'DeepSeek V4 / V4.1 & R1 Reasoning',
    examples: ['deepseek-r1:free', 'deepseek-chat:free'],
    modalities: ['text', 'reasoning', 'tools'],
    typicalProviders: ['OpenRouter', 'SambaNova', 'Chutes AI', 'NVIDIA NIM', 'SiliconFlow'],
    accessNote: 'Free-tier hosted routes vary by provider rotation and daily quota.',
  },
  {
    family: 'Llama 4 / 3.3 / 3.2 / 3.1 & GPT-OSS',
    examples: ['llama-3.3-70b-instruct', 'gpt-oss-120b', 'gpt-oss-20b'],
    modalities: ['text', 'tools', 'reasoning'],
    typicalProviders: ['Groq', 'Cerebras', 'Cloudflare Workers AI', 'GitHub Models', 'AI Horde', 'Ollama'],
    accessNote: 'Fastest reliable free-tier coverage across free-key clouds, AI Horde, and local engines.',
  },
  {
    family: 'Mistral / Codestral / Devstral / Cohere',
    examples: ['mistral-small', 'codestral', 'command-r'],
    modalities: ['text', 'tools', 'coding'],
    typicalProviders: ['Mistral AI', 'Cohere', 'GitHub Models', 'OpenRouter'],
    accessNote: 'Requires free Experiment/Trial API key from each provider.',
  },
  {
    family: 'MiniMax / Nemotron / Kimi',
    examples: ['minimax-m2.5', 'nemotron-3', 'kimi-k2'],
    modalities: ['text', 'reasoning', 'tools'],
    typicalProviders: ['NVIDIA NIM', 'OpenRouter', 'Moonshot', 'MiniMax'],
    accessNote: 'Availability rotates frequently; verified live per sweep.',
  },
  {
    family: 'Vision, OCR, Audio & Image Models',
    examples: ['moondream', 'typhoon-ocr', 'hunyuan-ocr', 'whisper-large-v3', 'kokoro', 'flux.1'],
    modalities: ['vision', 'ocr', 'audio', 'image'],
    typicalProviders: ['Moondream Cloud', 'Typhoon', 'JamAI Base', 'Groq', 'Pollinations.ai', 'Cloudflare Workers AI'],
    accessNote: 'Dedicated modality models require matching endpoints (/v1/audio, /v1/images).',
  },
];

export const FREE_PROVIDER_COMPATIBILITY_NOTES = [
  {
    name: 'Free No-Auth Endpoints (Pollinations.ai, LLM7.io, AI Horde)',
    status: 'Works with zero keys',
    note: 'Automatically probed and promoted into alo-free when reachable. Public queues can rate-limit or degrade under load.',
  },
  {
    name: 'Free-Key Cloud Providers (Groq, Cerebras, Gemini, OpenRouter, ElectronHub, Inferbase, etc.)',
    status: 'Needs free account key',
    note: 'Cannot be marked healthy until a real key is added. Once added, the loop auto-discovers models and fails over automatically.',
  },
  {
    name: 'Puter & Browser-SDK Auth Services',
    status: 'Not server-API compatible',
    note: 'Puter uses browser-side user sign-in (puter.js), not a server API key. Excluded from automatic server-side routing to stay compliant and honest.',
  },
  {
    name: 'Speechify / Dedicated Non-Chat APIs',
    status: 'Reference catalog only',
    note: 'Uses dedicated audio/TTS API schemas rather than OpenAI chat completions; listed for reference without creating broken chat presets.',
  },
];

let config: FreeApiAgentConfig = { ...DEFAULT_CONFIG };
let history: FreeApiAgentRunRecord[] = [];
let running = false;
let lastRunAt: string | null = null;
let lastSummary = 'Loop agent has not executed yet. Click Run Discovery Loop Now or wait for the scheduled sweep.';
let lastOpenRouterZeroModels = 0;

export function getFreeApiAgentConfig(): FreeApiAgentConfig {
  return { ...config };
}

export function updateFreeApiAgentConfig(patch: Partial<FreeApiAgentConfig>): FreeApiAgentConfig {
  if (typeof patch.enabled === 'boolean') config.enabled = patch.enabled;
  if (typeof patch.intervalMinutes === 'number' && Number.isFinite(patch.intervalMinutes)) {
    config.intervalMinutes = Math.min(1440, Math.max(5, Math.round(patch.intervalMinutes)));
  }
  if (typeof patch.autoSeedPresets === 'boolean') config.autoSeedPresets = patch.autoSeedPresets;
  if (typeof patch.autoEnableHealthyFreeModels === 'boolean') {
    config.autoEnableHealthyFreeModels = patch.autoEnableHealthyFreeModels;
  }
  if (typeof patch.autoDisableOfflineModels === 'boolean') {
    config.autoDisableOfflineModels = patch.autoDisableOfflineModels;
  }
  if (typeof patch.probeOpenRouterFreeCatalog === 'boolean') {
    config.probeOpenRouterFreeCatalog = patch.probeOpenRouterFreeCatalog;
  }
  if (typeof patch.probeNoAuthProviders === 'boolean') {
    config.probeNoAuthProviders = patch.probeNoAuthProviders;
  }
  return { ...config };
}

export function isFreeApiAgentRunning(): boolean {
  return running;
}

export function resetFreeApiAgentForTests(): void {
  config = { ...DEFAULT_CONFIG };
  history = [];
  running = false;
  lastRunAt = null;
  lastSummary = 'Loop agent reset.';
  lastOpenRouterZeroModels = 0;
}

function hasUsableCredential(state: GatewayDatabaseState, provider: ProviderRecord): boolean {
  if (!provider.requiresApiKey) return true;
  if (resolveProviderApiKey(state, provider)) return true;
  return state.credentialPool.some((c) => c.providerId === provider.id && c.enabled);
}

function seedMissingFreePresets(state: GatewayDatabaseState, now: string): number {
  let added = 0;
  for (const preset of PROVIDER_PRESETS) {
    if (preset.tier === 'paid' || preset.presetId === 'custom_openai') continue;
    const normalizedPresetUrl = preset.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
    const exists = state.providers.some((p) => {
      const pUrl = p.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
      if (pUrl === normalizedPresetUrl) return true;
      if (preset.presetId === 'gemini' && p.type === 'gemini') return true;
      if (preset.presetId === 'openrouter' && p.type === 'openrouter') return true;
      if (preset.presetId === 'ollama' && p.type === 'ollama') return true;
      if (preset.presetId === 'vllm' && p.type === 'vllm') return true;
      if (preset.presetId === 'litellm_proxy' && p.type === 'litellm') return true;
      return false;
    });
    if (exists) continue;

    const urlCheck = validateProviderBaseUrl(preset.baseUrl, preset.adapterType, {
      isLocal: preset.isLocal,
      allowCustomHost: preset.adapterType === 'openai' || preset.adapterType === 'litellm',
    });
    if (!urlCheck.valid || !urlCheck.normalizedUrl) continue;

    const id = `prov_${preset.presetId.replace(/[^a-z0-9_]/gi, '').slice(0, 18)}_${crypto.randomUUID().slice(0, 6)}`;
    const accessClass = presetAccessClass(preset);
    state.providers.push({
      id,
      name: preset.name,
      type: preset.adapterType,
      accessClass,
      baseUrl: urlCheck.normalizedUrl,
      enabled: true,
      priority: preset.defaultPriority,
      isLocal: preset.isLocal,
      requiresApiKey: preset.requiresApiKey,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: preset.requiresApiKey ? 'unconfigured' : 'unknown',
      healthMessage: preset.requiresApiKey
        ? 'Needs free API key before live checks and routing can run.'
        : 'Ready to probe (no API key required).',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: preset.isLocal
          ? 'Local hardware'
          : preset.tier === 'free_tier'
            ? 'Free tier'
            : 'Free & paid tiers',
        note: preset.freeTierSummary,
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 4,
      cooldownSeconds: 30,
      createdAt: now,
      updatedAt: now,
    });
    getOrCreateCircuitBreaker(state, id);
    added += 1;
  }
  return added;
}

interface OpenRouterPublicModel {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  supported_parameters?: string[];
}

async function fetchOpenRouterZeroModels(
  fetchImpl?: typeof fetch
): Promise<{ models: OpenRouterPublicModel[]; error?: string }> {
  const check = validateProviderBaseUrl(OPENROUTER_MODELS_URL, 'openrouter', {
    isLocal: false,
    allowCustomHost: false,
  });
  if (!check.valid) {
    return { models: [], error: check.reason || 'OpenRouter catalog URL failed validation.' };
  }

  try {
    const resp = fetchImpl
      ? await fetchImpl(OPENROUTER_MODELS_URL, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        })
      : await fetchWithTimeout(OPENROUTER_MODELS_URL, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          timeoutMs: 10_000,
          allowPrivateHosts: false,
        });

    if (!resp.ok) {
      return { models: [], error: `OpenRouter catalog returned HTTP ${resp.status}.` };
    }

    const json = (await resp.json()) as { data?: OpenRouterPublicModel[] };
    const items = Array.isArray(json.data) ? json.data : [];
    const zeroModels = items.filter((m) => {
      if (!m || typeof m.id !== 'string' || !m.id.trim()) return false;
      const promptPrice = Number(m.pricing?.prompt ?? NaN);
      const completionPrice = Number(m.pricing?.completion ?? NaN);
      const isZeroPriced =
        Number.isFinite(promptPrice) &&
        Number.isFinite(completionPrice) &&
        promptPrice === 0 &&
        completionPrice === 0;
      const isFreeTagged = /:free\b/i.test(m.id);
      return isZeroPriced || isFreeTagged;
    });

    // Cap stored catalog sync to keep registry crisp and fast
    return { models: zeroModels.slice(0, 60) };
  } catch (err) {
    return {
      models: [],
      error: sanitizeLogMessage((err as Error)?.message || 'Failed to reach OpenRouter public catalog.'),
    };
  }
}

function upsertModel(
  state: GatewayDatabaseState,
  candidate: Omit<ModelRecord, 'createdAt' | 'updatedAt'>,
  now: string,
  options: { autoEnable: boolean; providerHealthy: boolean; providerHasKey: boolean; isAutoLoopSource: boolean }
): { added: boolean; enabledNow: boolean } {
  const existing = state.models.find(
    (m) => m.id === candidate.id || (m.providerId === candidate.providerId && m.providerModelId === candidate.providerModelId)
  );
  const canAutoEnable =
    options.autoEnable &&
    options.providerHealthy &&
    options.providerHasKey &&
    candidate.classification !== 'paid_hosted';

  const markerNote = options.isAutoLoopSource && !candidate.notes.includes(AUTO_LOOP_MARKER)
    ? `${candidate.notes} ${AUTO_LOOP_MARKER}`.trim()
    : candidate.notes;

  if (!existing) {
    state.models.push({
      ...candidate,
      enabled: canAutoEnable ? true : false,
      availability: canAutoEnable ? 'available' : 'unverified',
      validationStatus: canAutoEnable ? 'validated' : 'pending',
      notes: markerNote,
      aliases: canAutoEnable
        ? Array.from(
            new Set<ModelRecord['aliases'][number]>([
              ...candidate.aliases,
              'alo-free',
              ...(candidate.capabilities.toolCalling ? (['alo-free-coding'] as const) : []),
            ])
          )
        : candidate.aliases,
      createdAt: now,
      updatedAt: now,
    });
    return { added: true, enabledNow: canAutoEnable };
  }

  let enabledNow = false;
  existing.contextWindow = candidate.contextWindow || existing.contextWindow;
  existing.lastHealthCheckAt = now;
  existing.updatedAt = now;

  // Never downgrade paid_hosted silently; only manage non-paid models
  if (existing.classification !== 'paid_hosted') {
    if (options.isAutoLoopSource && !existing.notes.includes(AUTO_LOOP_MARKER)) {
      existing.notes = `${existing.notes} ${AUTO_LOOP_MARKER}`.trim();
    }
    if (canAutoEnable && (!existing.enabled || existing.availability === 'offline')) {
      existing.enabled = true;
      existing.availability = 'available';
      existing.validationStatus = existing.validationStatus === 'failed' ? 'validated' : existing.validationStatus;
      enabledNow = true;
    }
  }
  return { added: false, enabledNow };
}

function syncLoopAliasBindings(state: GatewayDatabaseState): number {
  const freeModels = state.models
    .filter(
      (m) =>
        m.enabled &&
        m.classification !== 'paid_hosted' &&
        m.classification !== 'disabled' &&
        (!m.kind || m.kind === 'chat')
    )
    .filter((m) => {
      const provider = state.providers.find((p) => p.id === m.providerId);
      if (!provider || !provider.enabled) return false;
      if (provider.healthStatus === 'offline' || provider.healthStatus === 'unconfigured') return false;
      return hasUsableCredential(state, provider);
    })
    .sort((a, b) => a.priority - b.priority);

  const freeIds = freeModels.map((m) => m.id);
  const existingFree = state.routingPolicy.aliasBindings['alo-free'] || [];
  const mergedFree = Array.from(new Set([...existingFree, ...freeIds]));
  state.routingPolicy.aliasBindings['alo-free'] = mergedFree;

  const codingIds = freeModels.filter((m) => m.capabilities.toolCalling).map((m) => m.id);
  const existingCoding = state.routingPolicy.aliasBindings['alo-free-coding'] || [];
  state.routingPolicy.aliasBindings['alo-free-coding'] = Array.from(new Set([...existingCoding, ...codingIds]));

  return freeModels.length;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      await worker(next);
    }
  });
  await Promise.all(workers);
}

export async function runFreeApiDiscoveryLoop(
  state: GatewayDatabaseState,
  options?: {
    trigger?: 'manual' | 'scheduled';
    fetchImpl?: typeof fetch;
    healthChecker?: typeof checkProviderHealth;
    modelDiscoverer?: typeof discoverModelsFromProvider;
    actor?: string;
    skipPersist?: boolean;
  }
): Promise<FreeApiAgentRunRecord> {
  if (running) {
    throw new Error('Free-API Discovery Loop is already running.');
  }
  running = true;
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const trigger = options?.trigger ?? 'manual';
  const healthChecker = options?.healthChecker ?? checkProviderHealth;
  const modelDiscoverer = options?.modelDiscoverer ?? discoverModelsFromProvider;
  const issues: string[] = [];

  const metrics: FreeApiAgentRunMetrics = {
    presetsSeeded: 0,
    providersProbed: 0,
    providersHealthy: 0,
    providersDegraded: 0,
    providersNeedsKey: 0,
    providersOffline: 0,
    openRouterZeroModels: 0,
    modelsDiscovered: 0,
    modelsAdded: 0,
    modelsEnabled: 0,
    modelsDisabled: 0,
    loopEligibleModels: 0,
  };

  let status: FreeApiAgentRunRecord['status'] = 'success';

  try {
    const now = new Date().toISOString();

    // 1. Auto-seed any missing free / local / no-auth presets honestly (never overwrites existing creds)
    if (config.autoSeedPresets) {
      metrics.presetsSeeded = seedMissingFreePresets(state, now);
    }

    // 2. Sync OpenRouter's public $0 model catalog (no API key attached; read-only)
    if (config.probeOpenRouterFreeCatalog) {
      const orResult = await fetchOpenRouterZeroModels(options?.fetchImpl);
      if (orResult.error) {
        issues.push(`OpenRouter catalog sync: ${sanitizeLogMessage(orResult.error)}`);
        status = 'warning';
      } else {
        metrics.openRouterZeroModels = orResult.models.length;
        lastOpenRouterZeroModels = orResult.models.length;
        metrics.modelsDiscovered += orResult.models.length;
        const orProvider = state.providers.find((p) => p.type === 'openrouter');
        const orHasKey = orProvider ? hasUsableCredential(state, orProvider) : false;
        const orHealthy = Boolean(orProvider && orHasKey && orProvider.healthStatus === 'healthy');

        if (orProvider) {
          for (const m of orResult.models) {
            const promptPrice = Number(m.pricing?.prompt ?? 0);
            const compPrice = Number(m.pricing?.completion ?? 0);
            const candidate: Omit<ModelRecord, 'createdAt' | 'updatedAt'> = {
              id: `openrouter:${m.id}`,
              providerId: orProvider.id,
              providerModelId: m.id,
              displayName: m.name || m.id,
              classification: 'free_hosted',
              validationStatus: 'pending',
              enabled: false,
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
                inputPerMillionUsd: Number.isFinite(promptPrice) ? promptPrice * 1_000_000 : 0,
                outputPerMillionUsd: Number.isFinite(compPrice) ? compPrice * 1_000_000 : 0,
                note: 'Synced from OpenRouter public catalog ($0/token reported). Requires OpenRouter key to serve live traffic.',
                source: 'provider_reported',
              },
              rateLimitNote: 'OpenRouter free-tier RPM/RPD limits apply.',
              availability: 'unverified',
              priority: 22,
              lastHealthCheckAt: now,
              lastSuccessfulInferenceAt: null,
              aliases: [],
              notes: `Discovered by Free-API Loop Agent from OpenRouter public $0 catalog. ${AUTO_LOOP_MARKER}`,
            };
            const upserted = upsertModel(state, candidate, now, {
              autoEnable: config.autoEnableHealthyFreeModels,
              providerHealthy: orHealthy,
              providerHasKey: orHasKey,
              isAutoLoopSource: true,
            });
            if (upserted.added) metrics.modelsAdded += 1;
            if (upserted.enabledNow) metrics.modelsEnabled += 1;
          }
        }
      }
    }

    // 3. Probe eligible providers honestly (bounded concurrency)
    const probeTargets: ProviderRecord[] = [];
    for (const provider of state.providers) {
      if (!provider.enabled) continue;
      if (provider.accessClass === 'PAID_API') continue;
      const hasKey = hasUsableCredential(state, provider);
      if (provider.requiresApiKey && !hasKey) {
        provider.healthStatus = 'unconfigured';
        provider.healthMessage = 'Needs free API key before live checks and routing can run.';
        provider.lastHealthCheckAt = now;
        metrics.providersNeedsKey += 1;
        continue;
      }
      if (!provider.requiresApiKey && !provider.isLocal && !config.probeNoAuthProviders) {
        continue;
      }
      probeTargets.push(provider);
    }

    await runWithConcurrency(probeTargets, 4, async (provider) => {
      metrics.providersProbed += 1;
      try {
        const health = await healthChecker(state, provider);
        provider.healthStatus = health.status;
        provider.healthMessage = sanitizeLogMessage(health.message);
        provider.lastHealthCheckAt = now;
        provider.updatedAt = now;

        if (health.status === 'healthy') {
          metrics.providersHealthy += 1;
          const cb = getOrCreateCircuitBreaker(state, provider.id);
          if (cb.state !== 'CLOSED') {
            cb.state = 'CLOSED';
            cb.failureCount = 0;
            cb.nextAttemptAt = null;
            cb.lastError = null;
          }

          try {
            const discovery = await modelDiscoverer(state, provider);
            metrics.modelsDiscovered += discovery.discovered.length;
            const hasKey = hasUsableCredential(state, provider);
            for (const cand of discovery.discovered) {
              // Skip paid models completely inside free-API loop
              if (cand.classification === 'paid_hosted') continue;
              const upserted = upsertModel(state, cand, now, {
                autoEnable: config.autoEnableHealthyFreeModels,
                providerHealthy: true,
                providerHasKey: hasKey,
                isAutoLoopSource: true,
              });
              if (upserted.added) metrics.modelsAdded += 1;
              if (upserted.enabledNow) metrics.modelsEnabled += 1;
            }
          } catch (discErr) {
            issues.push(`${provider.name} discovery: ${sanitizeLogMessage((discErr as Error)?.message || 'Failed')}`);
          }
        } else if (health.status === 'degraded') {
          metrics.providersDegraded += 1;
        } else if (health.status === 'unconfigured') {
          metrics.providersNeedsKey += 1;
        } else {
          metrics.providersOffline += 1;
          if (config.autoDisableOfflineModels) {
            for (const m of state.models) {
              if (m.providerId !== provider.id) continue;
              if (m.notes.includes(AUTO_LOOP_MARKER) && m.enabled) {
                m.enabled = false;
                m.availability = 'offline';
                m.updatedAt = now;
                metrics.modelsDisabled += 1;
              }
            }
          }
        }
      } catch (err) {
        metrics.providersOffline += 1;
        provider.healthStatus = 'offline';
        provider.healthMessage = sanitizeLogMessage((err as Error)?.message || 'Probe failed.');
        provider.lastHealthCheckAt = now;
        issues.push(`${provider.name}: ${provider.healthMessage}`);
      }
    });

    // 4. Recompute unified alo-free / alo-free-coding failover loop
    metrics.loopEligibleModels = syncLoopAliasBindings(state);

    const summary = sanitizeLogMessage(
      `Seeded ${metrics.presetsSeeded} preset(s); probed ${metrics.providersProbed} provider(s) (${metrics.providersHealthy} healthy, ${metrics.providersDegraded} degraded, ${metrics.providersOffline} offline, ${metrics.providersNeedsKey} need key); synced ${metrics.openRouterZeroModels} OpenRouter $0 model(s); ${metrics.modelsAdded} added, ${metrics.modelsEnabled} auto-enabled, ${metrics.modelsDisabled} paused; ${metrics.loopEligibleModels} active in alo-free loop.`
    );

    if (issues.length > 0 && status === 'success') {
      status = 'warning';
    }

    appendAudit(
      state,
      options?.actor || 'free-api-loop-agent',
      'free_api_loop_run',
      'alo-free',
      summary
    );

    if (!options?.skipPersist) {
      saveState(state);
    }

    const finished = Date.now();
    const record: FreeApiAgentRunRecord = {
      id: `freeloop_${crypto.randomUUID().slice(0, 8)}`,
      trigger,
      status,
      startedAt,
      finishedAt: new Date(finished).toISOString(),
      durationMs: finished - started,
      summary,
      metrics,
      issues: issues.slice(0, 15),
    };
    lastRunAt = record.finishedAt;
    lastSummary = record.summary;
    history.unshift(record);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    return record;
  } catch (err) {
    const finished = Date.now();
    const errorMsg = sanitizeLogMessage((err as Error)?.message || 'Free-API discovery loop failed.');
    const record: FreeApiAgentRunRecord = {
      id: `freeloop_${crypto.randomUUID().slice(0, 8)}`,
      trigger,
      status: 'failed',
      startedAt,
      finishedAt: new Date(finished).toISOString(),
      durationMs: finished - started,
      summary: errorMsg,
      metrics,
      issues: [errorMsg],
    };
    lastRunAt = record.finishedAt;
    lastSummary = errorMsg;
    history.unshift(record);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    return record;
  } finally {
    running = false;
  }
}

export function buildFreeApiAgentStatus(state: GatewayDatabaseState): FreeApiAgentStatus {
  const catalog = {
    totalPresets: PROVIDER_PRESETS.length,
    noAuthPresets: PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'FREE_NO_AUTH').length,
    freeKeyPresets: PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'FREE_API_KEY').length,
    trialPresets: PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'TRIAL_OR_LIMITED').length,
    localPresets: PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'LOCAL').length,
    paidPresets: PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'PAID_API').length,
  };

  const healthyProviders = state.providers.filter((p) => p.healthStatus === 'healthy').length;
  const degradedProviders = state.providers.filter((p) => p.healthStatus === 'degraded').length;
  const needsKeyProviders = state.providers.filter(
    (p) => p.requiresApiKey && !hasUsableCredential(state, p)
  ).length;
  const offlineProviders = state.providers.filter((p) => p.healthStatus === 'offline').length;

  const discoveredFreeModels = state.models.filter(
    (m) => m.classification !== 'paid_hosted' && m.classification !== 'disabled'
  ).length;

  const loopEligibleModels = state.models.filter((m) => {
    if (!m.enabled || m.classification === 'paid_hosted' || m.classification === 'disabled') return false;
    if (m.kind && m.kind !== 'chat') return false;
    const provider = state.providers.find((p) => p.id === m.providerId);
    if (!provider || !provider.enabled) return false;
    if (provider.healthStatus === 'offline' || provider.healthStatus === 'unconfigured') return false;
    return hasUsableCredential(state, provider);
  }).length;

  return {
    config: { ...config },
    running,
    lastRunAt,
    lastSummary,
    catalog,
    live: {
      connectedProviders: state.providers.length,
      healthyProviders,
      degradedProviders,
      needsKeyProviders,
      offlineProviders,
      discoveredFreeModels,
      loopEligibleModels,
      openRouterZeroModels: lastOpenRouterZeroModels,
    },
    history: history.slice(0, MAX_HISTORY),
    referenceFamilies: FREE_REFERENCE_MODEL_FAMILIES,
    compatibilityNotes: FREE_PROVIDER_COMPATIBILITY_NOTES,
  };
}
