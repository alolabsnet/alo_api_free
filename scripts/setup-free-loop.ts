#!/usr/bin/env tsx
/**
 * ALO Labs — 3-Layer Free-Token Loop Setup & Live Health Probe
 *
 * Reads provider keys from an env file (default: deploy/omniroute-stack/.env,
 * fallback: .env) WITHOUT ever printing secret values, validates which layers
 * are configured, optionally probes each active upstream /models endpoint, and
 * emits the `alolabs-free` combo JSON config with circuit-breaker rules.
 *
 * Usage:
 *   npx tsx scripts/setup-free-loop.ts [--env path] [--dry-run] [--out path]
 */
import fs from 'node:fs';
import path from 'node:path';

export interface ProviderLayerDef {
  id: string;
  name: string;
  layer: 1 | 2 | 3;
  strategy: 'round_robin_or_least_used' | 'fill_first' | 'fallback';
  baseUrl: string;
  envKeys: string[];
  keyless?: boolean;
  quotaNote: string;
  recommendedModels: string[];
}

export interface ProviderProbeResult {
  id: string;
  name: string;
  layer: 1 | 2 | 3;
  strategy: ProviderLayerDef['strategy'];
  baseUrl: string;
  configured: boolean;
  status: 'healthy' | 'degraded' | 'offline' | 'skipped_no_key' | 'dry_run_ready';
  httpStatus: number | null;
  latencyMs: number | null;
  modelsFound: number | null;
  note: string;
  recommendedModels: string[];
}

export const FREE_LOOP_PROVIDERS: ProviderLayerDef[] = [
  // Layer 1 — Daily Reset Pool (Round Robin / Least Used)
  {
    id: 'openrouter_free',
    name: 'OpenRouter (:free)',
    layer: 1,
    strategy: 'round_robin_or_least_used',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKeys: ['OPENROUTER_API_KEY'],
    quotaNote: 'Free :free models only (~50 RPD without credits)',
    recommendedModels: ['openrouter/free'],
  },
  {
    id: 'google_ai_studio',
    name: 'Google AI Studio (Gemini OpenAI-compat)',
    layer: 1,
    strategy: 'round_robin_or_least_used',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKeys: ['GEMINI_API_KEY'],
    quotaNote: 'Daily free Gemini Flash / Flash-Lite allowance',
    recommendedModels: ['gemini-2.5-flash', 'gemini-2.0-flash-lite'],
  },
  {
    id: 'groq_free',
    name: 'Groq Free API',
    layer: 1,
    strategy: 'round_robin_or_least_used',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKeys: ['GROQ_API_KEY'],
    quotaNote: 'High-speed daily free tier',
    recommendedModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  },
  {
    id: 'cloudflare_workers_ai',
    name: 'Cloudflare Workers AI',
    layer: 1,
    strategy: 'round_robin_or_least_used',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1',
    envKeys: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    quotaNote: '10,000 neurons/day free allowance',
    recommendedModels: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast'],
  },

  // Layer 2 — High-Throughput / Monthly / Trial Pool (Fill First)
  {
    id: 'nvidia_nim',
    name: 'NVIDIA NIM',
    layer: 2,
    strategy: 'fill_first',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    envKeys: ['NVIDIA_API_KEY'],
    quotaNote: 'Developer free catalog credits',
    recommendedModels: ['nvidia/nemotron-3-nano-30b-a3b'],
  },
  {
    id: 'cohere_trial',
    name: 'Cohere Trial',
    layer: 2,
    strategy: 'fill_first',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    envKeys: ['COHERE_API_KEY'],
    quotaNote: '1,000 calls/month trial tier',
    recommendedModels: ['command-a-03-2025'],
  },
  {
    id: 'cerebras_optional',
    name: 'Cerebras (optional)',
    layer: 2,
    strategy: 'fill_first',
    baseUrl: 'https://api.cerebras.ai/v1',
    envKeys: ['CEREBRAS_API_KEY'],
    quotaNote: 'Optional fast-inference key',
    recommendedModels: ['llama3.1-8b'],
  },
  {
    id: 'mistral_optional',
    name: 'Mistral (optional)',
    layer: 2,
    strategy: 'fill_first',
    baseUrl: 'https://api.mistral.ai/v1',
    envKeys: ['MISTRAL_API_KEY'],
    quotaNote: 'Optional key (legacy free API plan moved to Vibe)',
    recommendedModels: ['mistral-small-latest'],
  },

  // Layer 3 — Keyless Safety Net (Fallback Priority)
  {
    id: 'ovhcloud_keyless',
    name: 'OVHcloud AI Endpoints (Keyless)',
    layer: 3,
    strategy: 'fallback',
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    envKeys: [],
    keyless: true,
    quotaNote: 'Rate-limited keyless safety net',
    recommendedModels: [],
  },
];

export function parseEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function resolveProviderBaseUrl(def: ProviderLayerDef, env: Record<string, string>): string {
  if (def.id === 'cloudflare_workers_ai') {
    const accountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) return '';
    return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
  }
  if (def.id === 'ovhcloud_keyless' && env.OVHCLOUD_AI_BASE_URL) {
    try {
      const parsed = new URL(env.OVHCLOUD_AI_BASE_URL);
      if (parsed.protocol === 'https:') return parsed.toString().replace(/\/+$/, '');
    } catch {
      // fall through to default
    }
  }
  return def.baseUrl;
}

function getArgValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return null;
}

