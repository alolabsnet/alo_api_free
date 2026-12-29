import crypto from 'node:crypto';
import type { GatewayDatabaseState, ProviderRecord } from './types.ts';
import { PROVIDER_PRESETS, presetAccessClass } from './providerPresets.ts';
import { checkProviderHealth, resolveProviderApiKey } from './providers.ts';
import { hasConfiguredEncryptionKey, sanitizeLogMessage, validateProviderBaseUrlResolved } from './security.ts';
import { fetchWithTimeout } from './httpClient.ts';
import {
  getQuotaLedgerSnapshot,
  pruneSeedAccountsNotIn,
  recordAccountOutcome,
  resetExpiredLedgerBuckets,
  saveQuotaLedger,
  selectBestAccountForTask,
  syncDiscoveredProvider,
  type LedgerResourceType,
  type ProviderAccount,
  type RotationMode,
} from './quotaLedger.ts';
import { isBrandShieldEnabled, runQuotaAccountantTick } from './sectorLoops.ts';

export interface ResourceSectorSummary {
  code: string; // 'A' .. 'Z'
  name: string;
  resourceCount: number;
  approvedCount: number;
  needsReviewCount: number;
  defaultQuotaPolicy: 'UNKNOWN';
}

export interface DepartmentSummary {
  id: string;
  name: string;
  headcount: number;
  employeeRange: string;
  modelPreference: string;
  scope: string;
  activeTasks: number;
  queuedTasks: number;
  completedTasks: number;
}

export interface OfficeTaskRecord {
  id: string;
  departmentId: string;
  assignedEmployeeId: string;
  title: string;
  priority: 'low' | 'normal' | 'high' | 'critical';
  requiresApproval: boolean;
  status: 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'rejected';
  createdAt: string;
}

export interface LiveHarvestActivity {
  id: string;
  timestamp: string;
  agent: string;
  kind: 'harvest' | 'health_check' | 'rotation' | 'quota_reset' | 'security' | 'task';
  status: 'ok' | 'warning' | 'error';
  message: string;
}

export interface EndpointHealthEntry {
  providerId: string;
  providerName: string;
  endpointHost: string;
  accessClass: string;
  requiresApiKey: boolean;
  hasKey: boolean;
  isLocal: boolean;
  probeState: 'IDLE' | 'PROBING' | 'DONE' | 'SKIPPED';
  status: 'ACTIVE' | 'AUTH_ERROR' | 'RATE_LIMITED' | 'EXHAUSTED' | 'OFFLINE' | 'NEEDS_KEY' | 'UNKNOWN';
  role: 'PRIMARY' | 'FAILOVER_STANDBY' | 'NEEDS_KEY' | 'BLOCKED_AUTH' | 'COOLDOWN' | 'OFFLINE';
  httpStatus: number | null;
  latencyMs: number | null;
  cooldownUntil: string | null;
  checkedAt: string | null;
  message: string;
}

export interface FailoverTransitionRecord {
  id: string;
  timestamp: string;
  fromProviderId: string | null;
  fromProviderName: string | null;
  toProviderId: string | null;
  toProviderName: string | null;
  strategy: RotationMode;
  triggerStatus: number | null;
  reason: string;
}

export interface SecurityPostureCheck {
  id: string;
  domain: string;
  title: string;
  status: 'PASS' | 'WARN' | 'ACTION_REQUIRED';
  evidence: string;
}

export interface IndependencePhase {
  phase: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  title: string;
  status: 'IMPLEMENTED' | 'READY_WHEN_LOCAL_ONLINE' | 'PLANNED';
  note: string;
}

const SECTOR_AZ_DEFS: Array<{ code: string; name: string; matcher: RegExp }> = [
  { code: 'A', name: 'AI Models and Inference', matcher: /llm|gemini|qwen|glm|deepseek|gemma|llama|minimax|inference/i },
  { code: 'B', name: 'Coding Agents and Developer APIs', matcher: /cod|opencode|claude|cline|ide|devtools|cursor|github/i },
  { code: 'C', name: 'Free LLM APIs', matcher: /free.*llm|freellm|openrouter|pollinations|llm7|aihorde|freemodel|groq|cerebras/i },
  { code: 'D', name: 'Local AI and Self-hosted Inference', matcher: /ollama|vllm|lmstudio|lm studio|llama\.cpp|localai|kobold|tabby|jan/i },
  { code: 'E', name: 'AI Agent Frameworks', matcher: /agent|langgraph|ruflo|loomkin|mynah|pentagi|multi-agent|dify/i },
  { code: 'F', name: 'MCP Servers and Tools', matcher: /mcp|fastmcp|tool|server/i },
  { code: 'G', name: 'Agent Skills and Knowledge', matcher: /skill|superpowers|knowledge|rag|mineru|affine|ontology/i },
  { code: 'H', name: 'SMS and Messaging', matcher: /sms|whatsapp|botsapp|telegram|octo-channel/i },
  { code: 'I', name: 'Email and Email Automation', matcher: /email|mail|smtp|plunk|postmill|fairemail|resend|brevo/i },
  { code: 'J', name: 'Voice, Speech and Audio', matcher: /voice|speech|tts|stt|whisper|elevenlabs|fluidvoice|pocket-tts|clearervoice|enhance-speech/i },
  { code: 'K', name: 'Video Generation and Editing', matcher: /video|hunyuan|framepack|wan2|ltx-video|autoclip|openshorts|v2/i },
  { code: 'L', name: 'Image Generation', matcher: /image|comfyui|photocraft|sd-forge|flux|sprite/i },
  { code: 'M', name: 'Music Generation', matcher: /music|yue|ace-step|suno|heartmula|notagen/i },
  { code: 'N', name: 'Cloud and Compute', matcher: /cloud|worker|oracle|scaleway|modal|gpu|dynamo/i },
  { code: 'O', name: 'Storage and Databases', matcher: /database|sql|postgres|duckdb|qdrant|nocodb|chartdb|mongoku|supabase|pocketbase|xet-core/i },
  { code: 'P', name: 'Hosting and Deployment', matcher: /dokploy|coolify|portainer|caddy|docker|podman|https-portal|deploy/i },
  { code: 'Q', name: 'Search and Research', matcher: /search|serper|tavily|research|researstudio|horizon/i },
  { code: 'R', name: 'Web Scraping and Data Extraction', matcher: /firecrawl|scrap|extract|omnivore/i },
  { code: 'S', name: 'Marketing and Social Automation', matcher: /market|seo|youtube|optifeed|adgent|social/i },
  { code: 'T', name: 'Communication and Video Calling', matcher: /voip|rtc|videosdk|call/i },
  { code: 'U', name: 'Security and Vulnerability Management', matcher: /security|upwind|auth|oidc|keycloak|grype|crowdsec|fail2ban|rengine|mkcert|ssl|audit/i },
  { code: 'V', name: 'DevOps and Infrastructure', matcher: /devops|infra|forgejo|nodejs|bun|uv|temporal|playwright|simbox|openipc/i },
  { code: 'W', name: 'Monitoring and Observability', matcher: /grafana|uptime|observ|mlflow|future-agi|telemetry/i },
  { code: 'X', name: 'Mobile AI', matcher: /mobile|pocketpal|react-native|automotive|android/i },
  { code: 'Y', name: 'Robotics and Multimodal AI', matcher: /lerobot|robot|3d|blender|poser|camera|emotion|multimodal|avatar/i },
  { code: 'Z', name: 'Other Developer Resources', matcher: /.*/ },
];

