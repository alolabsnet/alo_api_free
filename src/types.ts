// Shared browser console, agent, and gateway contracts.
// The gateway section is kept alongside the API control-plane types so all
// existing imports resolve to one source of truth.

export type ProviderId =
  | "openai"
  | "anthropic"
  | "deepseek"
  | "nvidia"
  | "groq"
  | "mistral"
  | "cohere"
  | "xai"
  | "openrouter"
  | "together"
  | "ollama"
  | "lmstudio"
  | "huggingface"
  | string; // Add string to allow fallback for any other providers

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  logo: string;
  apiKeyPlaceholder: string;
  apiKeyRegex?: string;
  hasKey: boolean;
  color: string;
}

export type ModelCategory = "text" | "code" | "vision" | "audio" | "embedding" | "image_gen";

export interface ModelCapabilities {
  functionCalling: boolean;
  vision: boolean;
  streaming: boolean;
  jsonMode: boolean;
}

export interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
  currency: string;
}

export interface ModelHealth {
  lastSuccess?: string;
  lastFailure?: string;
  consecutiveFailures: number;
  avgLatencyMs: number;
  successRate: number; // Percentage
}

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  displayName: string;
  category: ModelCategory[];
  contextWindow: number; // in tokens
  maxOutputTokens: number;
  pricing: ModelPricing;
  isFree?: boolean;
  capabilities: ModelCapabilities;
  status: "active" | "inactive" | "deprecated" | "rate_limited";
  health: ModelHealth;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  modelId?: string; // Which model responded
  tokens?: {
    input: number;
    output: number;
    total: number;
  };
  cost?: number; // USD
  latencyMs?: number;
  reasoning?: string; // Thinking process (e.g. DeepSeek-R1 style)
  isStreaming?: boolean;
  error?: string;
  routingReason?: string;
  comparisonGroupId?: string;
  fallbackTriggered?: boolean;
  warning?: string;
  compactedHistory?: boolean;
  appliedParams?: {
    temperature: number;
    maxTokens: number;
    aiMode: string;
    effortLevel: string;
  };
  agentTask?: any; // To hold real-time AIAgentTask state
  toolCalls?: {
    toolId: string;
    toolName: string;
    input: any;
    output: any;
    success: boolean;
    latencyMs: number;
  }[];
}

export interface FileMetadata {
  id: string;
  name: string;
  size: number; // in bytes
  type: string;
  status: "queued" | "parsing" | "ready" | "error";
  content?: string;
  pageCount?: number;
  lineCount?: number;
  error?: string;
}

export interface CrewAgent {
  id: string;
  name: string;
  role: string;
  goal: string;
  backstory: string;
  tools: string[];
  status: "idle" | "thinking" | "executing" | "done" | "error";
  thoughts?: string;
}

export interface CrewTask {
  id: string;
  description: string;
  agentId: string;
  status: "pending" | "running" | "completed" | "failed";
  output?: string;
  logs: string[];
}

export interface ChatSession {
  id: string;
  name: string;
  messages: ChatMessage[];
  activeModelIds: string[];
  fileIds: string[];
  budgetLimit: number; // USD
  currentSpend: number; // USD
  systemInstruction?: string;
  systemPromptId?: string;
  createdAt: string;
}

// === FIM / Tab Completion Types ===
export interface FIMConfig {
  enabled: boolean;
  debounceMs: number;
  maxSuggestionLength: number;
  provider: string;
  model: string;
  temperature: number;
}

export interface FIMSuggestion {
  prefix: string;
  suffix: string;
  completion: string;
  language: string;
  confidence: number;
}

// === Inline Edit (Cmd+K) Types ===
export interface InlineEditRequest {
  selectedCode: string;
  instruction: string;
  language: string;
  filePath?: string;
  lineStart: number;
  lineEnd: number;
}

export interface InlineEditResult {
  original: string;
  suggested: string;
  explanation: string;
  accepted: boolean;
}

// === Codebase Semantic Indexing Types ===
export interface CodebaseChunk {
  id: string;
  filePath: string;
  content: string;
  startLine: number;
  endLine: number;
  language: string;
  embedding?: number[];
  score?: number;
}

export interface CodebaseIndex {
  projectId: string;
  lastIndexed: string;
  totalFiles: number;
  totalChunks: number;
}

export interface CodebaseSearchResult {
  chunks: CodebaseChunk[];
  query: string;
  totalResults: number;
}

