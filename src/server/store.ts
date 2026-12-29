import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildSeedEcosystemResources } from './ecosystemSeed.ts';
import type {
  GatewayDatabaseState,
  ProviderRecord,
  ModelRecord,
  RoutingPolicy,
  ReleaseGateRecord,
  CircuitBreakerRecord,
  AuditEvent,
  RequestLogRecord,
  ModelValidationRun,
} from './types.ts';
import { seedIntegrations, seedTools } from './platform.ts';
import { DEFAULT_ALERT_RULES, mergeAlertRules } from './alertRules.ts';
import { recordSignal } from './signals.ts';

/**
 * Data directory resolution (evaluated per load, not cached at import time,
 * so tests and operators can redirect state via ALO_GATEWAY_DATA_DIR
 * without a code change). Default: <cwd>/data.
 */
export function getDataDir(): string {
  const override = process.env.ALO_GATEWAY_DATA_DIR?.trim() || process.env.GATEWAY_DATA_DIR?.trim();
  return override ? path.resolve(override) : path.resolve(process.cwd(), 'data');
}

export function getStateFilePath(): string {
  return path.join(getDataDir(), 'gateway-state.json');
}

export function getBackupStateFilePath(): string {
  return `${getStateFilePath()}.bak`;
}

function stateFilePath(): string {
  return getStateFilePath();
}

function nowIso(): string {
  return new Date().toISOString();
}