const DEPARTMENT_SPECS: Array<{ id: string; name: string; modelPreference: string; scope: string }> = [
  { id: 'dept_exec', name: 'Executive AI Office', modelPreference: 'alo-auto', scope: 'Cross-sector prioritization & approvals' },
  { id: 'dept_research', name: 'AI Research Department', modelPreference: 'alo-reasoning', scope: 'Model benchmarking & OSS research' },
  { id: 'dept_discovery', name: 'Provider Discovery Department', modelPreference: 'alo-free', scope: 'Free-tier & GitHub repo discovery' },
  { id: 'dept_verification', name: 'Resource Verification Department', modelPreference: 'alo-free', scope: 'License, health & API compatibility checks' },
  { id: 'dept_coding', name: 'Coding and Engineering Department', modelPreference: 'alo-free-coding', scope: 'Software engineering & code review' },
  { id: 'dept_infra', name: 'AI Infrastructure Department', modelPreference: 'alo-local', scope: 'Local inference & container deployment' },
  { id: 'dept_gateway', name: 'API Gateway Department', modelPreference: 'alo-auto', scope: 'Unified api.alolabs.net routing & shielding' },
  { id: 'dept_sms', name: 'SMS and Communication Department', modelPreference: 'alo-sms', scope: 'Consent-safe SMS gateway orchestration' },
  { id: 'dept_email', name: 'Email Operations Department', modelPreference: 'alo-email', scope: 'Transactional email, bounces & suppression' },
  { id: 'dept_marketing', name: 'Marketing Department', modelPreference: 'alo-free', scope: 'Content, SEO & campaign research' },
  { id: 'dept_media', name: 'Voice and Media Department', modelPreference: 'alo-audio', scope: 'TTS, STT, image, video & music pipelines' },
  { id: 'dept_soc', name: 'Security Operations Center', modelPreference: 'alo-reasoning', scope: 'Vault posture & audit reviews' },
  { id: 'dept_data', name: 'Data and Knowledge Department', modelPreference: 'alo-free', scope: 'RAG indexing, skills & shared knowledge' },
  { id: 'dept_qa', name: 'Testing and Quality Assurance', modelPreference: 'alo-free-coding', scope: 'Contract, security & regression testing' },
  { id: 'dept_finance', name: 'Finance and Quota Optimization', modelPreference: 'alo-free', scope: 'Daily/weekly/monthly quota accounting' },
  { id: 'dept_monitoring', name: 'Monitoring and Incident Response', modelPreference: 'alo-fast', scope: 'Health sweeps, cooldowns & failover' },
];

export const TOTAL_AI_EMPLOYEES = 2000;
const EMPLOYEES_PER_DEPT = TOTAL_AI_EMPLOYEES / DEPARTMENT_SPECS.length; // 125 × 16 = 2,000
const MAX_CONCURRENT_TASKS = 8;
const MAX_ACTIVITY_FEED = 80;
const MAX_FAILOVER_HISTORY = 40;

type HarvestPhase =
  | 'idle'
  | 'resetting_quotas'
  | 'syncing_endpoints'
  | 'probing_endpoints'
  | 'selecting_failover'
  | 'completed';

let activityFeed: LiveHarvestActivity[] = [];
let officeTasks: OfficeTaskRecord[] = [];
let endpointHealthMap = new Map<string, EndpointHealthEntry>();
let failoverHistory: FailoverTransitionRecord[] = [];
let harvestTickCount = 0;
let lastHarvestAt: string | null = null;
let harvestStartedAt: string | null = null;
let harvestRunning = false;
let harvestPhase: HarvestPhase = 'idle';
let currentProviderName: string | null = null;
let currentEmployeeId: string | null = null;
let currentProbedCount = 0;
let currentTotalTargets = 0;
let activePrimaryProviderId: string | null = null;
let activePrimaryProviderName: string | null = null;
let activeRotationStrategy: RotationMode = 'free_first';

