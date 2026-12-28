import crypto from 'node:crypto';
import type { GatewayDatabaseState } from './types.ts';
import { sanitizeLogMessage } from './security.ts';
import { isFreeApiAgentRunning } from './freeApiAgent.ts';

export type SectorId =
  | 'free_ai'
  | 'free_coding'
  | 'free_email'
  | 'free_sms'
  | 'voice_media'
  | 'local_selfhosted';

export type QuotaCycle = 'daily' | 'weekly' | 'monthly' | 'unlimited_local';

export type SlotUnit = 'tokens' | 'requests' | 'emails' | 'sms' | 'minutes';

export type SlotStatus = 'ACTIVE' | 'LOW' | 'EXHAUSTED' | 'NEEDS_KEY' | 'OFFLINE';

export interface SectorLoopSlot {
  id: string;
  publicMaskId: string; // Safe branded ID for external callers (never leaks upstream name)
  sector: SectorId;
  label: string; // Admin-only internal label
  cycle: QuotaCycle;
  unit: SlotUnit;
  allowanceLimit: number; // 0 when unlimited_local
  usedAmount: number;
  resetAt: string | null;
  priority: number;
  requiresKey: boolean;
  hasKey: boolean;
  enabled: boolean;
  status: SlotStatus;
  lastUsedAt: string | null;
  notes: string;
}

export interface SectorDefinition {
  id: SectorId;
  title: string;
  publicAlias: string;
  description: string;
}

export interface SectorEventRecord {
  id: string;
  timestamp: string;
  sector: SectorId;
  action: string;
  detail: string;
}

export interface OssRadarRepo {
  fullName: string;
  url: string;
  description: string;
  stars: number;
  language: string;
  createdAt: string;
  suggestedSector: SectorId | 'ecosystem';
}

export interface VirtualOfficeAgentCard {
  id: string;
  role: string;
  desk: string;
  status: 'active' | 'idle' | 'needs_attention';
  summary: string;
}

export interface SectorStatusView extends SectorDefinition {
  activeSlotId: string | null;
  activeSlotLabel: string | null;
  nextFailoverLabel: string | null;
  totalSlots: number;
  readySlots: number;
  exhaustedSlots: number;
  needsKeySlots: number;
  slots: Array<SectorLoopSlot & { remainingAmount: number | null; usagePct: number }>;
}

export interface VirtualOfficeStatus {
  brandDomain: string;
  brandShieldEnabled: boolean;
  lastQuotaTickAt: string | null;
  lastOssScanAt: string | null;
  independence: {
    localRequests: number;
    externalRequests: number;
    localSharePct: number;
    readyLocalSlots: number;
    recordedTrainingMetadataCount: number;
    honestNote: string;
  };
  agents: VirtualOfficeAgentCard[];
  sectors: SectorStatusView[];
  recentEvents: SectorEventRecord[];
  ossRadar: OssRadarRepo[];
}

export const SECTOR_DEFINITIONS: SectorDefinition[] = [
  {
    id: 'free_ai',
    title: 'Free AI Inference',
    publicAlias: 'alo-free',
    description: 'General text & reasoning loop across daily, weekly, and monthly free-tier pools.',
  },
  {
    id: 'free_coding',
    title: 'Free Coding Agents',
    publicAlias: 'alo-free-coding',
    description: 'Tool-calling & code-generation models rotating automatically when quotas exhaust.',
  },
  {
    id: 'free_email',
    title: 'Free Email Sector',
    publicAlias: 'alo-email',
    description: 'Transactional email loop tracking monthly/daily sending allowances (connect keys or self-host).',
  },
  {
    id: 'free_sms',
    title: 'Free SMS Sector',
    publicAlias: 'alo-sms',
    description: 'SMS gateway loop for self-hosted SIM gateways and free-tier HTTP SMS providers.',
  },
  {
    id: 'voice_media',
    title: 'Voice, Audio & Media',
    publicAlias: 'alo-audio',
    description: 'Speech, TTS, image, and video free-tier loop behind unified ALO media routes.',
  },
  {
    id: 'local_selfhosted',
    title: 'Local / Self-Hosted',
    publicAlias: 'alo-local',
    description: 'Zero-quota local engines (Ollama, vLLM, llama.cpp, LM Studio) for full independence.',
  },
];