function buildSeedState(): GatewayDatabaseState {
  const ts = nowIso();
  const hasGeminiEnv = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenRouterEnv = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const ollamaUrl = process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434';
  const vllmUrl = process.env.VLLM_BASE_URL?.trim() || '';

  const providers: ProviderRecord[] = [
    {
      id: 'prov_gemini',
      name: 'Google Gemini API',
      type: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
      priority: 2,
      isLocal: false,
      requiresApiKey: true,
      hasEnvKey: hasGeminiEnv,
      hasStoredCredential: false,
      healthStatus: hasGeminiEnv ? 'unknown' : 'unconfigured',
      healthMessage: hasGeminiEnv
        ? 'Environment credential detected. Run health check to verify live reachability.'
        : 'GEMINI_API_KEY environment secret is not configured.',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: 'Account-dependent',
        note: 'Free-tier eligibility varies by model and API key billing status; paid-only models require billing-enabled keys.',
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 8,
      cooldownSeconds: 30,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'prov_openrouter',
      name: 'OpenRouter',
      type: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      enabled: true,
      priority: 3,
      isLocal: false,
      requiresApiKey: true,
      hasEnvKey: hasOpenRouterEnv,
      hasStoredCredential: false,
      healthStatus: hasOpenRouterEnv ? 'unknown' : 'unconfigured',
      healthMessage: hasOpenRouterEnv
        ? 'Environment credential detected. Run discovery to fetch live model pricing.'
        : 'OPENROUTER_API_KEY is not configured. Add a credential in Admin > Providers.',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: 'Model-specific',
        note: 'Pricing and free-tier availability must be read from OpenRouter live /models metadata.',
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 5,
      cooldownSeconds: 45,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'prov_ollama',
      name: 'Ollama (Local)',
      type: 'ollama',
      baseUrl: ollamaUrl,
      enabled: true,
      priority: 1,
      isLocal: true,
      requiresApiKey: false,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: 'unknown',
      healthMessage: 'Local inference engine not yet probed. May be offline in hosted containers.',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: 'Local hardware',
        note: 'No external token quota; bounded by host RAM, CPU, and GPU capacity.',
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 2,
      cooldownSeconds: 20,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'prov_vllm',
      name: 'vLLM (Local OpenAI-compatible)',
      type: 'vllm',
      baseUrl: vllmUrl || 'http://127.0.0.1:8000',
      enabled: Boolean(vllmUrl),
      priority: 1,
      isLocal: true,
      requiresApiKey: false,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: vllmUrl ? 'unknown' : 'unconfigured',
      healthMessage: vllmUrl
        ? 'VLLM_BASE_URL configured. Run health check to verify.'
        : 'VLLM_BASE_URL is not configured.',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: 'Local GPU',
        note: 'Optional high-throughput local engine; requires dedicated GPU server.',
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 4,
      cooldownSeconds: 20,
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  // Seed accurate Gemini model metadata (pending validation until live probe runs)
  const models: ModelRecord[] = [
    {
      id: 'gemini:gemini-helium',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-helium',
      displayName: 'Gemini Helium',
      classification: 'free_restricted',
      validationStatus: 'pending',
      enabled: true,
      contextWindow: 1048576,
      inputModalities: ['text', 'image', 'audio', 'video', 'document'],
      outputModalities: ['text'],
      capabilities: {
        toolCalling: true,
        vision: true,
        streaming: true,
        reasoning: true,
        structuredOutput: true,
      },
      pricing: {
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        note: 'Eligible for rate-limited free tier depending on account; check provider billing dashboard.',
        source: 'policy_note',
      },
      rateLimitNote: 'Subject to Google Gemini API RPM/RPD limits per project tier.',
      availability: hasGeminiEnv ? 'unverified' : 'offline',
      priority: 10,
      lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null,
      aliases: ['alo-auto', 'alo-free', 'alo-coding'],
      notes: 'Primary general-purpose Gemini model via Interactions API.',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'gemini:gemini-3.5-flash-lite',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-3.5-flash-lite',
      displayName: 'Gemini 3.5 Flash Lite',
      classification: 'free_restricted',
      validationStatus: 'pending',
      enabled: true,
      contextWindow: 1048576,
      inputModalities: ['text', 'image', 'audio'],
      outputModalities: ['text'],
      capabilities: {
        toolCalling: true,
        vision: true,
        streaming: true,
        reasoning: false,
        structuredOutput: true,
      },
      pricing: {
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        note: 'Fast low-latency Gemini tier; availability depends on project quota.',
        source: 'policy_note',
      },
      rateLimitNote: 'Subject to Google Gemini API RPM/RPD limits.',
      availability: hasGeminiEnv ? 'unverified' : 'offline',
      priority: 15,
      lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null,
      aliases: ['alo-fast', 'alo-free'],
      notes: 'Low-latency target for rapid classification, drafts, and fast replies.',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'gemini:gemini-4-neon',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-4-neon',
      displayName: 'Gemini 4 Neon',
      classification: 'paid_hosted',
      validationStatus: 'pending',
      enabled: true,
      contextWindow: 1048576,
      inputModalities: ['text', 'image', 'audio', 'video', 'document'],
      outputModalities: ['text'],
      capabilities: {
        toolCalling: true,
        vision: true,
        streaming: true,
        reasoning: true,
        structuredOutput: true,
      },
      pricing: {
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        note: 'Paid-tier Gemini API key required; never selected by free_first unless explicitly allowed.',
        source: 'policy_note',
      },
      rateLimitNote: 'Requires billing-enabled Gemini API key.',
      availability: hasGeminiEnv ? 'unverified' : 'offline',
      priority: 50,
      lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null,
      aliases: ['alo-coding'],
      notes: 'Complex coding, math, and interactive reasoning model.',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'gemini:gemini-4-carbon',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-4-carbon',
      displayName: 'Gemini 4 Carbon (High Thinking)',
      classification: 'paid_hosted',
      validationStatus: 'pending',
      enabled: true,
      contextWindow: 1048576,
      inputModalities: ['text', 'image', 'document'],
      outputModalities: ['text'],
      capabilities: {
        toolCalling: true,
        vision: true,
        streaming: true,
        reasoning: true,
        structuredOutput: true,
      },
      pricing: {
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        note: 'Paid-tier Gemini API key required; invoked with thinking_level="high" and no max_output_tokens cap.',
        source: 'policy_note',
      },
      rateLimitNote: 'Requires billing-enabled Gemini API key.',
      availability: hasGeminiEnv ? 'unverified' : 'offline',
      priority: 60,
      lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null,
      aliases: ['alo-reasoning'],
      notes: 'Deep architectural reasoning, security analysis, and complex root-cause debugging.',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'gemini:gemini-decision-2',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-decision-2',
      displayName: 'Gemini Decision 2',
      classification: 'free_restricted',
      validationStatus: 'pending',
      enabled: true,
      contextWindow: 262144,
      inputModalities: ['text', 'image', 'audio', 'video', 'document'],
      outputModalities: ['calibrated_probabilities'],
      capabilities: {
        toolCalling: false,
        vision: true,
        streaming: false,
        reasoning: false,
        structuredOutput: true,
      },
      pricing: {
        inputPerMillionUsd: null,
        outputPerMillionUsd: 0,
        note: 'Zero generated output tokens (total_output_tokens === 0). Uses Decisions API v1beta.',
        source: 'policy_note',
      },
      rateLimitNote: 'Up to 1,000 independent questions per batched request.',
      availability: hasGeminiEnv ? 'unverified' : 'offline',
      priority: 5,
      lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null,
      aliases: [],
      notes: 'Calibrated yes/no (noul), choice routing, and ordered rubric scoring via ai.decisions.create.',
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  const routingPolicy: RoutingPolicy = {
    mode: 'free_first',
    defaultAlias: 'alo-auto',
    allowPaidFallback: false,
    enableLocalModels: true,
    enableFreeModels: true,
    enablePaidModels: false,
    maxRetries: 2,
    requestTimeoutMs: 120000,
    defaultCooldownSeconds: 30,
    priorityOrder: ['local', 'free_hosted', 'free_restricted', 'paid_hosted'],
    aliasBindings: {
      'alo-auto': ['gemini:gemini-helium', 'gemini:gemini-3.5-flash-lite'],
      'alo-free': ['gemini:gemini-helium', 'gemini:gemini-3.5-flash-lite'],
      'alo-free-coding': ['gemini:gemini-helium', 'gemini:gemini-3.5-flash-lite'],
      'alo-coding': ['gemini:gemini-helium', 'gemini:gemini-4-neon'],
      'alo-local': [],
      'alo-fast': ['gemini:gemini-3.5-flash-lite', 'gemini:gemini-helium'],
      'alo-reasoning': ['gemini:gemini-4-carbon', 'gemini:gemini-4-neon', 'gemini:gemini-helium'],
      'alo-image': [],
      'alo-video': [],
      'alo-audio': [],
      'alo-vision': [],
      'alo-embedding': [],
    },
    updatedAt: ts,
  };

  const circuitBreakers: CircuitBreakerRecord[] = providers.map((p) => ({
    providerId: p.id,
    state: 'CLOSED',
    failureCount: 0,
    failureThreshold: 3,
    lastFailureAt: null,
    openedAt: null,
    nextAttemptAt: null,
    lastError: null,
  }));

  const releaseGates: ReleaseGateRecord[] = [
    {
      id: 'gate_0',
      gate: 'GATE 0',
      title: 'Repository & Infrastructure Audit',
      status: 'BLOCKED',
      evidence:
        'Canonical /home/user/alolabs workspace and Git remote are not mounted in this sandbox. Standalone gateway workspace audited in ALO_AI_GATEWAY_AUDIT.md.',
      updatedAt: ts,
    },
    {
      id: 'gate_1',
      gate: 'GATE 1',
      title: 'Core Gateway Foundation',
      status: 'NOT TESTED',
      evidence: 'Control plane, atomic state store, API-key SHA-256 auth, and health endpoints implemented. Pending live test execution.',
      updatedAt: ts,
    },
    {
      id: 'gate_2',
      gate: 'GATE 2',
      title: 'Provider Readiness & Discovery',
      status: 'NOT TESTED',
      evidence: hasGeminiEnv
        ? 'GEMINI_API_KEY present in environment. OpenRouter/Ollama/vLLM unconfigured or unprobed.'
        : 'No provider credentials detected in environment.',
      updatedAt: ts,
    },
    {
      id: 'gate_3',
      gate: 'GATE 3',
      title: 'Anthropic & OpenAI Protocol Readiness',
      status: 'NOT TESTED',
      evidence: '/v1/messages and /v1/chat/completions implemented with SSE streaming & tool translation.',
      updatedAt: ts,
    },
    {
      id: 'gate_4',
      gate: 'GATE 4',
      title: 'Free-First Routing & Fallback Readiness',
      status: 'NOT TESTED',
      evidence: 'Capability filtering, circuit breakers, paid-fallback lock, and Decisions API router implemented.',
      updatedAt: ts,
    },
    {
      id: 'gate_5',
      gate: 'GATE 5',
      title: 'Security & Boundary Verification',
      status: 'NOT TESTED',
      evidence: 'AES-256-GCM encryption, SSRF validation, scrypt admin auth, SHA-256 key hashes, and log redaction implemented.',
      updatedAt: ts,
    },
    {
      id: 'gate_6',
      gate: 'GATE 6',
      title: 'Production Ubuntu Deployment (api.alolabs.net)',
      status: 'BLOCKED',
      evidence: 'Requires Ubuntu host SSH access, DNS configuration for api.alolabs.net, TLS termination, and live Claude Code client tests.',
      updatedAt: ts,
    },
  ];

  return {
    version: 1,
    providers,
    providerCredentials: [],
    models,
    routingPolicy,
    apiKeys: [],
    circuitBreakers,
    requestLogs: [],
    validationRuns: [],
    alertRules: DEFAULT_ALERT_RULES,
    alertEvents: [],
    alertLastEvaluatedAt: null,
    auditEvents: [
      {
        id: `aud_${crypto.randomUUID().slice(0, 8)}`,
        timestamp: ts,
        actor: 'system',
        action: 'gateway_initialized',
        target: 'control_plane',
        detail: 'Initialized standalone ALO AI Gateway state store without hardcoded secrets or fabricated metrics.',
      },
    ],
    releaseGates,
    organizations: [],
    workspaces: [],
    projects: [],
    quotaLedger: [],
    platformJobs: [],
    approvals: [],
    tools: seedTools(),
    agents: [],
    integrations: seedIntegrations(),
    codeWorkspaces: [],
    agentRuns: [],
    adminAuth: null,
    credentialPool: [],
    rotationEvents: [],
    rotationSettings: {
      enabled: true,
      strategy: 'quota_aware_priority',
      sameProviderRotation: true,
      crossProviderFallback: true,
      localFallback: true,
      lowQuotaThresholdPct: 15,
      defaultCooldownSeconds: 45,
      updatedAt: ts,
    },
    ecosystemResources: buildSeedEcosystemResources(ts),
    ecosystemAccounts: [],
    ecosystemSubmissions: [],
    evolutionProposals: [],
    reflexionLessons: [],
    verifiedSkills: [],
    memoryEntries: [],
    knowledgeDocuments: [],
    skillCatalog: [],
    skillEvaluations: [],
  };
}

let cachedState: GatewayDatabaseState | null = null;

function ensureDataDir(): void {
  const dir = getDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

/** Backfill collections added in later versions for older state files. */
function normalizeLoadedState(parsed: GatewayDatabaseState): GatewayDatabaseState {
  // Backfill new Sections 32-34 collections for existing state files
  if (!Array.isArray(parsed.credentialPool)) parsed.credentialPool = [];
  if (!Array.isArray(parsed.rotationEvents)) parsed.rotationEvents = [];
  if (!parsed.rotationSettings) {
    parsed.rotationSettings = {
      enabled: true,
      strategy: 'quota_aware_priority',
      sameProviderRotation: true,
      crossProviderFallback: true,
      localFallback: true,
      lowQuotaThresholdPct: 15,
      defaultCooldownSeconds: 45,
      updatedAt: nowIso(),
    };
  }
  if (!Array.isArray(parsed.ecosystemResources)) {
    parsed.ecosystemResources = buildSeedEcosystemResources(nowIso());
  } else {
    // Merge any newly added curated seed items without overwriting admin edits
    const existingUrls = new Set(
      parsed.ecosystemResources.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase())
    );
    const seedAll = buildSeedEcosystemResources(nowIso());
    for (const seedItem of seedAll) {
      const norm = seedItem.url.trim().replace(/\/+$/, '').toLowerCase();
      if (!existingUrls.has(norm)) {
        parsed.ecosystemResources.push(seedItem);
        existingUrls.add(norm);
      } else {
        const match = parsed.ecosystemResources.find(
          (r) => r.url.trim().replace(/\/+$/, '').toLowerCase() === norm
        );
        if (match && (!match.tags || match.tags.length === 0)) {
          match.tags = seedItem.tags;
        }
        if (
          match &&
          (match.id === 'eco_modern_web_guidance_repo' ||
            match.id === 'eco_modern_web_guidance' ||
            match.id === 'eco_dokploy' ||
            match.id === 'eco_litellm_repo')
        ) {
          if (match.status === 'needs_review' && seedItem.status === 'approved') {
            match.status = 'approved';
          }
          if (seedItem.pinned && !match.pinned) {
            match.pinned = true;
          }
          if (!match.notes.includes('GitHub verified HTTP 200')) {
            match.notes = seedItem.notes;
          }
        }
      }
    }
  }
  if (!Array.isArray(parsed.ecosystemAccounts)) parsed.ecosystemAccounts = [];
  if (!Array.isArray(parsed.ecosystemSubmissions)) parsed.ecosystemSubmissions = [];
  if (!Array.isArray(parsed.evolutionProposals)) parsed.evolutionProposals = [];
  if (!Array.isArray(parsed.reflexionLessons)) parsed.reflexionLessons = [];
  if (!Array.isArray(parsed.verifiedSkills)) parsed.verifiedSkills = [];
  if (!Array.isArray(parsed.memoryEntries)) parsed.memoryEntries = [];
  if (!Array.isArray(parsed.knowledgeDocuments)) parsed.knowledgeDocuments = [];
  if (!Array.isArray(parsed.skillCatalog)) parsed.skillCatalog = [];
  if (!Array.isArray(parsed.skillEvaluations)) parsed.skillEvaluations = [];
  if (!Array.isArray(parsed.providers)) parsed.providers = [];
  for (const p of parsed.providers) {
    if (
      p.type === 'openai' &&
      (p.id.startsWith('prov_litellm_proxy') || /litellm proxy/i.test(p.name))
    ) {
      p.type = 'litellm';
      p.quotaStatus = {
        ...p.quotaStatus,
        note: 'Native BerriAI LiteLLM upstream router adapter serving 100+ providers with unified failover.',
      };
    }
    if (p.type === 'litellm' && p.maxConcurrentRequests < 8) {
      p.maxConcurrentRequests = 8;
    }
  }
  if (!Array.isArray(parsed.models)) parsed.models = [];
  // Remove recursive self-loop models previously ingested from local :8080 proxy looping back to ALO Gateway
  const removedSelfLoopIds = new Set<string>();
  parsed.models = parsed.models.filter((m) => {
    const isSelfLoop =
      m.providerId === 'prov_llamacpp_64fbfb' &&
      /^(gemini:|prov_)/.test(m.providerModelId);
    if (isSelfLoop) removedSelfLoopIds.add(m.id);
    return !isSelfLoop;
  });
  if (removedSelfLoopIds.size > 0 && parsed.routingPolicy?.aliasBindings) {
    for (const alias of Object.keys(parsed.routingPolicy.aliasBindings) as Array<keyof typeof parsed.routingPolicy.aliasBindings>) {
      parsed.routingPolicy.aliasBindings[alias] = (parsed.routingPolicy.aliasBindings[alias] || []).filter(
        (id) => !removedSelfLoopIds.has(id)
      );
    }
  }
  if (parsed.routingPolicy && !parsed.routingPolicy.litellmRouter) {
    parsed.routingPolicy.litellmRouter = {
      routingStrategy: 'latency-based-routing',
      numRetries: 3,
      cooldownTimeSeconds: Math.max(15, parsed.routingPolicy.defaultCooldownSeconds || 30),
      timeoutSeconds: 45,
      allowedFails: 2,
    };
  }
  if (!Array.isArray(parsed.apiKeys)) parsed.apiKeys = [];
  if (!Array.isArray(parsed.providerCredentials)) parsed.providerCredentials = [];
  if (!Array.isArray(parsed.circuitBreakers)) parsed.circuitBreakers = [];
  if (!Array.isArray(parsed.requestLogs)) parsed.requestLogs = [];
  if (!Array.isArray(parsed.validationRuns)) parsed.validationRuns = [];
  if (!Array.isArray(parsed.auditEvents)) parsed.auditEvents = [];
  if (!Array.isArray(parsed.alertEvents)) parsed.alertEvents = [];
  parsed.alertRules = mergeAlertRules(parsed.alertRules);
  if (parsed.alertLastEvaluatedAt === undefined) parsed.alertLastEvaluatedAt = null;
  if (!Array.isArray(parsed.releaseGates)) parsed.releaseGates = [];
  for (const gate of parsed.releaseGates) {
    if (typeof gate.title === 'string' && gate.title.includes('ai.alolabs.net')) {
      gate.title = gate.title.replaceAll('ai.alolabs.net', 'api.alolabs.net');
    }
    if (typeof gate.evidence === 'string' && gate.evidence.includes('ai.alolabs.net')) {
      gate.evidence = gate.evidence.replaceAll('ai.alolabs.net', 'api.alolabs.net');
    }
  }
  if (!Array.isArray(parsed.organizations)) parsed.organizations = [];
  if (!Array.isArray(parsed.workspaces)) parsed.workspaces = [];
  if (!Array.isArray(parsed.projects)) parsed.projects = [];
  if (!Array.isArray(parsed.quotaLedger)) parsed.quotaLedger = [];
  if (!Array.isArray(parsed.platformJobs)) parsed.platformJobs = [];
  parsed.platformJobs.forEach((j) => { if (j.scheduledAt === undefined) j.scheduledAt = null; });
  if (!Array.isArray(parsed.approvals)) parsed.approvals = [];
  if (!Array.isArray(parsed.codeWorkspaces)) parsed.codeWorkspaces = [];
  if (!Array.isArray(parsed.agentRuns)) parsed.agentRuns = [];
  if (!Array.isArray(parsed.agents)) parsed.agents = [];
  if (!Array.isArray(parsed.integrations) || parsed.integrations.length === 0) parsed.integrations = seedIntegrations();
  if (!Array.isArray(parsed.tools) || parsed.tools.length === 0) parsed.tools = seedTools();
  if (parsed.routingPolicy?.aliasBindings && !Array.isArray(parsed.routingPolicy.aliasBindings['alo-free-coding'])) {
    parsed.routingPolicy.aliasBindings['alo-free-coding'] = ['gemini:gemini-helium', 'gemini:gemini-3.5-flash-lite'];
  }
  if (parsed.routingPolicy?.aliasBindings) {
    for (const mediaAlias of ['alo-image', 'alo-video', 'alo-audio', 'alo-vision'] as const) {
      if (!Array.isArray(parsed.routingPolicy.aliasBindings[mediaAlias])) {
        parsed.routingPolicy.aliasBindings[mediaAlias] = [];
      }
    }
  }
  return parsed;
}

function tryParseStateFile(filePath: string): GatewayDatabaseState | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as GatewayDatabaseState;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.providers)) return null;
    return normalizeLoadedState(parsed);
  } catch {
    return null;
  }
}