function pushActivity(
  agent: string,
  kind: LiveHarvestActivity['kind'],
  status: LiveHarvestActivity['status'],
  message: string
): void {
  activityFeed.unshift({
    id: `act_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    agent,
    kind,
    status,
    message: sanitizeLogMessage(message),
  });
  if (activityFeed.length > MAX_ACTIVITY_FEED) activityFeed.length = MAX_ACTIVITY_FEED;
}

function safeHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return 'invalid-host';
  }
}

function providerHasKey(state: GatewayDatabaseState, provider: ProviderRecord): boolean {
  if (!provider.requiresApiKey) return true;
  if (Boolean(resolveProviderApiKey(state, provider))) return true;
  if (state.credentialPool.some((c) => c.providerId === provider.id && c.enabled)) return true;
  return false;
}

function mapAccountType(provider: ProviderRecord): ProviderAccount['accountType'] {
  if (provider.isLocal || provider.accessClass === 'LOCAL') return 'local';
  if (provider.accessClass === 'FREE_NO_AUTH') return 'free_no_auth';
  if (provider.accessClass === 'PAID_API') return 'paid';
  if (provider.accessClass === 'TRIAL_OR_LIMITED') return 'trial';
  return 'free_key';
}

function syncAllDiscoveredProviders(state: GatewayDatabaseState): ProviderRecord[] {
  const targets = state.providers.filter((p) => p.enabled && p.accessClass !== 'PAID_API');
  const seenIds = new Set<string>();

  for (const provider of targets) {
    seenIds.add(provider.id);
    const hasKey = providerHasKey(state, provider);
    const acctType = mapAccountType(provider);
    const envRef = provider.isLocal
      ? `local:${safeHost(provider.baseUrl)}`
      : provider.requiresApiKey
        ? hasKey
          ? `vault:${provider.id}`
          : `missing_key:${provider.id}`
        : 'vault:no_auth_public';

    syncDiscoveredProvider({
      providerId: provider.id,
      accountLabel: provider.name,
      credentialReference: envRef,
      accountType: acctType,
      requiresApiKey: provider.requiresApiKey,
      hasKey,
      priority: provider.priority ?? 10,
      capabilities: provider.isLocal ? ['chat', 'streaming', 'local'] : ['chat', 'streaming'],
    });

    const existing = endpointHealthMap.get(provider.id);
    const ledgerAcct = getQuotaLedgerSnapshot().accounts.find((a) => a.providerId === provider.id);
    const derivedStatus: EndpointHealthEntry['status'] =
      ledgerAcct?.status === 'AUTH_ERROR'
        ? 'AUTH_ERROR'
        : ledgerAcct?.status === 'RATE_LIMITED'
          ? 'RATE_LIMITED'
          : ledgerAcct?.status === 'EXHAUSTED'
            ? 'EXHAUSTED'
            : provider.requiresApiKey && !hasKey
              ? 'NEEDS_KEY'
              : provider.healthStatus === 'healthy'
                ? 'ACTIVE'
                : provider.healthStatus === 'offline'
                  ? 'OFFLINE'
                  : ledgerAcct?.status === 'ACTIVE' && provider.healthStatus === 'unknown'
                    ? 'UNKNOWN'
                    : (ledgerAcct?.status ?? 'UNKNOWN');

    endpointHealthMap.set(provider.id, {
      providerId: provider.id,
      providerName: provider.name,
      endpointHost: safeHost(provider.baseUrl),
      accessClass: provider.accessClass || (provider.isLocal ? 'LOCAL' : provider.requiresApiKey ? 'FREE_API_KEY' : 'FREE_NO_AUTH'),
      requiresApiKey: provider.requiresApiKey,
      hasKey,
      isLocal: provider.isLocal,
      probeState: existing?.probeState ?? 'IDLE',
      status: derivedStatus,
      role:
        derivedStatus === 'AUTH_ERROR'
          ? 'BLOCKED_AUTH'
          : derivedStatus === 'RATE_LIMITED'
            ? 'COOLDOWN'
            : derivedStatus === 'NEEDS_KEY'
              ? 'NEEDS_KEY'
              : derivedStatus === 'OFFLINE'
                ? 'OFFLINE'
                : provider.id === activePrimaryProviderId
                  ? 'PRIMARY'
                  : 'FAILOVER_STANDBY',
      httpStatus: existing?.httpStatus ?? null,
      latencyMs: existing?.latencyMs ?? ledgerAcct?.latencyMs ?? null,
      cooldownUntil: ledgerAcct?.cooldownUntil ?? null,
      checkedAt: existing?.checkedAt ?? provider.lastHealthCheckAt ?? null,
      message: existing?.message || provider.healthMessage || (provider.requiresApiKey && !hasKey ? 'Waiting for API key.' : 'Awaiting health probe.'),
    });
  }

  for (const id of [...endpointHealthMap.keys()]) {
    if (!seenIds.has(id)) endpointHealthMap.delete(id);
  }
  pruneSeedAccountsNotIn(seenIds);
  return targets;
}

function recordFailoverTransition(
  fromId: string | null,
  fromName: string | null,
  toId: string | null,
  toName: string | null,
  strategy: RotationMode,
  triggerStatus: number | null,
  reason: string
): void {
  failoverHistory.unshift({
    id: `fo_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    fromProviderId: fromId,
    fromProviderName: fromName,
    toProviderId: toId,
    toProviderName: toName,
    strategy,
    triggerStatus,
    reason: sanitizeLogMessage(reason),
  });
  if (failoverHistory.length > MAX_FAILOVER_HISTORY) failoverHistory.length = MAX_FAILOVER_HISTORY;
}

function refreshEndpointRoles(state: GatewayDatabaseState): void {
  for (const entry of endpointHealthMap.values()) {
    if (entry.status === 'AUTH_ERROR') {
      entry.role = 'BLOCKED_AUTH';
    } else if (entry.status === 'RATE_LIMITED') {
      entry.role = 'COOLDOWN';
    } else if (entry.status === 'NEEDS_KEY') {
      entry.role = 'NEEDS_KEY';
    } else if (entry.status === 'OFFLINE' || entry.status === 'EXHAUSTED') {
      entry.role = 'OFFLINE';
    } else if (entry.providerId === activePrimaryProviderId) {
      entry.role = 'PRIMARY';
    } else {
      const p = state.providers.find((x) => x.id === entry.providerId);
      entry.role = p?.enabled ? 'FAILOVER_STANDBY' : 'OFFLINE';
    }
  }
}

export function evaluateFailoverSelection(
  state: GatewayDatabaseState,
  strategy: RotationMode = activeRotationStrategy,
  resourceType: LedgerResourceType = 'requests'
): {
  strategy: RotationMode;
  selected: { accountId: string; providerId: string; label: string; accountType: string; latencyMs: number | null } | null;
  rejected: Array<{ accountId: string; providerId: string; label: string; reason: string }>;
} {
  syncAllDiscoveredProviders(state);
  activeRotationStrategy = strategy;
  let pick = selectBestAccountForTask({ resourceType, mode: strategy });
  // Local accounts store tokens bucket rather than requests bucket
  if (!pick.account && resourceType === 'requests') {
    pick = selectBestAccountForTask({ resourceType: 'tokens', mode: strategy });
  }
  const snap = getQuotaLedgerSnapshot();
  const prevId = activePrimaryProviderId;
  const prevName = activePrimaryProviderName;

  if (pick.account) {
    activePrimaryProviderId = pick.account.providerId;
    activePrimaryProviderName = pick.account.accountLabel;
    if (prevId && prevId !== activePrimaryProviderId) {
      recordFailoverTransition(
        prevId,
        prevName,
        activePrimaryProviderId,
        activePrimaryProviderName,
        strategy,
        null,
        `Rotation strategy "${strategy}" switched active endpoint from ${prevName || prevId} to ${activePrimaryProviderName}.`
      );
      pushActivity(
        'Token Rotation Agent',
        'rotation',
        'ok',
        `Rotated primary endpoint (${strategy}): ${prevName || prevId} → ${activePrimaryProviderName}.`
      );
    }
  } else {
    activePrimaryProviderId = null;
    activePrimaryProviderName = null;
  }
  refreshEndpointRoles(state);

  return {
    strategy,
    selected: pick.account
      ? {
          accountId: pick.account.id,
          providerId: pick.account.providerId,
          label: pick.account.accountLabel,
          accountType: pick.account.accountType,
          latencyMs: pick.account.latencyMs,
        }
      : null,
    rejected: pick.rejected.map((r) => {
      const acct = snap.accounts.find((a) => a.id === r.accountId);
      return {
        accountId: r.accountId,
        providerId: acct?.providerId || r.accountId,
        label: acct?.accountLabel || r.accountId,
        reason: r.reason,
      };
    }),
  };
}