const MAX_EVENTS = 40;
const CYCLE_MS: Record<Exclude<QuotaCycle, 'unlimited_local'>, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
};

const BLOCKED_OSS_PATTERN = /porn|adult|nsfw|hentai|sex|xxx|crack|keygen|nulled|exploit-db|stealer|ransomware/i;

function nextResetIso(cycle: QuotaCycle, fromMs = Date.now()): string | null {
  if (cycle === 'unlimited_local') return null;
  return new Date(fromMs + CYCLE_MS[cycle]).toISOString();
}

function createInitialSlots(): SectorLoopSlot[] {
  const now = Date.now();
  return [
    // Free AI Inference
    {
      id: 'slot_ai_pollinations',
      publicMaskId: 'alo-ai-01',
      sector: 'free_ai',
      label: 'Pollinations.ai (No-Auth Free Tier)',
      cycle: 'daily',
      unit: 'requests',
      allowanceLimit: 500,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 1,
      requiresKey: false,
      hasKey: true,
      enabled: true,
      status: 'ACTIVE',
      lastUsedAt: null,
      notes: 'Zero-key public endpoint; rotates automatically when daily cap is reached.',
    },
    {
      id: 'slot_ai_llm7',
      publicMaskId: 'alo-ai-02',
      sector: 'free_ai',
      label: 'LLM7.io (No-Auth Free Tier)',
      cycle: 'daily',
      unit: 'requests',
      allowanceLimit: 400,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 2,
      requiresKey: false,
      hasKey: true,
      enabled: true,
      status: 'ACTIVE',
      lastUsedAt: null,
      notes: 'Backup zero-key slot in the Free AI loop.',
    },
    {
      id: 'slot_ai_openrouter',
      publicMaskId: 'alo-ai-03',
      sector: 'free_ai',
      label: 'OpenRouter :free Pool',
      cycle: 'daily',
      unit: 'requests',
      allowanceLimit: 200,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 3,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Add free OPENROUTER_API_KEY in Providers to unlock 20+ $0 models in loop.',
    },
    {
      id: 'slot_ai_groq_monthly',
      publicMaskId: 'alo-ai-04',
      sector: 'free_ai',
      label: 'Groq Free Cloud Quota',
      cycle: 'daily',
      unit: 'tokens',
      allowanceLimit: 500000,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 4,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Add free GROQ_API_KEY for high-speed Llama/Qwen failover.',
    },
    {
      id: 'slot_ai_scaleway_monthly',
      publicMaskId: 'alo-ai-05',
      sector: 'free_ai',
      label: 'Scaleway Free Token Pool',
      cycle: 'monthly',
      unit: 'tokens',
      allowanceLimit: 1000000,
      usedAmount: 0,
      resetAt: nextResetIso('monthly', now),
      priority: 5,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Monthly 1M free token slot; resets automatically every 30 days.',
    },

    // Free Coding
    {
      id: 'slot_code_aihorde',
      publicMaskId: 'alo-code-01',
      sector: 'free_coding',
      label: 'AI Horde Community Coding',
      cycle: 'daily',
      unit: 'requests',
      allowanceLimit: 300,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 1,
      requiresKey: false,
      hasKey: true,
      enabled: true,
      status: 'ACTIVE',
      lastUsedAt: null,
      notes: 'Anonymous community endpoint for coding fallbacks.',
    },
    {
      id: 'slot_code_github_models',
      publicMaskId: 'alo-code-02',
      sector: 'free_coding',
      label: 'GitHub Models Developer Tier',
      cycle: 'daily',
      unit: 'requests',
      allowanceLimit: 150,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 2,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Add GITHUB_MODELS_TOKEN to activate free developer coding quota.',
    },
    {
      id: 'slot_code_mistral_weekly',
      publicMaskId: 'alo-code-03',
      sector: 'free_coding',
      label: 'Mistral Codestral Free Experiment',
      cycle: 'weekly',
      unit: 'tokens',
      allowanceLimit: 1000000,
      usedAmount: 0,
      resetAt: nextResetIso('weekly', now),
      priority: 3,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Weekly rotating coding allowance (resets every 7 days).',
    },

    // Free Email
    {
      id: 'slot_email_resend',
      publicMaskId: 'alo-mail-01',
      sector: 'free_email',
      label: 'Resend Free Monthly Tier',
      cycle: 'monthly',
      unit: 'emails',
      allowanceLimit: 3000,
      usedAmount: 0,
      resetAt: nextResetIso('monthly', now),
      priority: 1,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Connect a free Resend API key to enable 3,000 emails/month in loop.',
    },
    {
      id: 'slot_email_brevo',
      publicMaskId: 'alo-mail-02',
      sector: 'free_email',
      label: 'Brevo Free Daily Relay',
      cycle: 'daily',
      unit: 'emails',
      allowanceLimit: 300,
      usedAmount: 0,
      resetAt: nextResetIso('daily', now),
      priority: 2,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Failover slot for 300 free emails/day after monthly pool exhausts.',
    },
    {
      id: 'slot_email_selfhost',
      publicMaskId: 'alo-mail-03',
      sector: 'free_email',
      label: 'Self-Hosted Open Agent Email / Plunk',
      cycle: 'unlimited_local',
      unit: 'emails',
      allowanceLimit: 0,
      usedAmount: 0,
      resetAt: null,
      priority: 3,
      requiresKey: false,
      hasKey: false,
      enabled: false,
      status: 'OFFLINE',
      lastUsedAt: null,
      notes: 'Enable once self-hosted SMTP / open-agent-email server is deployed.',
    },

    // Free SMS
    {
      id: 'slot_sms_android_gw',
      publicMaskId: 'alo-sms-01',
      sector: 'free_sms',
      label: 'Android SMS Gateway (Own SIM)',
      cycle: 'monthly',
      unit: 'sms',
      allowanceLimit: 1000,
      usedAmount: 0,
      resetAt: nextResetIso('monthly', now),
      priority: 1,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Pair capcom6/android-sms-gateway endpoint & token for low/zero-fee local SMS.',
    },
    {
      id: 'slot_sms_opensms',
      publicMaskId: 'alo-sms-02',
      sector: 'free_sms',
      label: 'OpenSMS HTTP Fallback',
      cycle: 'weekly',
      unit: 'sms',
      allowanceLimit: 100,
      usedAmount: 0,
      resetAt: nextResetIso('weekly', now),
      priority: 2,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Weekly backup HTTP SMS slot.',
    },

    // Voice & Media
    {
      id: 'slot_media_elevenlabs',
      publicMaskId: 'alo-media-01',
      sector: 'voice_media',
      label: 'ElevenLabs Free Monthly TTS',
      cycle: 'monthly',
      unit: 'minutes',
      allowanceLimit: 10,
      usedAmount: 0,
      resetAt: nextResetIso('monthly', now),
      priority: 1,
      requiresKey: true,
      hasKey: false,
      enabled: true,
      status: 'NEEDS_KEY',
      lastUsedAt: null,
      notes: 'Add ELEVENLABS_API_KEY in Providers for monthly TTS allocation.',
    },
    {
      id: 'slot_media_pocket_tts',
      publicMaskId: 'alo-media-02',
      sector: 'voice_media',
      label: 'Pocket TTS (Self-Hosted)',
      cycle: 'unlimited_local',
      unit: 'minutes',
      allowanceLimit: 0,
      usedAmount: 0,
      resetAt: null,
      priority: 2,
      requiresKey: false,
      hasKey: false,
      enabled: false,
      status: 'OFFLINE',
      lastUsedAt: null,
      notes: 'Unlimited open-source voice fallback when self-hosted service is running.',
    },

    // Local / Self-Hosted
    {
      id: 'slot_local_ollama',
      publicMaskId: 'alo-local-01',
      sector: 'local_selfhosted',
      label: 'Ollama Local Server (127.0.0.1:11434)',
      cycle: 'unlimited_local',
      unit: 'tokens',
      allowanceLimit: 0,
      usedAmount: 0,
      resetAt: null,
      priority: 1,
      requiresKey: false,
      hasKey: true,
      enabled: true,
      status: 'OFFLINE',
      lastUsedAt: null,
      notes: 'Zero third-party dependency once local Ollama server is online.',
    },
    {
      id: 'slot_local_vllm',
      publicMaskId: 'alo-local-02',
      sector: 'local_selfhosted',
      label: 'vLLM Local GPU (127.0.0.1:8000)',
      cycle: 'unlimited_local',
      unit: 'tokens',
      allowanceLimit: 0,
      usedAmount: 0,
      resetAt: null,
      priority: 2,
      requiresKey: false,
      hasKey: true,
      enabled: true,
      status: 'OFFLINE',
      lastUsedAt: null,
      notes: 'High-throughput self-hosted GPU node for independent team agents.',
    },
  ];
}