function quarantineCorruptStateFile(filePath: string): string | null {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const quarantined = `${filePath}.corrupt-${stamp}`;
    fs.copyFileSync(filePath, quarantined);
    fs.rmSync(filePath);
    return quarantined;
  } catch {
    return null;
  }
}

export function reloadState(): GatewayDatabaseState {
  cachedState = null;
  return loadState();
}

export function loadState(): GatewayDatabaseState {
  if (cachedState) {
    syncEnvProviderFlags(cachedState);
    return cachedState;
  }

  ensureDataDir();
  const file = stateFilePath();
  if (fs.existsSync(file)) {
    const parsed = tryParseStateFile(file);
    if (parsed) {
      cachedState = parsed;
      syncEnvProviderFlags(cachedState);
      return cachedState;
    }
    // Corrupt primary file: never silently overwrite it. Preserve the bytes
    // for manual recovery, then try the last-good backup written by saveState.
    console.error('[ALO Store] State file is corrupt or unreadable; quarantining it before recovery.');
    const quarantined = quarantineCorruptStateFile(file);
    if (quarantined) {
      console.error(`[ALO Store] Corrupt state preserved at: ${quarantined}`);
    }
    const backup = tryParseStateFile(getBackupStateFilePath());
    if (backup) {
      console.error('[ALO Store] Recovered gateway state from gateway-state.json.bak (last good snapshot).');
      cachedState = backup;
      syncEnvProviderFlags(cachedState);
      saveState(cachedState);
      return cachedState;
    }
    console.error('[ALO Store] No valid backup found; initializing a fresh seeded state. Corrupt file was quarantined, not overwritten.');
  }

  cachedState = buildSeedState();
  saveState(cachedState);
  return cachedState;
}