export function enqueueDepartmentTask(input: {
  departmentId: string;
  title: string;
  priority: OfficeTaskRecord['priority'];
  requiresApproval: boolean;
}): OfficeTaskRecord {
  const deptIdx = DEPARTMENT_SPECS.findIndex((d) => d.id === input.departmentId);
  if (deptIdx === -1) throw new Error(`Unknown department: ${input.departmentId}`);
  const startEmp = deptIdx * EMPLOYEES_PER_DEPT + 1;
  const empNum = startEmp + (officeTasks.length % EMPLOYEES_PER_DEPT);
  const runningCount = officeTasks.filter((t) => t.status === 'running').length;

  const task: OfficeTaskRecord = {
    id: `task_${crypto.randomUUID().slice(0, 8)}`,
    departmentId: input.departmentId,
    assignedEmployeeId: `emp_${String(empNum).padStart(4, '0')}`,
    title: sanitizeLogMessage(input.title.trim()),
    priority: input.priority,
    requiresApproval: input.requiresApproval,
    status: input.requiresApproval
      ? 'awaiting_approval'
      : runningCount < MAX_CONCURRENT_TASKS
        ? 'running'
        : 'queued',
    createdAt: new Date().toISOString(),
  };
  officeTasks.unshift(task);
  if (officeTasks.length > 100) officeTasks.length = 100;
  pushActivity(
    task.assignedEmployeeId,
    'task',
    task.requiresApproval ? 'warning' : 'ok',
    `${DEPARTMENT_SPECS[deptIdx].name}: ${task.title} (${task.status}).`
  );
  return task;
}

/**
 * Automated Free API Token Rotation & Agentic Health-Checking Loop.
 * Strictly honest: syncs all discovered provider endpoints, probes reachable
 * endpoints with real HTTP calls, distinguishes 401/403 vs 429 Retry-After vs
 * outage, updates live progress per endpoint, resets expired quota windows,
 * and computes real automatic failover across healthy endpoints.
 */