let slots: SectorLoopSlot[] = createInitialSlots();
let events: SectorEventRecord[] = [];
let ossRadar: OssRadarRepo[] = [];
let brandShieldEnabled = true;
let lastQuotaTickAt: string | null = null;
let lastOssScanAt: string | null = null;

function appendEvent(sector: SectorId, action: string, detail: string): void {
  events.unshift({
    id: `voevt_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    sector,
    action,
    detail: sanitizeLogMessage(detail),
  });
  if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
}

export function isBrandShieldEnabled(): boolean {
  return brandShieldEnabled;
}

export function setBrandShieldEnabled(enabled: boolean): boolean {
  brandShieldEnabled = enabled;
  appendEvent(
    'free_ai',
    'brand_shield_updated',
    enabled
      ? 'Single-brand shield enabled: public endpoints report only api.alolabs.net / alolabs.'
      : 'Single-brand shield disabled (admin override).'
  );
  return brandShieldEnabled;
}

function recomputeSlotStatus(slot: SectorLoopSlot): SlotStatus {
  if (!slot.enabled) return 'OFFLINE';
  if (slot.requiresKey && !slot.hasKey) return 'NEEDS_KEY';
  if (slot.cycle === 'unlimited_local') return slot.status === 'OFFLINE' ? 'OFFLINE' : 'ACTIVE';
  if (slot.allowanceLimit > 0 && slot.usedAmount >= slot.allowanceLimit) return 'EXHAUSTED';
  if (slot.allowanceLimit > 0 && slot.usedAmount / slot.allowanceLimit >= 0.8) return 'LOW';
  return 'ACTIVE';
}

function syncSlotsFromGatewayState(state: GatewayDatabaseState): void {
  const hasHealthy = (substr: string) =>
    state.providers.some((p) => p.baseUrl.toLowerCase().includes(substr) && p.healthStatus === 'healthy');
  const hasConfigured = (substr: string) =>
    state.providers.some(
      (p) =>
        p.baseUrl.toLowerCase().includes(substr) &&
        (!p.requiresApiKey ||
          p.hasEnvKey ||
          p.hasStoredCredential ||
          state.credentialPool.some((c) => c.providerId === p.id && c.enabled))
    );

  const mappings: Array<{ slotId: string; match: string; local?: boolean }> = [
    { slotId: 'slot_ai_openrouter', match: 'openrouter.ai' },
    { slotId: 'slot_ai_groq_monthly', match: 'api.groq.com' },
    { slotId: 'slot_ai_scaleway_monthly', match: 'api.scaleway.ai' },
    { slotId: 'slot_code_github_models', match: 'models.inference.ai.azure.com' },
    { slotId: 'slot_code_mistral_weekly', match: 'api.mistral.ai' },
    { slotId: 'slot_media_elevenlabs', match: 'api.elevenlabs.io' },
    { slotId: 'slot_local_ollama', match: '11434', local: true },
    { slotId: 'slot_local_vllm', match: '8000', local: true },
  ];

  for (const map of mappings) {
    const slot = slots.find((s) => s.id === map.slotId);
    if (!slot) continue;
    if (map.local) {
      slot.status = hasHealthy(map.match) ? 'ACTIVE' : 'OFFLINE';
    } else {
      slot.hasKey = hasConfigured(map.match);
      slot.status = recomputeSlotStatus(slot);
    }
  }
}

export function runQuotaAccountantTick(state?: GatewayDatabaseState, nowMs = Date.now()): {
  resetCount: number;
  exhaustedCount: number;
  activeCount: number;
} {
  if (state) syncSlotsFromGatewayState(state);

  let resetCount = 0;
  let exhaustedCount = 0;
  let activeCount = 0;

  for (const slot of slots) {
    if (slot.cycle !== 'unlimited_local' && slot.resetAt && nowMs >= Date.parse(slot.resetAt)) {
      slot.usedAmount = 0;
      slot.resetAt = nextResetIso(slot.cycle, nowMs);
      slot.status = recomputeSlotStatus(slot);
      resetCount += 1;
      appendEvent(
        slot.sector,
        'quota_reset',
        `${slot.label} (${slot.cycle}) quota reset — returned to rotation pool.`
      );
    } else {
      slot.status = recomputeSlotStatus(slot);
    }
    if (slot.status === 'EXHAUSTED') exhaustedCount += 1;
    if (slot.status === 'ACTIVE' || slot.status === 'LOW') activeCount += 1;
  }

  lastQuotaTickAt = new Date(nowMs).toISOString();
  return { resetCount, exhaustedCount, activeCount };
}

export function selectNextActiveSlot(sector: SectorId): SectorLoopSlot | null {
  const candidates = slots
    .filter((s) => s.sector === sector && (s.status === 'ACTIVE' || s.status === 'LOW'))
    .sort((a, b) => a.priority - b.priority);
  return candidates[0] ?? null;
}

export function recordSlotUsage(
  slotId: string,
  amount: number
): { slot: SectorLoopSlot; failedOverTo: SectorLoopSlot | null } {
  const slot = slots.find((s) => s.id === slotId);
  if (!slot) throw new Error(`Unknown sector slot: ${slotId}`);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Usage amount must be a non-negative number.');

  const prevStatus = slot.status;
  slot.usedAmount += Math.round(amount);
  slot.lastUsedAt = new Date().toISOString();
  slot.status = recomputeSlotStatus(slot);

  let failedOverTo: SectorLoopSlot | null = null;
  if (slot.status === 'EXHAUSTED' && prevStatus !== 'EXHAUSTED') {
    failedOverTo = selectNextActiveSlot(slot.sector);
    appendEvent(
      slot.sector,
      'auto_failover',
      failedOverTo
        ? `${slot.label} hit its ${slot.cycle} limit; auto-switched to ${failedOverTo.label}.`
        : `${slot.label} hit its ${slot.cycle} limit; no standby slot is ready in this sector.`
    );
  }
  return { slot, failedOverTo };
}

export function addSectorSlot(input: {
  sector: SectorId;
  label: string;
  cycle: QuotaCycle;
  unit: SlotUnit;
  allowanceLimit: number;
  priority: number;
  requiresKey: boolean;
  hasKey?: boolean;
  notes?: string;
}): SectorLoopSlot {
  const sameSectorCount = slots.filter((s) => s.sector === input.sector).length;
  const now = Date.now();
  const slot: SectorLoopSlot = {
    id: `slot_${input.sector}_${crypto.randomUUID().slice(0, 6)}`,
    publicMaskId: `alo-${input.sector.slice(0, 4)}-${String(sameSectorCount + 1).padStart(2, '0')}`,
    sector: input.sector,
    label: sanitizeLogMessage(input.label.trim()),
    cycle: input.cycle,
    unit: input.unit,
    allowanceLimit: input.cycle === 'unlimited_local' ? 0 : Math.max(1, Math.round(input.allowanceLimit)),
    usedAmount: 0,
    resetAt: nextResetIso(input.cycle, now),
    priority: Math.max(1, Math.round(input.priority)),
    requiresKey: input.requiresKey,
    hasKey: input.requiresKey ? Boolean(input.hasKey) : true,
    enabled: true,
    status: 'ACTIVE',
    lastUsedAt: null,
    notes: sanitizeLogMessage(input.notes?.trim() || 'Added via Virtual Office Sector Manager.'),
  };
  slot.status = recomputeSlotStatus(slot);
  slots.push(slot);
  appendEvent(input.sector, 'slot_added', `Added ${slot.label} (${slot.cycle}) to ${slot.sector} loop.`);
  return slot;
}

export function buildPublicBrandedSectors(): Array<{
  sector: SectorId;
  alias: string;
  title: string;
  status: 'active' | 'standby' | 'needs_setup';
  availableCapacitySlots: number;
}> {
  return SECTOR_DEFINITIONS.map((def) => {
    const sectorSlots = slots.filter((s) => s.sector === def.id);
    const ready = sectorSlots.filter((s) => s.status === 'ACTIVE' || s.status === 'LOW').length;
    const exhausted = sectorSlots.filter((s) => s.status === 'EXHAUSTED').length;
    return {
      sector: def.id,
      alias: def.publicAlias,
      title: def.title,
      status: ready > 0 ? 'active' : exhausted > 0 ? 'standby' : 'needs_setup',
      availableCapacitySlots: ready,
    };
  });
}

function classifyOssSector(text: string): SectorId | 'ecosystem' {
  const lower = text.toLowerCase();
  if (/sms|whatsapp|twilio|otp/.test(lower)) return 'free_sms';
  if (/email|smtp|mail|inbox|newsletter/.test(lower)) return 'free_email';
  if (/tts|stt|whisper|voice|audio|video|music|diffusion/.test(lower)) return 'voice_media';
  if (/ollama|vllm|llama\.cpp|local llm|gguf/.test(lower)) return 'local_selfhosted';
  if (/coding agent|code agent|ide|developer|cli agent/.test(lower)) return 'free_coding';
  if (/llm gateway|ai gateway|free api|mcp|openrouter/.test(lower)) return 'free_ai';
  return 'ecosystem';
}

export async function scanRecentOpenSourceRepos(options?: {
  days?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ found: OssRadarRepo[]; error?: string }> {
  const days = Math.min(180, Math.max(7, options?.days ?? 90));
  const sinceDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const query = encodeURIComponent(`(ai agent OR llm gateway OR mcp OR email OR sms) created:>=${sinceDate}`);
  const url = `https://api.github.com/search/repositories?q=${query}&sort=stars&order=desc&per_page=15`;

  // Strict allowlist check: official GitHub search API over HTTPS only
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.github.com') {
    return { found: [], error: 'OSS radar URL blocked by host allowlist.' };
  }

  try {
    const fetchFn = options?.fetchImpl ?? fetch;
    const resp = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ALO-Labs-AI-Gateway/1.0',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) {
      return { found: [], error: `GitHub search API returned HTTP ${resp.status}.` };
    }
    const json = (await resp.json()) as {
      items?: Array<{
        full_name?: string;
        html_url?: string;
        description?: string | null;
        stargazers_count?: number;
        language?: string | null;
        created_at?: string;
      }>;
    };
    const items = Array.isArray(json.items) ? json.items : [];
    const safeRepos: OssRadarRepo[] = [];
    for (const item of items) {
      if (!item.full_name || !item.html_url) continue;
      if (!item.html_url.startsWith('https://github.com/')) continue;
      const hay = `${item.full_name} ${item.description || ''}`;
      if (BLOCKED_OSS_PATTERN.test(hay)) continue;
      safeRepos.push({
        fullName: item.full_name,
        url: item.html_url,
        description: sanitizeLogMessage((item.description || 'Open-source repository').slice(0, 180)),
        stars: Number(item.stargazers_count || 0),
        language: item.language || 'Unknown',
        createdAt: item.created_at || new Date().toISOString(),
        suggestedSector: classifyOssSector(hay),
      });
    }
    ossRadar = safeRepos;
    lastOssScanAt = new Date().toISOString();
    appendEvent(
      'free_ai',
      'oss_radar_scan',
      `Scanned GitHub last ${days} days: found ${safeRepos.length} safe trending open-source repositories.`
    );
    return { found: safeRepos };
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error)?.message || 'OSS radar scan failed.');
    return { found: [], error: msg };
  }
}