function syncEnvProviderFlags(state: GatewayDatabaseState): void {
  const hostEnvKeys: Record<string, string> = {
    'generativelanguage.googleapis.com': 'GEMINI_API_KEY',
    'openrouter.ai': 'OPENROUTER_API_KEY',
    'api.anthropic.com': 'ANTHROPIC_API_KEY',
    'api.openai.com': 'OPENAI_API_KEY',
    'api.groq.com': 'GROQ_API_KEY',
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
  };

  for (const p of state.providers) {
    p.hasStoredCredential = state.providerCredentials.some((c) => c.providerId === p.id);
    let envName: string | null = null;
    try {
      envName = hostEnvKeys[new URL(p.baseUrl).hostname.toLowerCase()] || null;
    } catch {
      envName = null;
    }
    const hasEnv = envName ? Boolean(process.env[envName]?.trim()) : false;
    p.hasEnvKey = hasEnv;
    if (p.requiresApiKey && !hasEnv && !p.hasStoredCredential) {
      p.healthStatus = 'unconfigured';
    } else if (p.healthStatus === 'unconfigured' && (hasEnv || p.hasStoredCredential || !p.requiresApiKey)) {
      p.healthStatus = 'unknown';
    }
  }
}

export function saveState(state: GatewayDatabaseState): void {
  try {
    writeStateAtomically(state);
  } catch (err) {
    // Surface persistence failures to the alerting engine; the error still propagates.
    recordSignal('storage_failure', 'state-file');
    throw err;
  }
}