export async function runAutomatedHarvestAndHealthLoop(
  state: GatewayDatabaseState,
  options?: {
    healthChecker?: typeof checkProviderHealth;
    skipNetwork?: boolean;
    strategy?: RotationMode;
  }
): Promise<{
  tick: number;
  probed: number;
  healthy: number;
  authErrors: number;
  rateLimited: number;
  offline: number;
  needsKey: number;
  resetsApplied: number;
  activePrimaryId: string | null;
  activePrimaryName: string | null;
  failoversTriggered: number;
}> {
  if (harvestRunning) {
    throw new Error('Token rotation & health-check loop is already running.');
  }
  harvestRunning = true;
  harvestTickCount += 1;
  harvestStartedAt = new Date().toISOString();
  harvestPhase = 'resetting_quotas';
  currentProviderName = null;
  currentEmployeeId = 'emp_1751'; // Finance & Quota Optimization
  currentProbedCount = 0;
  currentTotalTargets = 0;

  const healthChecker = options?.healthChecker ?? checkProviderHealth;
  const strategy = options?.strategy ?? activeRotationStrategy;
  const prevPrimaryId = activePrimaryProviderId;
  const prevPrimaryName = activePrimaryProviderName;

  let probed = 0;
  let healthy = 0;
  let authErrors = 0;
  let rateLimited = 0;
  let offline = 0;
  let needsKey = 0;
  let failoversTriggered = 0;

  try {
    const ledgerReset = resetExpiredLedgerBuckets();
    const sectorReset = runQuotaAccountantTick(state);
    const resetsApplied = ledgerReset.resetCount + sectorReset.resetCount;

    if (resetsApplied > 0) {
      pushActivity(
        'Quota Accountant Agent',
        'quota_reset',
        'ok',
        `Reset ${resetsApplied} expired quota window(s) and returned them to rotation.`
      );
    }

    harvestPhase = 'syncing_endpoints';
    currentEmployeeId = 'emp_0251'; // Provider Discovery Dept
    const targets = syncAllDiscoveredProviders(state);
    const probeableTargets = targets.filter((p) => !p.requiresApiKey || providerHasKey(state, p));
    currentTotalTargets = probeableTargets.length;

    pushActivity(
      'Provider Discovery Agent',
      'harvest',
      'ok',
      `Synced ${targets.length} discovered endpoint(s); ${probeableTargets.length} ready for live probing, ${targets.length - probeableTargets.length} awaiting API key.`
    );

    harvestPhase = 'probing_endpoints';
    let lastPrimaryTriggerStatus: number | null = null;
    let lastPrimaryFailureReason = '';

    for (const provider of targets) {
      const hasKey = providerHasKey(state, provider);
      const entry = endpointHealthMap.get(provider.id)!;

      if (provider.requiresApiKey && !hasKey) {
        needsKey += 1;
        entry.probeState = 'SKIPPED';
        entry.status = 'NEEDS_KEY';
        entry.role = 'NEEDS_KEY';
        entry.hasKey = false;
        entry.message = 'Skipped honestly: no API key configured in vault or env.';
        continue;
      }

      if (options?.skipNetwork) continue;

      probed += 1;
      currentProbedCount = probed;
      currentProviderName = provider.name;
      currentEmployeeId = `emp_${String(1876 + (probed % EMPLOYEES_PER_DEPT)).padStart(4, '0')}`; // Monitoring Dept
      entry.probeState = 'PROBING';

      try {
        const res = await healthChecker(state, provider);
        const checkedAt = new Date().toISOString();
        provider.healthStatus = res.status;
        provider.healthMessage = sanitizeLogMessage(res.message);
        provider.lastHealthCheckAt = checkedAt;

        const ledgerSnap = getQuotaLedgerSnapshot();
        const acct = ledgerSnap.accounts.find((a) => a.providerId === provider.id);
        let newStatus: EndpointHealthEntry['status'] = res.status === 'healthy' ? 'ACTIVE' : 'OFFLINE';
        if (acct) {
          newStatus = recordAccountOutcome(acct.id, res.httpStatus, {
            latencyMs: res.latencyMs,
            retryAfterSeconds: res.retryAfterSeconds,
            errorMessage: res.message,
          });
        }

        const updatedAcct = getQuotaLedgerSnapshot().accounts.find((a) => a.providerId === provider.id);
        entry.probeState = 'DONE';
        entry.httpStatus = res.httpStatus;
        entry.latencyMs = res.latencyMs;
        entry.checkedAt = checkedAt;
        entry.cooldownUntil = updatedAcct?.cooldownUntil ?? null;
        entry.message = sanitizeLogMessage(res.message);
        entry.status =
          res.httpStatus === 401 || res.httpStatus === 403
            ? 'AUTH_ERROR'
            : res.httpStatus === 429
              ? 'RATE_LIMITED'
              : res.status === 'healthy'
                ? 'ACTIVE'
                : newStatus;

        if (provider.id === prevPrimaryId && (res.httpStatus === 401 || res.httpStatus === 403 || res.httpStatus === 429 || res.status !== 'healthy')) {
          lastPrimaryTriggerStatus = res.httpStatus;
          lastPrimaryFailureReason = entry.message || `HTTP ${res.httpStatus}`;
        }

        if (res.httpStatus === 401 || res.httpStatus === 403) {
          authErrors += 1;
          pushActivity(
            'Health-Check Agent',
            'health_check',
            'error',
            `${provider.name}: HTTP ${res.httpStatus} credential error (${res.latencyMs}ms) — isolated from rotation.`
          );
        } else if (res.httpStatus === 429) {
          rateLimited += 1;
          pushActivity(
            'Token Rotation Agent',
            'rotation',
            'warning',
            `${provider.name}: HTTP 429 rate limited (${res.latencyMs}ms) — cooling down & failing over.`
          );
        } else if (res.status === 'healthy') {
          healthy += 1;
          pushActivity(
            'Health-Check Agent',
            'health_check',
            'ok',
            `${provider.name}: HTTP ${res.httpStatus} healthy (${res.latencyMs}ms).`
          );
        } else {
          offline += 1;
          pushActivity(
            'Health-Check Agent',
            'health_check',
            'warning',
            `${provider.name}: offline/unreachable (${res.httpStatus || 'ERR'}, ${res.latencyMs}ms) — ${sanitizeLogMessage(res.message)}`
          );
        }
      } catch (err) {
        offline += 1;
        const msg = sanitizeLogMessage((err as Error)?.message || 'Health probe failed.');
        provider.healthStatus = 'offline';
        provider.healthMessage = msg;
        const acct = getQuotaLedgerSnapshot().accounts.find((a) => a.providerId === provider.id);
        if (acct) recordAccountOutcome(acct.id, 503, { errorMessage: msg });
        entry.probeState = 'DONE';
        entry.status = 'OFFLINE';
        entry.httpStatus = 503;
        entry.checkedAt = new Date().toISOString();
        entry.message = msg;
        if (provider.id === prevPrimaryId) {
          lastPrimaryTriggerStatus = 503;
          lastPrimaryFailureReason = msg;
        }
      }
    }

    // Automatic failover selection across all healthy accounts
    harvestPhase = 'selecting_failover';
    currentEmployeeId = 'emp_0751'; // API Gateway Dept
    currentProviderName = null;

    let pick = selectBestAccountForTask({ resourceType: 'requests', mode: strategy });
    if (!pick.account) {
      pick = selectBestAccountForTask({ resourceType: 'tokens', mode: strategy });
    }
    const nextPrimaryId = pick.account?.providerId ?? null;
    const nextPrimaryName = pick.account?.accountLabel ?? null;

    if (prevPrimaryId && prevPrimaryId !== nextPrimaryId) {
      failoversTriggered += 1;
      recordFailoverTransition(
        prevPrimaryId,
        prevPrimaryName,
        nextPrimaryId,
        nextPrimaryName,
        strategy,
        lastPrimaryTriggerStatus,
        lastPrimaryFailureReason || `Automatic failover after cycle #${harvestTickCount} health sweep.`
      );
      pushActivity(
        'Token Rotation Agent',
        'rotation',
        nextPrimaryId ? 'ok' : 'error',
        nextPrimaryId
          ? `Failover triggered: ${prevPrimaryName || prevPrimaryId} → ${nextPrimaryName} (${strategy}).`
          : `No healthy failover endpoint left after ${prevPrimaryName || prevPrimaryId} failed.`
      );
    } else if (!prevPrimaryId && nextPrimaryId) {
      recordFailoverTransition(
        null,
        null,
        nextPrimaryId,
        nextPrimaryName,
        strategy,
        null,
        `Selected initial healthy primary endpoint via "${strategy}" rotation.`
      );
    }

    activePrimaryProviderId = nextPrimaryId;
    activePrimaryProviderName = nextPrimaryName;
    refreshEndpointRoles(state);

    saveQuotaLedger();
    lastHarvestAt = new Date().toISOString();
    harvestPhase = 'completed';

    pushActivity(
      'Free-API Harvest Loop',
      'harvest',
      authErrors > 0 || offline > 0 ? 'warning' : 'ok',
      `Cycle #${harvestTickCount} complete: probed ${probed} endpoint(s) (${healthy} healthy, ${rateLimited} rate-limited, ${authErrors} auth error, ${offline} offline, ${needsKey} need key). Active route: ${activePrimaryProviderName || 'None ready'}.`
    );

    return {
      tick: harvestTickCount,
      probed,
      healthy,
      authErrors,
      rateLimited,
      offline,
      needsKey,
      resetsApplied,
      activePrimaryId: activePrimaryProviderId,
      activePrimaryName: activePrimaryProviderName,
      failoversTriggered,
    };
  } finally {
    harvestRunning = false;
    currentProviderName = null;
    currentEmployeeId = null;
    if (harvestPhase !== 'completed') harvestPhase = 'idle';
  }
}