// === Git Integration Types ===
export interface GitFile {
  path: string;
  status: "M" | "A" | "D" | "R" | "?" | "U";
  oldPath?: string;
}

export interface GitStatus {
  branch: string;
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: GitFile[];
  ahead: number;
  behind: number;
}

export interface GitCommit {
  hash: string;
  message: string;
  author: string;
  date: string;
  files: string[];
}

export interface GitDiff {
  filePath: string;
  additions: number;
  deletions: number;
  hunks: GitHunk[];
}

export interface GitHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: { type: "+" | "-" | " "; content: string }[];
}

// === Project Rules Types ===
export type RuleTrigger = "always" | "auto" | "agent_requested" | "manual";

export interface ProjectRule {
  id: string;
  name: string;
  description: string;
  content: string;
  trigger: RuleTrigger;
  globPattern?: string;
  isActive: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface RulesConfig {
  globalRules: ProjectRule[];
  projectRules: ProjectRule[];
  activeRuleIds: string[];
}

// === Automation System Types ===
export type AutomationTriggerType = "schedule" | "file_change" | "manual" | "on_save" | "on_commit";

export interface AutomationTrigger {
  type: AutomationTriggerType;
  cron?: string;
  watchPath?: string;
  branch?: string;
  filePattern?: string;
}

export interface AutomationAction {
  type: "ai_task" | "run_command" | "send_notification";
  prompt?: string;
  model?: string;
  provider?: string;
  command?: string;
  message?: string;
}

export interface Automation {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  trigger: AutomationTrigger;
  actions: AutomationAction[];
  lastRun?: string;
  lastResult?: string;
  lastStatus?: "success" | "failed" | "running";
  runCount: number;
  createdAt: string;
}

// === BugBot / Code Review Types ===
export type IssueCategory = "bug" | "security" | "performance" | "style" | "suggestion";
export type IssueSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface CodeIssue {
  id: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  category: IssueCategory;
  severity: IssueSeverity;
  title: string;
  description: string;
  suggestion?: string;
  fixedCode?: string;
  isFixed: boolean;
  isIgnored: boolean;
}

export interface ReviewResult {
  filePath: string;
  issues: CodeIssue[];
  score: number;
  summary: string;
  reviewedAt: string;
  model: string;
}

// === Prompt Library Types ===
export interface PromptTemplate {
  id: string;
  title: string;
  description: string;
  content: string;
  category: string;
  tags: string[];
  isBuiltIn: boolean;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

// === Session Export Types ===
export interface SessionExport {
  version: string;
  exportedAt: string;
  sessions: ChatSession[];
  rules?: ProjectRule[];
  automations?: Automation[];
  memory?: any;
}

// === Context Window Visualizer Types ===
export interface ContextWindowState {
  totalTokens: number;
  usedTokens: number;
  modelLimit: number;
  warningThreshold: number;
  breakdown: {
    systemPrompt: number;
    memory: number;
    rules: number;
    history: number;
    files: number;
    currentMessage: number;
  };
}

// === Local Folder Sync Types ===
export interface LocalFolderSync {
  isConnected: boolean;
  rootPath: string;
  lastSynced?: string;
  watchedFiles: string[];
}

export type CustomApiFormat = "openai-compatible" | "ollama-native" | "anthropic-compatible";

export interface CustomProvider {
  id: string;
  name: string;
  baseUrl: string;
  /**
   * TRANSIENT ONLY — never persisted. The key is pushed straight into the
   * server-side vault on save (POST /api/credentials) and stripped by
   * `serializeCustomProviders()` before any storage write. Chat requests
   * reference the provider by `id`; the server resolves the secret.
   */
  apiKey?: string;
  /** True when the server-side vault holds a key for this provider. */
  hasKey?: boolean;
  modelId: string;
  modelIds?: string[]; // One per line custom model IDs; leave empty for auto-discovery
  apiFormat?: CustomApiFormat;
  contextWindow?: number; // Recommended >= 32768 for coding agents on T4 GPUs
  enableToolCalling?: boolean;
  enableWebServerTools?: boolean; // Mirrors ENABLE_WEB_SERVER_TOOLS=true proxy behavior
  fallbackModels?: string[]; // Cloud fallback model IDs if GPU session times out
  isActive: boolean;
  fetchedModels?: string[];
}

export type RoutingMode = "manuel" | "parallel" | "best_match" | "open_cascade";

export interface OpenRoutingConfig {
  freeModelsQueue: string[]; // Ordered free models tried first
  paidModelsQueue: string[]; // Ordered paid fallback models tried after free tier exhausts
  autoCascadeOnLimit: boolean; // Automatically move to next model on 429/402/error
  allowPaidFallback: boolean; // Allow cascading into paid models when all free models fail/exhaust
  preferFreeFirst: boolean; // Prioritize $0 models in smart routing
  useOpenRouterNativeFallback: boolean; // Forward models[] array to OpenRouter for server-side failover
}

// === ALO Unified API Gateway + Multi-Account + Smart Combos + Quota Ledger ===

export type ServiceKind =
  "chat" | "image" | "video" | "vision" | "tts" | "stt" | "embeddings" | "web_search" | "web_fetch";

export type AloKeyScope = "chat" | "combos" | "image" | "video" | "audio" | "embeddings" | "tools" | "admin";

export type AloStableAlias =
  | "alo-auto"
  | "alo-free"
  | "alo-coding"
  | "alo-reasoning"
  | "alo-fast"
  | "alo-image"
  | "alo-video"
  | "alo-audio"
  | "alo-local";

export interface AloApiKey {
  id: string;
  name: string;
  appLabel: string;
  projectScope?: string;
  keyPreview: string; // e.g. alo-live-...a9f2
  scopes: AloKeyScope[];
  allowedModels?: string[]; // Optional model/alias allowlist
  rpmLimit: number;
  dailyTokenQuota: number;
  usedTokensToday: number;
  /** UTC day ("YYYY-MM-DD") the usedTokensToday counter belongs to; stale values reset. */
  usageDayKey?: string;
  budgetLimitUsd?: number;
  spentUsd?: number;
  requestsCount: number;
  isActive: boolean;
  revokedAt?: string;
  createdAt: string;
  lastUsedAt?: string;
}

export type AccountAuthType = "api_key" | "oauth_proxy" | "keyless" | "custom_gpu";

export type AccountRotationStrategy =
  | "round_robin"
  | "least_used"
  | "priority_failover"
  | "weighted"
  /** Ranks by observed trust (success ratio, consecutive errors, reauth state). */
  | "health_based"
  /** Prefers known free-tier providers (free tier / local GPU) before paid ones. */
  | "free_first"
  /** Prefers accounts with the most remaining daily quota before UNKNOWN quota. */
  | "quota_aware_priority";

export type AccountHealthStatus = "healthy" | "degraded" | "unhealthy" | "needs_reauth" | "unverified";

/**
 * Normalized failure classification for an upstream attempt. The rotation
 * engine keys every cooldown, retry and fallback decision off this value
 * instead of treating every non-2xx response as interchangeable.
 */
export type RotationReasonCode =
  | "success"
  | "quota_exhausted"
  | "rate_limited"
  | "auth_revoked"
  | "provider_offline"
  | "network_error"
  | "timeout"
  | "model_unavailable"
  | "invalid_request"
  | "blocked_upstream"
  | "cooldown_active"
  | "health_stale"
  | "unknown_error";

/** Action the health agent applies to a provider account / free endpoint. */
export type HealthAction = "keep" | "recover" | "cool_down" | "require_reauth" | "quarantine" | "recheck";

export interface RotationEventRecord {
  id: string;
  timestamp: string;
  provider: string;
  accountId?: string;
  accountLabel?: string;
  action: HealthAction;
  reasonCode: RotationReasonCode;
  healthStatus: AccountHealthStatus;
  previousHealthStatus?: AccountHealthStatus;
  cooldownUntil?: number;
  retryAfterMs?: number;
  confidence: number;
  rationale: string;
  detail?: string;
  source: "scheduled_sweep" | "request_outcome" | "manual" | "startup";
}

/** Persisted health of a keyless/local "free model endpoint" (no account row). */
export interface FreeEndpointHealth {
  providerId: string;
  name: string;
  category: string;
  status: AccountHealthStatus;
  reasonCode: RotationReasonCode;
  lastCheckedAt: string;
  latencyMs?: number;
  modelCount?: number;
  detail?: string;
}

export interface RotationSweepSummary {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  accountsConsidered: number;
  accountsChecked: number;
  accountsRecovered: number;
  accountsCooledDown: number;
  accountsRequiringReauth: number;
  accountsUnchanged: number;
  endpointsChecked: number;
  endpointsHealthy: number;
  endpointsUnreachable: number;
  probesFailed: number;
  errors: string[];
}

export interface ConfirmedProviderQuota {
  exposure: "provider_reported" | "rate_limit_headers" | "unexposed";
  remainingCreditsUsd?: number;
  limitUsd?: number;
  usedUsd?: number;
  isFreeTier?: boolean;
  rpmLimit?: number;
  rpmRemaining?: number;
  tpmLimit?: number;
  tpmRemaining?: number;
  resetAt?: string;
  rawNote?: string;
}

export interface ProviderAccount {
  id: string;
  provider: ProviderId;
  label: string;
  authType: AccountAuthType;
  keyPreview: string;
  baseUrl?: string;
  priority: number; // Lower number = higher priority
  weight: number; // Used in weighted strategy
  proxyPoolId?: string;
  rpmLimit: number;
  dailyTokenQuota: number;
  usedTokensToday: number;
  /** UTC day ("YYYY-MM-DD") the usedTokensToday counter belongs to; stale values reset. */
  usageDayKey?: string;
  requestsToday: number;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  cooldownUntil?: number;
  lastError?: string;
  lastUsedAt?: string;
  healthStatus?: AccountHealthStatus;
  lastVerifiedAt?: string;
  expiresAt?: string;
  needsReauth?: boolean;
  disabledReason?: string;
  discoveredModels?: string[];
  providerQuota?: ConfirmedProviderQuota;
  /** Latency of the most recent scheduled/agentic health probe (ms). */
  lastProbeLatencyMs?: number;
  /** Requests observed in the current 60s window (derived view field, never persisted). */
  rpmUsedLastMinute?: number;
  /** Tokens held by in-flight requests right now (derived view field, never persisted). */
  reservedTokensToday?: number;
  /** 0..100 derived trust score (computed for views, never persisted). */
  trustScore?: number;
  isActive: boolean;
  createdAt: string;
  /** Last credential/config rotation or edit. Additive field; absent on legacy records. */
  updatedAt?: string;
}

export type ProviderCapability =
  | "chat"
  | "reasoning"
  | "coding"
  | "vision"
  | "embeddings"
  | "image"
  | "video"
  | "tts"
  | "stt"
  | "translation"
  | "web_search"
  | "web_fetch"
  | "local";

export type ProviderCategory =
  | "commercial"
  | "free_tier"
  | "coding_router"
  | "local_gpu"
  | "media_voice"
  | "search_translation"
  | "custom_plugin";

export interface ProviderRegistryEntry {
  id: string;
  name: string;
  category: ProviderCategory;
  adapterType: "google_native" | "anthropic_messages" | "openai_compatible" | "ollama" | "custom_plugin";
  defaultBaseUrl: string;
  modelsEndpoint?: string;
  authMethods: AccountAuthType[];
  capabilities: ProviderCapability[];
  supportsOAuth: boolean;
  docsUrl?: string;
  officialRestrictions: string;
  freeTierSummary: string;
  quotaExposure: "provider_reported" | "rate_limit_headers" | "unexposed";
  isBuiltIn?: boolean;
  isEnabled: boolean;
  sampleModels: string[];
}

export type CompressionMode = "off" | "rtk" | "caveman_lite" | "caveman_full" | "stacked";

export interface ComboTarget {
  provider: ProviderId;
  model: string;
  tier: "free" | "paid";
  accountId?: string; // Optional pin to specific account
  timeoutMs?: number;
}

export interface SmartCombo {
  id: string; // e.g. "alo-auto" or "alo/coding-free-cascade"
  name: string;
  description: string;
  serviceKind: ServiceKind;
  strategy: AccountRotationStrategy;
  compression: CompressionMode;
  loopGuard: boolean;
  allowPaidFallback: boolean;
  targets: ComboTarget[];
  isBuiltIn?: boolean;
  isStableAlias?: boolean;
  isActive: boolean;
  requestsCount: number;
  createdAt: string;
}

export interface AttemptTrace {
  provider: string;
  model: string;
  accountId?: string;
  accountLabel: string;
  status: "ok" | "error";
  statusCode?: number;
  /** Normalized reason for the attempt outcome (failure semantics, not HTTP alone). */
  reasonCode?: RotationReasonCode;
  detail?: string;
  latencyMs: number;
}

export interface QuotaLedgerEntry {
  id: string;
  timestamp: string;
  aloKeyId: string;
  aloKeyName: string;
  projectScope?: string;
  comboId?: string;
  provider: string;
  accountId?: string;
  accountLabel?: string;
  model: string;
  protocol: "openai" | "anthropic" | "gemini" | "playground";
  /** Correlation id of the HTTP request that produced this entry (X-Request-Id). */
  requestId?: string;
  serviceKind: ServiceKind;
  status: "success" | "failover" | "error";
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  tokenSource: "provider_reported" | "estimated";
  tokensSaved: number;
  estimatedCostUsd: number;
  savedCostUsd: number;
  compressionMode: CompressionMode;
  failoverAttempts: number;
  attempts?: AttemptTrace[];
  errorMessage?: string;
}

export interface QuotaSummary {
  totalRequests: number;
  successfulRequests: number;
  failoverRequests: number;
  failedRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  providerReportedTokens: number;
  estimatedTokens: number;
  totalTokensSaved: number;
  totalEstimatedCostUsd: number;
  totalSavedCostUsd: number;
  avgLatencyMs: number;
}

export interface VideoJobRecord {
  id: string;
  status: "queued" | "processing" | "succeeded" | "failed";
  model: string;
  provider: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  videoUrl?: string;
  mimeType?: string;
  error?: string;
  operationName?: string;
}

export interface AdminAuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  targetType: "provider" | "account" | "key" | "route" | "security" | "gateway" | "sandbox";
  targetId: string;
  summary: string;
  status: "ok" | "error";
  prevHash?: string;
  entryHash?: string;
}

export interface GatewayBackupInfo {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  accountsCount: number;
  keysCount: number;
}

export interface GatewaySecurityStatus {
  dataDir: string;
  storePath: string;
  storageDurable: boolean;
  masterKeySource: "env" | "file";
  masterKeyFingerprint: string;
  adminTokenEnabled: boolean;
  auditChainValid: boolean;
  auditTotalEntries: number;
  backups: GatewayBackupInfo[];
}

export interface ProxyPoolNode {
  id: string;
  name: string;
  url: string; // e.g. http://127.0.0.1:20128/v1 or socks5://...
  protocol: "http" | "https" | "socks5" | "gateway_sidecar";
  region: string;
  latencyMs?: number;
  healthy: boolean;
  lastCheckedAt?: string;
  isActive: boolean;
  /** Explicit operator opt-in allowing this proxy node to live on private/loopback space. Persisted so health probes apply the same policy as registration. */
  allowPrivate?: boolean;
}

export interface TunnelBridgeConfig {
  publicBaseUrl: string;
  tunnelProvider: "cloudflare" | "ngrok" | "nginx_ssl" | "local";
  mitmBridgeEnabled: boolean;
  mitmInterceptDomains: string[];
  cloudSyncEnabled: boolean;
  lastSyncedAt?: string;
  defaultRotationStrategy: AccountRotationStrategy;
  defaultCompression: CompressionMode;
  loopGuardEnabled: boolean;
}

export interface RotationStateView {
  lastSweepAt?: string;
  lastSweepSummary?: RotationSweepSummary;
  events: RotationEventRecord[];
  endpointHealth: FreeEndpointHealth[];
}

export interface GatewayStateSnapshot {
  canonicalBaseUrl: string;
  providers: ProviderRegistryEntry[];
  keys: AloApiKey[];
  accounts: ProviderAccount[];
  combos: SmartCombo[];
  proxies: ProxyPoolNode[];
  tunnel: TunnelBridgeConfig;
  ledger: QuotaLedgerEntry[];
  auditLogs: AdminAuditLogEntry[];
  videoJobs: VideoJobRecord[];
  summary: QuotaSummary;
  /** Automated free-endpoint rotation loop state (persisted part). */
  rotation: RotationStateView;
  securityStatus?: GatewaySecurityStatus;
  serviceKinds: Array<{
    kind: ServiceKind;
    endpoint: string;
    label: string;
    status: "online" | "translator";
  }>;
}

// === API control-plane and navigation contracts ===

export type RouteAlias =
  | 'alo-auto'
  | 'alo-free'
  | 'alo-coding'
  | 'alo-free-coding'
  | 'alo-local'
  | 'alo-fast'
  | 'alo-reasoning'
  | 'alo-image'
  | 'alo-video'
  | 'alo-audio'
  | 'alo-vision';

export type ModelClassification =
  | 'free_hosted'
  | 'free_restricted'
  | 'local'
  | 'paid_hosted'
  | 'disabled'
  | 'unverified';

export interface ProviderSummary {
  accessClass?: string;
  id: string;
  name: string;
  type: 'gemini' | 'openrouter' | 'ollama' | 'vllm' | 'anthropic' | 'openai' | 'litellm';
  enabled: boolean;
  priority: number;
  isLocal: boolean;
  requiresApiKey: boolean;
  hasEnvKey: boolean;
  hasStoredCredential: boolean;
  healthStatus: 'healthy' | 'degraded' | 'offline' | 'unconfigured' | 'unknown';
  healthMessage: string;
  lastHealthCheckAt: string | null;
  quotaStatus: {
    tier: string;
    note: string;
    remainingRequests: number | null;
    resetAt: string | null;
    source: 'provider_reported' | 'policy_note' | 'unavailable';
  };
  maxConcurrentRequests: number;
  cooldownSeconds: number;
  circuitState?: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  baseUrl?: string;
}

export type ProviderPresetCategory =
  | 'Free-Tier Cloud'
  | 'Multi-Model Router'
  | 'Local / Self-Hosted'
  | 'Frontier & Paid'
  | 'Compatible Proxy';

export interface ProviderPresetItem {
  presetId: string;
  name: string;
  adapterType: ProviderSummary['type'];
  category: ProviderPresetCategory;
  tier: 'free_tier' | 'free_and_paid' | 'local' | 'paid';
  baseUrl: string;
  isLocal: boolean;
  requiresApiKey: boolean;
  defaultPriority: number;
  freeTierSummary: string;
  keysUrl: string;
  docsUrl: string;
  envVarHint?: string;
  accessClass?: string;
  alreadyAdded: boolean;
  providerId: string | null;
  configured: boolean;
}

export interface ModelItem {
  id: string;
  providerId: string;
  providerModelId: string;
  displayName: string;
  classification: ModelClassification;
  validationStatus: 'validated' | 'pending' | 'failed' | 'untested';
  enabled: boolean;
  contextWindow: number;
  inputModalities: string[];
  outputModalities: string[];
  capabilities: {
    toolCalling: boolean;
    vision: boolean;
    streaming: boolean;
    reasoning: boolean;
    structuredOutput: boolean;
  };
  pricing: {
    inputPerMillionUsd: number | null;
    outputPerMillionUsd: number | null;
    note: string;
    source: 'provider_reported' | 'policy_note' | 'unavailable';
  };
  rateLimitNote: string;
  availability: 'available' | 'limited' | 'offline' | 'unverified' | 'disabled';
  priority: number;
  lastHealthCheckAt: string | null;
  lastSuccessfulInferenceAt: string | null;
  aliases: RouteAlias[];
  notes: string;
}

export interface RoutingPolicy {
  mode: 'free_first' | 'local_first' | 'lowest_latency' | 'manual';
  defaultAlias: RouteAlias;
  allowPaidFallback: boolean;
  enableLocalModels: boolean;
  enableFreeModels: boolean;
  enablePaidModels: boolean;
  maxRetries: number;
  requestTimeoutMs: number;
  defaultCooldownSeconds: number;
  priorityOrder: ('local' | 'free_hosted' | 'free_restricted' | 'paid_hosted')[];
  aliasBindings: Record<RouteAlias, string[]>;
  updatedAt: string;
}

export interface CircuitBreakerItem {
  providerId: string;
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  failureCount: number;
  failureThreshold: number;
  lastFailureAt: string | null;
  openedAt: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  ownerLabel: string;
  ownerEmail: string;
  prefix: string;
  status: 'active' | 'revoked' | 'expired';
  scopes: string[];
  allowedModels: string[];
  allowPaidModels: boolean;
  rateLimitRpm: number;
  dailyTokenLimit: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  totalRequests: number;
  totalTokens: number;
  createdAt: string;
}

export interface RequestLogItem {
  id: string;
  requestId: string;
  timestamp: string;
  protocol: 'anthropic' | 'openai' | 'decisions' | 'thinking' | 'probe';
  keyId: string | null;
  keyPrefix: string | null;
  requestedModel: string;
  resolvedAlias: string | null;
  selectedProviderId: string | null;
  selectedModelId: string | null;
  selectedCredentialId?: string | null;
  selectedCredentialLabel?: string | null;
  routingDecision: string;
  fallbackAttempts: {
    providerId: string;
    modelId: string;
    reason: string;
    status: number;
  }[];
  fallbackReason: string | null;
  classification: ModelClassification | 'system';
  isLocal: boolean;
  streamed: boolean;
  httpStatus: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  tokenAccounting: 'provider_reported' | 'estimated' | 'unavailable';
  estimatedCostUsd: number;
  stopReason: string | null;
  diagnosticCategory: string;
  errorMessage: string | null;
}

export interface ValidationRunItem {
  id: string;
  modelId: string;
  providerId: string;
  status: 'passed' | 'failed';
  checks: {
    metadata: boolean;
    pricingCheck: boolean;
    inferenceProbe: boolean;
    streamingCheck: boolean | null;
    toolCheck: boolean | null;
  };
  latencyMs: number;
  message: string;
  executedAt: string;
}

export interface AuditEventItem {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export interface ReleaseGateItem {
  id: string;
  gate: string;
  title: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED';
  evidence: string;
  updatedAt: string;
}

export interface AggregateMetrics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  freeTierRequests: number;
  localRequests: number;
  paidRequests: number;
  fallbackEvents: number;
  rateLimitEvents: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  activeProviders: number;
  totalProviders: number;
  availableModels: number;
  validatedModels: number;
  totalModels: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  errorBreakdown: Record<string, number>;
  activeApiKeys: number;
}

export type AuthCategory =
  | 'oauth'
  | 'device_code'
  | 'api_key'
  | 'cli_import'
  | 'no_auth_local';

export type CredentialOwnership = 'platform' | 'user' | 'organization';

export type QuotaState =
  | 'AVAILABLE'
  | 'LOW_QUOTA'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'TOKEN_EXPIRED'
  | 'AUTH_REVOKED'
  | 'PROVIDER_OFFLINE'
  | 'UNKNOWN';

export type RotationStrategy =
  | 'quota_aware_priority'
  | 'least_recently_used'
  | 'lowest_utilization'
  | 'weighted_round_robin'
  | 'health_based'
  | 'provider_affinity'
  | 'cost_aware';

export interface ProviderCatalogItem {
  id: string;
  name: string;
  providerType: ProviderSummary['type'];
  category: string;
  authMethods: AuthCategory[];
  freeTierSummary: string;
  officialDocsUrl: string;
  registrationUrl: string;
  oauthProviderKey?: 'github' | 'google';
  oauthConfigured?: boolean;
  deviceFlowSupported?: boolean;
  cliFormats?: ('gemini_cli' | 'opencode')[];
  defaultBaseUrl: string;
  complianceNote: string;
}

export interface CredentialQuotaInfo {
  state: QuotaState;
  remainingRequests: number | null;
  remainingTokens: number | null;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  resetAt: string | null;
  rateLimitWindowSec: number | null;
  reservedTokens: number;
  source: 'provider_confirmed' | 'estimated' | 'unavailable';
  lastVerifiedAt: string | null;
}

export interface CredentialPoolItem {
  id: string;
  providerId: string;
  providerType: ProviderSummary['type'];
  label: string;
  accountHint: string;
  ownerId: string;
  ownership: CredentialOwnership;
  sharedAcrossAuthorizedUsers: boolean;
  authMethod: AuthCategory;
  hasAccessToken: boolean;
  tokenFingerprint: string | null;
  hasRefreshToken: boolean;
  scopes: string[];
  accessTokenExpiresAt: string | null;
  enabled: boolean;
  priority: number;
  weight: number;
  quota: CredentialQuotaInfo;
  cooldownUntil: string | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  totalRequests: number;
  totalErrors: number;
  consecutiveFailures: number;
  createdAt: string;
  updatedAt: string;
}

export interface RotationDecisionTrace {
  credentialId: string;
  label: string;
  providerId: string;
  outcome: 'SELECTED' | 'SKIPPED' | 'FAILED';
  reason: string;
  quotaState: QuotaState;
}

export interface RotationEventItem {
  id: string;
  timestamp: string;
  requestId: string;
  requestedModel: string;
  strategy: RotationStrategy;
  selectedCredentialId: string | null;
  selectedProviderId: string | null;
  trace: RotationDecisionTrace[];
}

export interface RotationSettings {
  enabled: boolean;
  strategy: RotationStrategy;
  sameProviderRotation: boolean;
  crossProviderFallback: boolean;
  localFallback: boolean;
  lowQuotaThresholdPct: number;
  defaultCooldownSeconds: number;
  updatedAt: string;
}

export interface DeviceAuthSessionStart {
  sessionId: string;
  userCode: string;
  verificationUri: string;
  intervalSec: number;
  expiresAt: string;
}

export type EcosystemCategory =
  | 'free_apis'
  | 'ai_agents'
  | 'voice_audio'
  | 'video_music'
  | 'marketing_seo'
  | 'email_messaging'
  | 'mobile_ui_dev'
  | 'dev_infra'
  | 'security_oss';

export interface EcosystemResourceItem {
  id: string;
  name: string;
  url: string;
  category: EcosystemCategory;
  kind: 'repo' | 'site' | 'docs' | 'tool';
  status: 'approved' | 'reference' | 'needs_review';
  notes: string;
  pinned: boolean;
  tags?: string[];
  addedAt: string;
  healthStatus?: 'healthy' | 'unhealthy' | 'archived';
  lastCheckedAt?: string;
  lastHttpStatus?: number;
  lastLatencyMs?: number;
  stars?: number | null;
  license?: string | null;
  lastPushedAt?: string | null;
  identityKey?: string;
  originalReferences?: string[];
  verificationStatus?: string;
  licenseStatus?: string;
  discoveryWindow?: { start: string; end: string } | null;
}

export interface EcosystemSubmissionItem {
  id: string;
  accountId: string;
  accountEmail: string;
  name: string;
  url: string;
  category: EcosystemCategory;
  kind: 'repo' | 'site' | 'docs' | 'tool';
  tags: string[];
  notes: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface EcosystemProfile {
  id: string;
  email: string;
  displayName: string;
  stack: string[];
  savedResourceIds: string[];
  createdAt: string;
}

export interface GatewayOverviewPayload {
  access?: 'public' | 'admin';
  isAdmin?: boolean;
  gatewayUrl: string;
  metrics: AggregateMetrics;
  providers: ProviderSummary[];
  models: ModelItem[];
  routingPolicy: RoutingPolicy;
  circuitBreakers: CircuitBreakerItem[];
  releaseGates: ReleaseGateItem[];
  apiKeys: ApiKeyItem[];
  recentLogs: RequestLogItem[];
  validationRuns: ValidationRunItem[];
  auditEvents: AuditEventItem[];
  providerCatalog: ProviderCatalogItem[];
  oauthRedirectUri: string;
  credentialPool: CredentialPoolItem[];
  rotationEvents: RotationEventItem[];
  rotationSettings: RotationSettings;
  ecosystemResources: EcosystemResourceItem[];
  envStatus: {
    geminiConfigured: boolean;
    openrouterConfigured: boolean;
    ollamaConfigured: boolean;
    vllmConfigured: boolean;
    encryptionKeyConfigured: boolean;
    canonicalRepoMounted: boolean;
    githubOAuthConfigured?: boolean;
    googleOAuthConfigured?: boolean;
    detailedEnvStatusAvailable?: boolean;
  };
}

export interface DecisionClassificationResult {
  requestId: string;
  model: 'gemini-decision-2';
  totalInputTokens: number;
  totalOutputTokens: number;
  recommendedAlias: RouteAlias;
  aliasConfidence: number;
  aliasProbabilities: Record<string, number>;
  needsTools: { probability: number; confidence: number; decision: boolean };
  needsHighReasoning: { probability: number; confidence: number; decision: boolean };
  isPolicyRisk: { probability: number; confidence: number; decision: boolean };
  paidTierJustified: { probability: number; confidence: number; decision: boolean };
  complexity: {
    score: number;
    normalized: number;
    maxLevel: number;
    topLabel: string;
    confidence: number;
    legend: Record<string, string>;
    probabilities: Record<string, number>;
  };
  latencyMs: number;
}

export interface ThinkingAnalysisResult {
  requestId: string;
  model: 'gemini-4-carbon';
  thinkingLevel: 'high';
  text: string;
  thoughts: string[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    source: 'provider_reported' | 'estimated';
  };
  latencyMs: number;
}

export type NavSection =
  | 'catalog'
  | 'overview'
  | 'platform'
  | 'providers'
  | 'auth'
  | 'pool'
  | 'ecosystem'
  | 'models'
  | 'routing'
  | 'keys'
  | 'playground'
  | 'logs'
  | 'jobs'
  | 'office'
  | 'docs'
  | 'gateway'
  | 'streaming'
  | 'approvals'
  | 'voice'
  | 'video'
  | 'image'
  | 'knowledge'
  | 'signing'
  | 'security'
  | 'systemhealth'
  | 'configuration'
  | 'user';