async function probeProvider(
  def: ProviderLayerDef,
  env: Record<string, string>,
  dryRun: boolean,
): Promise<ProviderProbeResult> {
  const hasAllKeys = def.keyless || def.envKeys.every((k) => Boolean((env[k] || '').trim()));
  const baseUrl = resolveProviderBaseUrl(def, env);

  if (!hasAllKeys || !baseUrl) {
    return {
      id: def.id,
      name: def.name,
      layer: def.layer,
      strategy: def.strategy,
      baseUrl: def.baseUrl,
      configured: false,
      status: 'skipped_no_key',
      httpStatus: null,
      latencyMs: null,
      modelsFound: null,
      note: `Skipped — missing ${def.envKeys.join(', ')}`,
      recommendedModels: def.recommendedModels,
    };
  }

  if (dryRun) {
    return {
      id: def.id,
      name: def.name,
      layer: def.layer,
      strategy: def.strategy,
      baseUrl,
      configured: true,
      status: 'dry_run_ready',
      httpStatus: null,
      latencyMs: null,
      modelsFound: null,
      note: `${def.quotaNote} (dry-run; network probe skipped)`,
      recommendedModels: def.recommendedModels,
    };
  }

  const keyEnv = def.envKeys[0];
  const token = keyEnv ? (env[keyEnv] || '').trim() : '';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;

    let modelsFound: number | null = null;
    if (res.ok) {
      try {
        const json = (await res.json()) as { data?: unknown[]; models?: unknown[] };
        if (Array.isArray(json.data)) modelsFound = json.data.length;
        else if (Array.isArray(json.models)) modelsFound = json.models.length;
      } catch {
        modelsFound = null;
      }
    }

    return {
      id: def.id,
      name: def.name,
      layer: def.layer,
      strategy: def.strategy,
      baseUrl,
      configured: true,
      status: res.ok ? 'healthy' : res.status === 429 || res.status === 401 ? 'degraded' : 'offline',
      httpStatus: res.status,
      latencyMs,
      modelsFound,
      note: res.ok
        ? `OK${modelsFound != null ? ` · ${modelsFound} models` : ''} · ${def.quotaNote}`
        : `HTTP ${res.status} · check key/quota (${def.quotaNote})`,
      recommendedModels: def.recommendedModels,
    };
  } catch (err) {
    return {
      id: def.id,
      name: def.name,
      layer: def.layer,
      strategy: def.strategy,
      baseUrl,
      configured: true,
      status: 'offline',
      httpStatus: null,
      latencyMs: Date.now() - started,
      modelsFound: null,
      note: `Network error: ${err instanceof Error ? err.name : 'unknown'}`,
      recommendedModels: def.recommendedModels,
    };
  }
}

export function buildComboConfig(results: ProviderProbeResult[]) {
  const active = results.filter(
    (r) => r.status === 'healthy' || r.status === 'dry_run_ready',
  );
  return {
    combo: 'alolabs-free',
    brand: 'ALO Labs',
    internalOnly: true,
    generatedAt: new Date().toISOString(),
    circuitBreaker: {
      failoverOnStatuses: [429, 500, 502, 503, 504],
      requestTimeoutMs: 15000,
      failoverBudgetMs: 950,
      cooldownSeconds: 60,
      maxRetriesPerLayer: 2,
    },
    layers: {
      layer1_daily_reset: {
        strategy: 'round_robin_or_least_used',
        providers: active.filter((p) => p.layer === 1),
      },
      layer2_trial_and_throughput: {
        strategy: 'fill_first',
        providers: active.filter((p) => p.layer === 2),
      },
      layer3_keyless_safety_net: {
        strategy: 'fallback',
        providers: active.filter((p) => p.layer === 3),
      },
    },
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const explicitEnv = getArgValue('--env');
  const candidates = explicitEnv
    ? [explicitEnv]
    : ['deploy/omniroute-stack/.env', '.env'];
  const envPath = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  const outPath =
    getArgValue('--out') ||
    'deploy/omniroute-stack/generated/alolabs-free-combo.json';

  const fileEnv = parseEnvFile(envPath);
  const mergedEnv: Record<string, string> = { ...fileEnv };
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && v.trim() !== '') mergedEnv[k] = v;
  }

  console.log(`[alolabs-free-loop] env source: ${fs.existsSync(envPath) ? envPath : '(none found; checking process.env)'}`);
  console.log(`[alolabs-free-loop] mode: ${dryRun ? 'DRY RUN (no outbound probes)' : 'LIVE HTTP PROBE'}`);

  const results: ProviderProbeResult[] = [];
  for (const def of FREE_LOOP_PROVIDERS) {
    const r = await probeProvider(def, mergedEnv, dryRun);
    results.push(r);
    const ms = r.latencyMs != null ? ` ${r.latencyMs}ms` : '';
    const code = r.httpStatus != null ? ` HTTP ${r.httpStatus}` : '';
    console.log(`  L${r.layer} [${r.status.padEnd(14)}] ${r.name}${code}${ms} — ${r.note}`);
  }

  const combo = buildComboConfig(results);
  const resolvedOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true, mode: 0o700 });
  fs.writeFileSync(resolvedOut, `${JSON.stringify(combo, null, 2)}\n`, { mode: 0o600 });

  const activeCount = results.filter((r) => r.configured).length;
  console.log(`[alolabs-free-loop] active/configured providers: ${activeCount}/${results.length}`);
  console.log(`[alolabs-free-loop] wrote combo manifest: ${outPath}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((err) => {
    console.error('[alolabs-free-loop] failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
