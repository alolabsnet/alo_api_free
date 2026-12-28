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