function promoteNextQueuedTask(): OfficeTaskRecord | null {
  const priorityRank: Record<OfficeTaskRecord['priority'], number> = {
    critical: 0,
    high: 1,
    normal: 2,
    low: 3,
  };
  const runningCount = officeTasks.filter((t) => t.status === 'running').length;
  if (runningCount >= MAX_CONCURRENT_TASKS) return null;
  const candidates = officeTasks
    .filter((t) => t.status === 'queued')
    .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.createdAt.localeCompare(b.createdAt));
  const next = candidates[0];
  if (!next) return null;
  next.status = 'running';
  pushActivity(next.assignedEmployeeId, 'task', 'ok', `Promoted queued task "${next.title}" into active execution.`);
  return next;
}

export function updateDepartmentTaskStatus(
  taskId: string,
  action: 'approve' | 'reject' | 'complete'
): { task: OfficeTaskRecord; promotedTask: OfficeTaskRecord | null } {
  const task = officeTasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  let promotedTask: OfficeTaskRecord | null = null;

  if (action === 'approve') {
    if (task.status !== 'awaiting_approval') {
      throw new Error(`Task ${taskId} is not awaiting approval.`);
    }
    const runningCount = officeTasks.filter((t) => t.status === 'running').length;
    task.status = runningCount < MAX_CONCURRENT_TASKS ? 'running' : 'queued';
    pushActivity(task.assignedEmployeeId, 'task', 'ok', `Approved task "${task.title}" (${task.status}).`);
  } else if (action === 'reject') {
    if (task.status === 'completed' || task.status === 'rejected') {
      throw new Error(`Task ${taskId} is already ${task.status}.`);
    }
    const wasRunning = task.status === 'running';
    task.status = 'rejected';
    pushActivity(task.assignedEmployeeId, 'task', 'warning', `Rejected task "${task.title}".`);
    if (wasRunning) promotedTask = promoteNextQueuedTask();
  } else {
    if (task.status !== 'running' && task.status !== 'queued') {
      throw new Error(`Task ${taskId} cannot be completed from status ${task.status}.`);
    }
    const wasRunning = task.status === 'running';
    task.status = 'completed';
    pushActivity(task.assignedEmployeeId, 'task', 'ok', `Completed task "${task.title}".`);
    if (wasRunning) promotedTask = promoteNextQueuedTask();
  }
  return { task, promotedTask };
}

export async function probeSingleEndpoint(
  state: GatewayDatabaseState,
  providerId: string,
  healthChecker: typeof checkProviderHealth = checkProviderHealth
): Promise<EndpointHealthEntry> {
  syncAllDiscoveredProviders(state);
  const provider = state.providers.find((p) => p.id === providerId);
  if (!provider) throw new Error(`Provider not found: ${providerId}`);
  const hasKey = providerHasKey(state, provider);
  const entry = endpointHealthMap.get(provider.id)!;

  if (provider.requiresApiKey && !hasKey) {
    entry.probeState = 'SKIPPED';
    entry.status = 'NEEDS_KEY';
    entry.role = 'NEEDS_KEY';
    entry.message = 'Skipped honestly: no API key configured in vault or env.';
    return entry;
  }

  entry.probeState = 'PROBING';
  const res = await healthChecker(state, provider);
  const checkedAt = new Date().toISOString();
  provider.healthStatus = res.status;
  provider.healthMessage = sanitizeLogMessage(res.message);
  provider.lastHealthCheckAt = checkedAt;

  const acct = getQuotaLedgerSnapshot().accounts.find((a) => a.providerId === provider.id);
  let newStatus: EndpointHealthEntry['status'] = res.status === 'healthy' ? 'ACTIVE' : 'OFFLINE';
  if (acct) {
    newStatus = recordAccountOutcome(acct.id, res.httpStatus, {
      latencyMs: res.latencyMs,
      retryAfterSeconds: res.retryAfterSeconds,
      errorMessage: res.message,
    });
  }
  const updatedAcct = getQuotaLedgerSnapshot().accounts.find((a) => a.providerId === provider.id);
  entry.probeState = 'DONE';
  entry.httpStatus = res.httpStatus;
  entry.latencyMs = res.latencyMs;
  entry.checkedAt = checkedAt;
  entry.cooldownUntil = updatedAcct?.cooldownUntil ?? null;
  entry.message = sanitizeLogMessage(res.message);
  entry.status =
    res.httpStatus === 401 || res.httpStatus === 403
      ? 'AUTH_ERROR'
      : res.httpStatus === 429
        ? 'RATE_LIMITED'
        : res.status === 'healthy'
          ? 'ACTIVE'
          : newStatus;

  pushActivity(
    'Health-Check Agent',
    'health_check',
    entry.status === 'ACTIVE' ? 'ok' : entry.status === 'AUTH_ERROR' ? 'error' : 'warning',
    `Single probe ${provider.name}: HTTP ${res.httpStatus} (${res.latencyMs}ms) — ${entry.message}`
  );

  // If the current primary went unhealthy, fail over immediately
  if (provider.id === activePrimaryProviderId && entry.status !== 'ACTIVE') {
    evaluateFailoverSelection(state, activeRotationStrategy, 'requests');
  } else {
    refreshEndpointRoles(state);
  }
  saveQuotaLedger();
  return entry;
}

export function buildResourceSectorsAZ(state: GatewayDatabaseState): ResourceSectorSummary[] {
  const counts = SECTOR_AZ_DEFS.map<ResourceSectorSummary>((def) => ({
    code: def.code,
    name: def.name,
    resourceCount: 0,
    approvedCount: 0,
    needsReviewCount: 0,
    defaultQuotaPolicy: 'UNKNOWN',
  }));

  for (const r of state.ecosystemResources) {
    const hay = `${r.name} ${r.url} ${r.notes} ${(r.tags || []).join(' ')}`;
    const idx = SECTOR_AZ_DEFS.findIndex((d) => d.matcher.test(hay));
    const bucket = counts[idx >= 0 ? idx : counts.length - 1];
    bucket.resourceCount += 1;
    if (r.status === 'approved') bucket.approvedCount += 1;
    if (r.status === 'needs_review') bucket.needsReviewCount += 1;
  }
  return counts;
}