function writeStateAtomically(state: GatewayDatabaseState): void {
  ensureDataDir();
  cachedState = state;
  const file = stateFilePath();
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  const serialized = JSON.stringify(state, null, 2);
  // Write to a temp file, fsync, then atomically rename over the live file.
  const fd = fs.openSync(tempFile, 'w', 0o600);
  try {
    fs.writeFileSync(fd, serialized, { encoding: 'utf8' });
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  // Keep the previous good file as .bak before replacing it, so a corrupt
  // primary can be recovered on next boot (see loadState).
  try {
    if (fs.existsSync(file)) fs.copyFileSync(file, getBackupStateFilePath());
  } catch {
    // Backup copy is best-effort; the atomic rename below is the real write.
  }
  fs.renameSync(tempFile, file);
}

export function appendAudit(
  state: GatewayDatabaseState,
  actor: string,
  action: string,
  target: string,
  detail: string
): void {
  const event: AuditEvent = {
    id: `aud_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: nowIso(),
    actor,
    action,
    target,
    detail,
  };
  state.auditEvents.unshift(event);
  if (state.auditEvents.length > 500) state.auditEvents.length = 500;
}

export function appendRequestLog(state: GatewayDatabaseState, log: RequestLogRecord): void {
  state.requestLogs.unshift(log);
  if (state.requestLogs.length > 1000) state.requestLogs.length = 1000;
  // Append-only quota ledger: every token-bearing inference is recorded as a
  // signed consumption entry so balances can be audited and adjusted.
  if (!Array.isArray(state.quotaLedger)) state.quotaLedger = [];
  const tokens = (log.inputTokens || 0) + (log.outputTokens || 0);
  if (tokens > 0 && log.keyId) {
    state.quotaLedger.unshift({
      id: `ql_${crypto.randomUUID().slice(0, 10)}`,
      apiKeyId: log.keyId,
      kind: 'consume',
      deltaTokens: -tokens,
      reason: `Inference consumption for ${log.requestedModel || 'unknown model'}`,
      refType: 'request_log',
      refId: log.id,
      actor: 'gateway',
      createdAt: log.timestamp || new Date().toISOString(),
    });
    if (state.quotaLedger.length > 5000) state.quotaLedger.length = 5000;
  }
}

export function appendValidationRun(state: GatewayDatabaseState, run: ModelValidationRun): void {
  state.validationRuns.unshift(run);
  if (state.validationRuns.length > 300) state.validationRuns.length = 300;
}

/** Non-mutating lookup for read-only (public/GET) paths. */
export function peekCircuitBreaker(
  state: GatewayDatabaseState,
  providerId: string
): CircuitBreakerRecord | null {
  return state.circuitBreakers.find((c) => c.providerId === providerId) || null;
}

export function getCircuitBreakerState(
  state: GatewayDatabaseState,
  providerId: string
): CircuitBreakerRecord['state'] {
  return peekCircuitBreaker(state, providerId)?.state || 'CLOSED';
}

export function getOrCreateCircuitBreaker(
  state: GatewayDatabaseState,
  providerId: string
): CircuitBreakerRecord {
  let cb = state.circuitBreakers.find((c) => c.providerId === providerId);
  if (!cb) {
    cb = {
      providerId,
      state: 'CLOSED',
      failureCount: 0,
      failureThreshold: 3,
      lastFailureAt: null,
      openedAt: null,
      nextAttemptAt: null,
      lastError: null,
    };
    state.circuitBreakers.push(cb);
  }
  return cb;
}

export function updateReleaseGate(
  state: GatewayDatabaseState,
  gateId: string,
  status: ReleaseGateRecord['status'],
  evidence: string
): void {
  const gate = state.releaseGates.find((g) => g.id === gateId);
  if (gate) {
    gate.status = status;
    gate.evidence = evidence;
    gate.updatedAt = nowIso();
  }
}

export function resetStateCacheForTests(): void {
  cachedState = null;
}