export function buildVirtualOfficeStatus(state: GatewayDatabaseState): VirtualOfficeStatus {
  syncSlotsFromGatewayState(state);

  const sectors: SectorStatusView[] = SECTOR_DEFINITIONS.map((def) => {
    const sectorSlots = slots
      .filter((s) => s.sector === def.id)
      .sort((a, b) => a.priority - b.priority)
      .map((s) => ({
        ...s,
        remainingAmount:
          s.cycle === 'unlimited_local' ? null : Math.max(0, s.allowanceLimit - s.usedAmount),
        usagePct:
          s.cycle === 'unlimited_local' || s.allowanceLimit <= 0
            ? 0
            : Math.min(100, Math.round((s.usedAmount / s.allowanceLimit) * 100)),
      }));
    const ready = sectorSlots.filter((s) => s.status === 'ACTIVE' || s.status === 'LOW');
    const exhausted = sectorSlots.filter((s) => s.status === 'EXHAUSTED').length;
    const needsKey = sectorSlots.filter((s) => s.status === 'NEEDS_KEY').length;
    return {
      ...def,
      activeSlotId: ready[0]?.id ?? null,
      activeSlotLabel: ready[0]?.label ?? null,
      nextFailoverLabel: ready[1]?.label ?? null,
      totalSlots: sectorSlots.length,
      readySlots: ready.length,
      exhaustedSlots: exhausted,
      needsKeySlots: needsKey,
      slots: sectorSlots,
    };
  });

  const localRequests = state.requestLogs.filter((l) => l.isLocal).length;
  const externalRequests = state.requestLogs.filter((l) => !l.isLocal && l.classification !== 'system').length;
  const totalReq = localRequests + externalRequests;
  const localSharePct = totalReq > 0 ? Math.round((localRequests / totalReq) * 100) : 0;
  const readyLocalSlots = slots.filter(
    (s) => s.sector === 'local_selfhosted' && s.status === 'ACTIVE'
  ).length;

  const totalActiveSlots = sectors.reduce((sum, s) => sum + s.readySlots, 0);
  const totalNeedsKey = sectors.reduce((sum, s) => sum + s.needsKeySlots, 0);

  const agents: VirtualOfficeAgentCard[] = [
    {
      id: 'agent_quota_accountant',
      role: 'Quota Accountant Agent',
      desk: 'Finance & Cycles Desk',
      status: 'active',
      summary: `Tracks daily, weekly & monthly caps across ${slots.length} slots (${totalActiveSlots} active, ${totalNeedsKey} need key).`,
    },
    {
      id: 'agent_free_discovery',
      role: 'Free-API Discovery Agent',
      desk: 'Provider Watch Desk',
      status: isFreeApiAgentRunning() ? 'active' : 'idle',
      summary: 'Checks OpenRouter $0 catalog & zero-key providers on scheduled loop.',
    },
    {
      id: 'agent_oss_radar',
      role: 'OSS Radar Agent',
      desk: 'Open-Source Research Desk',
      status: ossRadar.length > 0 ? 'active' : 'idle',
      summary:
        ossRadar.length > 0
          ? `Tracking ${ossRadar.length} safe trending repos created in the last 90 days.`
          : 'Ready to scan GitHub for top open-source tools from the last 90 days.',
    },
    {
      id: 'agent_brand_shield',
      role: 'Brand Shield Agent',
      desk: 'Gateway Security Desk',
      status: brandShieldEnabled ? 'active' : 'needs_attention',
      summary: brandShieldEnabled
        ? 'External callers only see api.alolabs.net / alolabs (upstream providers masked).'
        : 'Brand shielding is paused — upstream provider IDs may appear on /v1/models.',
    },
    {
      id: 'agent_local_independence',
      role: 'Local Independence Tracker',
      desk: 'Self-Hosting Desk',
      status: readyLocalSlots > 0 ? 'active' : 'needs_attention',
      summary:
        readyLocalSlots > 0
          ? `${readyLocalSlots} local engine(s) live (${localSharePct}% of logged traffic self-hosted).`
          : 'No local engine connected yet — start Ollama/vLLM to shift away from external free tiers.',
    },
  ];

  return {
    brandDomain: 'api.alolabs.net',
    brandShieldEnabled,
    lastQuotaTickAt,
    lastOssScanAt,
    independence: {
      localRequests,
      externalRequests,
      localSharePct,
      readyLocalSlots,
      recordedTrainingMetadataCount: state.requestLogs.filter((l) => l.httpStatus >= 200 && l.httpStatus < 300).length,
      honestNote:
        'Tracks real routing outcomes and local-engine traffic share. Training custom foundation models requires dedicated GPU infrastructure and curated datasets outside this gateway process.',
    },
    agents,
    sectors,
    recentEvents: events.slice(0, 20),
    ossRadar,
  };
}

export function resetSectorLoopsForTests(): void {
  slots = createInitialSlots();
  events = [];
  ossRadar = [];
  brandShieldEnabled = true;
  lastQuotaTickAt = null;
  lastOssScanAt = null;
}