export function buildDepartmentsSummary(): DepartmentSummary[] {
  return DEPARTMENT_SPECS.map((dept, i) => {
    const start = String(i * EMPLOYEES_PER_DEPT + 1).padStart(4, '0');
    const end = String((i + 1) * EMPLOYEES_PER_DEPT).padStart(4, '0');
    const deptTasks = officeTasks.filter((t) => t.departmentId === dept.id);
    return {
      id: dept.id,
      name: dept.name,
      headcount: EMPLOYEES_PER_DEPT,
      employeeRange: `emp_${start}–emp_${end}`,
      modelPreference: dept.modelPreference,
      scope: dept.scope,
      activeTasks: deptTasks.filter((t) => t.status === 'running').length,
      queuedTasks: deptTasks.filter((t) => t.status === 'queued' || t.status === 'awaiting_approval').length,
      completedTasks: deptTasks.filter((t) => t.status === 'completed').length,
    };
  });
}

export function buildSecurityPosture(state: GatewayDatabaseState): SecurityPostureCheck[] {
  const needsReviewCount = state.ecosystemResources.filter((r) => r.status === 'needs_review').length;
  const authErrorAccounts = getQuotaLedgerSnapshot().summary.authErrorAccounts;
  const shieldOn = isBrandShieldEnabled();
  const hasEncKey = hasConfiguredEncryptionKey();
  return [
    {
      id: 'sec_vault',
      domain: 'Secrets Vault',
      title: 'Credential Encryption Key Configured',
      status: hasEncKey ? 'PASS' : 'WARN',
      evidence: hasEncKey
        ? 'Stable AES-256-GCM encryption key loaded from environment.'
        : 'Using ephemeral in-memory key in dev; set PROVIDER_CREDENTIAL_ENCRYPTION_KEY for persistence.',
    },
    {
      id: 'sec_isolation',
      domain: 'API Security',
      title: 'Admin Credential Isolation (/admin/credentials)',
      status: 'PASS',
      evidence: 'No public /api/credentials endpoint exists; admin routes require auth and strip encrypted blobs.',
    },
    {
      id: 'sec_shield',
      domain: 'Brand Shield',
      title: 'Single-Brand Identity Masking (api.alolabs.net)',
      status: shieldOn ? 'PASS' : 'ACTION_REQUIRED',
      evidence: shieldOn ? 'Model metadata (ALO-key authenticated) and public sectors use single-brand masking.' : 'Brand shield disabled.',
    },
    {
      id: 'sec_supply_chain',
      domain: 'Supply Chain',
      title: 'Unverified Discovery Candidate Quarantine',
      status: needsReviewCount > 0 ? 'WARN' : 'PASS',
      evidence: `${needsReviewCount} repository candidate(s) quarantined under needs_review before installation.`,
    },
    {
      id: 'sec_auth_health',
      domain: 'IAM & Keys',
      title: 'Revoked / Invalid Credential Detection (401/403)',
      status: authErrorAccounts > 0 ? 'ACTION_REQUIRED' : 'PASS',
      evidence:
        authErrorAccounts > 0
          ? `${authErrorAccounts} account(s) flagged AUTH_ERROR and excluded from rotation.`
          : 'Zero accounts currently flagged AUTH_ERROR.',
    },
    {
      id: 'sec_audit',
      domain: 'Auditability',
      title: 'Persistent Audit Trail (not WORM-immutable)',
      status: 'WARN',
      evidence: `${state.auditEvents.length} audit event(s) persisted in the JSON state store; use an external append-only audit sink for immutable retention.`,
    },
  ];
}

export function buildEcosystemOsStatus(state: GatewayDatabaseState) {
  syncAllDiscoveredProviders(state);
  refreshEndpointRoles(state);

  const noAuthPresets = PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'FREE_NO_AUTH').length;
  const localOnline = state.providers.some((p) => p.isLocal && p.healthStatus === 'healthy');
  const endpoints = [...endpointHealthMap.values()].sort((a, b) => {
    const rank = (e: EndpointHealthEntry) => {
      if (e.role === 'PRIMARY') return 0;
      if (e.status === 'ACTIVE') return 1;
      if (e.status === 'RATE_LIMITED') return 2;
      if (e.status === 'AUTH_ERROR') return 3;
      if (e.status === 'OFFLINE') return 4;
      if (e.status === 'NEEDS_KEY') return 5;
      return 6;
    };
    return rank(a) - rank(b) || a.providerName.localeCompare(b.providerName);
  });

  const independenceRoadmap: IndependencePhase[] = [
    { phase: 'A', title: 'Provider-independent API contracts (api.alolabs.net/v1)', status: 'IMPLEMENTED', note: 'OpenAI/Anthropic-compatible routes & single-brand shield active.' },
    { phase: 'B', title: 'Local model fallback (Ollama/vLLM/llama.cpp)', status: localOnline ? 'IMPLEMENTED' : 'READY_WHEN_LOCAL_ONLINE', note: 'Local presets registered; start a local server to shift traffic offline.' },
    {
      phase: 'C',
      title: 'Shared knowledge & reusable skills catalog',
      status: (state.knowledgeDocuments?.length || state.skillCatalog?.length) ? 'IMPLEMENTED' : 'PLANNED',
      note: (state.knowledgeDocuments?.length || state.skillCatalog?.length)
        ? `${state.knowledgeDocuments?.length || 0} knowledge document(s) and ${state.skillCatalog?.length || 0} skill manifest(s) registered; ${state.ecosystemResources.length} categorized sources remain reviewable.`
        : `Catalog contains ${state.ecosystemResources.length} sources; register internal knowledge and skill manifests through the authenticated Intelligence API.`,
    },
    { phase: 'D', title: 'Dedicated self-hosted inference cluster', status: 'READY_WHEN_LOCAL_ONLINE', note: 'Connect GPU-backed vLLM/Ollama nodes into local_selfhosted sector.' },
    { phase: 'E', title: 'Evaluation & legally permitted fine-tuning', status: 'PLANNED', note: 'Requires separate GPU training pipeline & explicit data-rights approval.' },
    { phase: 'F', title: 'Reduced external provider dependency', status: 'PLANNED', note: 'Track progress via live local-vs-external traffic percentage.' },
  ];

  const percentComplete =
    currentTotalTargets > 0 ? Math.min(100, Math.round((currentProbedCount / currentTotalTargets) * 100)) : harvestPhase === 'completed' ? 100 : 0;

  return {
    featureEnabled: process.env.ALO_FEATURE_ECOSYSTEM_V2 !== 'false',
    canonicalApi: 'https://api.alolabs.net/v1',
    harvestLoop: {
      running: harvestRunning,
      phase: harvestPhase,
      currentProvider: currentProviderName,
      currentEmployee: currentEmployeeId,
      probedCount: currentProbedCount,
      totalTargets: currentTotalTargets,
      percentComplete,
      startedAt: harvestStartedAt,
      tickCount: harvestTickCount,
      lastHarvestAt,
      noAuthReadyPresets: noAuthPresets,
      totalPresets: PROVIDER_PRESETS.length,
      activeStrategy: activeRotationStrategy,
      activePrimaryId: activePrimaryProviderId,
      activePrimaryName: activePrimaryProviderName,
      failoverCount: failoverHistory.length,
      activityFeed: activityFeed.slice(0, 50),
      endpoints,
      failoverHistory: failoverHistory.slice(0, 20),
    },
    sectorsAZ: buildResourceSectorsAZ(state),
    workforce: {
      totalEmployees: TOTAL_AI_EMPLOYEES,
      departmentCount: DEPARTMENT_SPECS.length,
      maxConcurrency: MAX_CONCURRENT_TASKS,
      departments: buildDepartmentsSummary(),
      recentTasks: officeTasks.slice(0, 20),
    },
    quotaLedger: getQuotaLedgerSnapshot(),
    securityPosture: buildSecurityPosture(state),
    independenceRoadmap,
  };
}

export interface CatalogHealthCheckResult {
  id: string;
  name: string;
  url: string;
  healthy: boolean;
  httpStatus: number;
  latencyMs?: number;
  archived?: boolean;
  stars?: number | null;
  license?: string | null;
  lastPushedAt?: string | null;
  error?: string;
}

export async function verifyEcosystemCatalogHealth(
  state: GatewayDatabaseState,
  options?: { ids?: string[]; pattern?: RegExp }
): Promise<{
  checkedAt: string;
  totalChecked: number;
  healthyCount: number;
  unhealthyCount: number;
  results: CatalogHealthCheckResult[];
}> {
  const targetIds = options?.ids && options.ids.length > 0 ? new Set(options.ids) : null;
  const matcher = options?.pattern || /dokploy|modern-web-guidance|litellm/i;
  const targets = state.ecosystemResources
    .filter((r) => (targetIds ? targetIds.has(r.id) : matcher.test(r.url)))
    .slice(0, 25);

  const results = await Promise.all(
    targets.map(async (item): Promise<CatalogHealthCheckResult> => {
      const ghMatch = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(item.url.trim());
      const probeUrl = ghMatch ? `https://api.github.com/repos/${ghMatch[1]}/${ghMatch[2]}` : item.url.trim();
      const urlCheck = await validateProviderBaseUrlResolved(probeUrl, 'openai', { allowCustomHost: true });
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        return {
          id: item.id,
          name: item.name,
          url: item.url,
          healthy: false,
          httpStatus: 0,
          error: urlCheck.reason || 'Blocked URL.',
        };
      }
      const started = Date.now();
      try {
        const resp = await fetchWithTimeout(urlCheck.normalizedUrl, {
          method: 'GET',
          headers: ghMatch
            ? { 'User-Agent': 'alo-ai-catalog-verifier', Accept: 'application/vnd.github+json' }
            : { 'User-Agent': 'alo-ai-catalog-verifier' },
          timeoutMs: 8000,
        });
        const latencyMs = Date.now() - started;
        if (ghMatch && resp.ok) {
          const data = (await resp.json()) as {
            stargazers_count?: number;
            archived?: boolean;
            pushed_at?: string;
            license?: { spdx_id?: string };
          };
          const healthy = !data.archived;
          return {
            id: item.id,
            name: item.name,
            url: item.url,
            healthy,
            httpStatus: resp.status,
            latencyMs,
            archived: Boolean(data.archived),
            stars: typeof data.stargazers_count === 'number' ? data.stargazers_count : null,
            license: data.license?.spdx_id || null,
            lastPushedAt: data.pushed_at ? data.pushed_at.slice(0, 10) : null,
          };
        }
        return {
          id: item.id,
          name: item.name,
          url: item.url,
          healthy: resp.ok,
          httpStatus: resp.status,
          latencyMs,
        };
      } catch (err) {
        return {
          id: item.id,
          name: item.name,
          url: item.url,
          healthy: false,
          httpStatus: 0,
          latencyMs: Date.now() - started,
          error: sanitizeLogMessage((err as Error).message || 'Probe failed.'),
        };
      }
    })
  );

  const checkedAt = new Date().toISOString();
  const byId = new Map(state.ecosystemResources.map((r) => [r.id, r]));
  for (const r of results) {
    const entry = byId.get(r.id);
    if (!entry) continue;
    entry.healthStatus = r.archived ? 'archived' : r.healthy ? 'healthy' : 'unhealthy';
    entry.lastCheckedAt = checkedAt;
    entry.lastHttpStatus = r.httpStatus;
    if (typeof r.latencyMs === 'number') entry.lastLatencyMs = r.latencyMs;
    if (r.stars !== undefined) entry.stars = r.stars;
    if (r.license !== undefined) entry.license = r.license;
    if (r.lastPushedAt !== undefined) entry.lastPushedAt = r.lastPushedAt;
  }

  const healthyCount = results.filter((r) => r.healthy).length;
  const unhealthyCount = results.length - healthyCount;
  pushActivity(
    'Catalog-Verifier Agent',
    'health_check',
    unhealthyCount > 0 ? 'warning' : 'ok',
    `Catalog health loop synced ${results.length} resources (${healthyCount} healthy, ${unhealthyCount} unhealthy).`
  );

  return {
    checkedAt,
    totalChecked: results.length,
    healthyCount,
    unhealthyCount,
    results,
  };
}

export function resetResourceEcosystemForTests(): void {
  activityFeed = [];
  officeTasks = [];
  endpointHealthMap.clear();
  failoverHistory = [];
  harvestTickCount = 0;
  lastHarvestAt = null;
  harvestStartedAt = null;
  harvestRunning = false;
  harvestPhase = 'idle';
  currentProviderName = null;
  currentEmployeeId = null;
  currentProbedCount = 0;
  currentTotalTargets = 0;
  activePrimaryProviderId = null;
  activePrimaryProviderName = null;
  activeRotationStrategy = 'free_first';
}
