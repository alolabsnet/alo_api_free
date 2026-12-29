export type ProviderType = 'gemini' | 'openrouter' | 'ollama' | 'vllm' | 'anthropic' | 'openai' | 'litellm' | 'elevenlabs' | 'tavily';

export type ModelClassification =
  | 'free_hosted'
  | 'free_restricted'
  | 'local'
  | 'paid_hosted'
  | 'disabled'
  | 'unverified';

export type ModelValidationStatus = 'validated' | 'pending' | 'failed' | 'untested';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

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
  | 'alo-vision'
  | 'alo-embedding';

export type DiagnosticCategory =
  | 'none'
  | 'alo_authentication'
  | 'api_key_authorization'
  | 'model_discovery'
  | 'capability_filtering'
  | 'provider_credentials'
  | 'provider_quota'
  | 'provider_availability'
  | 'local_inference'
  | 'request_translation'
  | 'streaming'
  | 'database'
  | 'network_or_tls';

export interface ProviderRecord {
  accessClass?: ProviderAccessClass;
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  enabled: boolean;
  priority: number; // lower = higher priority
  isLocal: boolean;
  requiresApiKey: boolean;
  hasEnvKey: boolean; // derived at runtime, never secret value
  hasStoredCredential: boolean; // derived, never secret value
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
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedCredentialRecord {
  providerId: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyFingerprint: string; // non-sensitive sha256 prefix for rotation audit
  updatedAt: string;
}

export interface ModelCapabilities {
  toolCalling: boolean;
  vision: boolean;
  streaming: boolean;
  reasoning: boolean;
  structuredOutput: boolean;
}

export interface ModelRecord {
  kind?: ProviderCapabilityKind;
  id: string; // internal gateway id e.g. gemini:gemini-helium
  providerId: string;
  providerModelId: string;
  displayName: string;
  classification: ModelClassification;
  validationStatus: ModelValidationStatus;
  enabled: boolean;
  contextWindow: number;
  inputModalities: string[];
  outputModalities: string[];
  capabilities: ModelCapabilities;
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
  createdAt: string;
  updatedAt: string;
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
  aliasBindings: Record<RouteAlias, string[]>; // ordered list of model IDs
  litellmRouter?: {
    routingStrategy: 'least-busy' | 'latency-based-routing' | 'simple-shuffle' | 'usage-based-routing-v2';
    numRetries: number;
    cooldownTimeSeconds: number;
    timeoutSeconds: number;
    allowedFails: number;
  };
  updatedAt: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  ownerLabel: string;
  ownerEmail: string;
  prefix: string; // non-sensitive display prefix e.g. sk-alo-ai-abcd...wxyz
  keyHash: string; // SHA-256 hex
  status: 'active' | 'revoked' | 'expired';
  scopes: string[]; // e.g. ['inference', 'models:read', 'usage:read']
  allowedModels: string[]; // empty = all enabled validated models permitted by policy
  allowPaidModels: boolean;
  rateLimitRpm: number;
  dailyTokenLimit: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  totalRequests: number;
  totalTokens: number;
  createdAt: string;
  /** Optional protocol tenant boundary; existing records default to "default". */
  tenantId?: string;
}

export interface CircuitBreakerRecord {
  providerId: string;
  state: CircuitState;
  failureCount: number;
  failureThreshold: number;
  lastFailureAt: string | null;
  openedAt: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
}

export interface RequestLogRecord {
  id: string;
  requestId: string;
  timestamp: string;
  protocol: 'anthropic' | 'openai' | 'responses' | 'embeddings' | 'images' | 'audio' | 'videos' | 'decisions' | 'thinking' | 'probe';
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
  diagnosticCategory: DiagnosticCategory;
  errorMessage: string | null;
}

export interface ModelValidationRun {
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

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export interface ReleaseGateRecord {
  id: string;
  gate: string;
  title: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED';
  evidence: string;
  updatedAt: string;
}

export interface AdminAuthRecord {
  passwordHash: string;
  salt: string;
  claimedAt: string;
}

export type AuthCategory = 'oauth' | 'device_code' | 'api_key' | 'cli_import' | 'no_auth_local';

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

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  authTag: string;
  fingerprint: string;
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

export interface CredentialPoolEntry {
  id: string;
  providerId: string;
  providerType: ProviderType;
  label: string;
  accountHint: string; // non-sensitive email/username/suffix
  ownerId: string;
  ownership: CredentialOwnership;
  sharedAcrossAuthorizedUsers: boolean;
  authMethod: AuthCategory;
  // Encrypted secrets — strictly stripped before returning to browser!
  encryptedAccessToken: EncryptedBlob | null;
  encryptedRefreshToken: EncryptedBlob | null;
  tokenEndpoint: string | null;
  scopes: string[];
  accessTokenExpiresAt: string | null;
  hasRefreshToken: boolean;
  enabled: boolean;
  priority: number; // lower = higher priority
  weight: number; // for weighted_round_robin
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

export interface RotationEventRecord {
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

export interface EcosystemResource {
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

export interface EcosystemAccount {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  stack: string[];
  savedResourceIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface EcosystemSubmission {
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


export type ProviderAccessClass =
  | 'FREE_NO_AUTH'
  | 'FREE_OAUTH'
  | 'FREE_API_KEY'
  | 'PAID_API'
  | 'LOCAL'
  | 'TRIAL_OR_LIMITED'
  | 'UNVERIFIED'
  | 'UNAVAILABLE';

export type ProviderCapabilityKind =
  | 'chat'
  | 'embeddings'
  | 'image-generation'
  | 'image-editing'
  | 'tts'
  | 'stt'
  | 'video-generation'
  | 'video-understanding'
  | 'computer-use'
  | 'dictation'
  | 'search';

export type VerificationStatus =
  | 'not_implemented'
  | 'inspected'
  | 'implemented'
  | 'tested'
  | 'integration_verified'
  | 'production_verified'
  | 'approval_required'
  | 'blocked'
  | 'partially_implemented';

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  ownerEmail: string;
  status: 'active' | 'suspended';
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceRecord {
  id: string;
  organizationId: string | null;
  name: string;
  kind: 'gateway' | 'code' | 'media' | 'knowledge' | 'signing';
  createdAt: string;
}

export interface ProjectRecord {
  id: string;
  organizationId: string | null;
  workspaceId: string | null;
  name: string;
  description: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface QuotaLedgerEntry {
  id: string;
  apiKeyId: string;
  kind: 'grant' | 'consume' | 'adjustment' | 'refund';
  deltaTokens: number;
  reason: string;
  refType: string;
  refId: string;
  actor: string;
  createdAt: string;
}

export interface PlatformJob {
  id: string;
  kind: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  actor: string;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  scheduledAt: string | null;
  idempotencyKey?: string | null;
  leaseExpiresAt?: string | null;
}

export interface ApprovalRecord {
  id: string;
  actionType: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  decidedBy: string | null;
  decisionNote: string;
  linkedRunId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface ToolRecord {
  id: string;
  name: string;
  kind: 'builtin' | 'mcp' | 'http';
  endpoint: string;
  requiresApproval: boolean;
  enabled: boolean;
  description: string;
  createdAt: string;
}

export interface AgentRecord {
  id: string;
  name: string;
  modelAlias: string;
  toolIds: string[];
  requiresApproval: boolean;
  status: 'active' | 'disabled';
  /** Declared capabilities are required before a capability-specific task can run. */
  capabilities?: string[];
  maxRuntimeMs?: number;
  /** Optional protocol tenant boundary; existing records default to "default". */
  tenantId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationRecord {
  id: string;
  name: string;
  repo: string;
  surface: string;
  boundary: string;
  license: string;
  verificationStatus: VerificationStatus;
  endpoint: string;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastCheckStatus: string;
  notes: string;
  updatedAt: string;
}

export interface CodeWorkspaceRecord {
  id: string;
  name: string;
  path: string;
  projectId: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  lastVerifyAt: string | null;
  lastVerifyPassed: boolean | null;
}

export interface AgentRunStepRecord {
  tool: string;
  args: Record<string, unknown>;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface AgentRunRecord {
  id: string;
  agentId: string | null;
  task: string;
  status: 'queued' | 'awaiting_approval' | 'running' | 'succeeded' | 'failed' | 'rejected'
  | 'cancelled';
  steps: AgentRunStepRecord[];
  approvalId: string | null;
  actor: string;
  createdAt: string;
  updatedAt: string;
  cancelRequested?: boolean;
  maxRuntimeMs: number;
  error: string | null;
}

export type AlertCategory =
  | 'gateway_downtime'
  | 'provider_failure'
  | 'error_rate'
  | 'latency'
  | 'rate_limit_abuse'
  | 'quota_exhaustion'
  | 'agent_failure'
  | 'job_failure'
  | 'storage_failure'
  | 'security_incident';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AlertRuleRecord {
  enabled: boolean;
  threshold: number;
  windowMinutes: number;
  severity: AlertSeverity;
}

export interface AlertDeliveryRecord {
  channel: string;
  ok: boolean;
  at: string;
  error: string | null;
}

export interface AlertEventRecord {
  id: string;
  category: AlertCategory;
  severity: AlertSeverity;
  fingerprint: string;
  title: string;
  detail: string;
  status: 'firing' | 'resolved';
  openedAt: string;
  lastSeenAt: string;
  lastNotifiedAt: string | null;
  resolvedAt: string | null;
  occurrences: number;
  deliveries: AlertDeliveryRecord[];
}

export type MemoryCategory = 'preference' | 'fact' | 'rule' | 'project';

export interface MemoryEntryRecord {
  id: string;
  /** Account/tenant boundary. Never derive this from client-supplied content. */
  accountId: string;
  projectId: string | null;
  category: MemoryCategory;
  content: string;
  tags: string[];
  sourceEventIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeDocumentRecord {
  id: string;
  title: string;
  content: string;
  sourceUrl: string | null;
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkillCatalogRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  sourceUrl: string;
  license: string;
  capabilities: string[];
  status: 'draft' | 'approved' | 'rejected';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkillEvaluationRecord {
  id: string;
  skillId: string;
  status: 'passed' | 'failed' | 'not_run';
  verification: 'static_contract';
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  createdAt: string;
}

export interface GatewayDatabaseState {
  alertRules: Record<AlertCategory, AlertRuleRecord>;
  alertEvents: AlertEventRecord[];
  alertLastEvaluatedAt: string | null;
  organizations: OrganizationRecord[];
  workspaces: WorkspaceRecord[];
  projects: ProjectRecord[];
  quotaLedger: QuotaLedgerEntry[];
  platformJobs: PlatformJob[];
  approvals: ApprovalRecord[];
  tools: ToolRecord[];
  agents: AgentRecord[];
  integrations: IntegrationRecord[];
  codeWorkspaces: CodeWorkspaceRecord[];
  agentRuns: AgentRunRecord[];

  version: number;
  providers: ProviderRecord[];
  providerCredentials: EncryptedCredentialRecord[];
  models: ModelRecord[];
  routingPolicy: RoutingPolicy;
  apiKeys: ApiKeyRecord[];
  circuitBreakers: CircuitBreakerRecord[];
  requestLogs: RequestLogRecord[];
  validationRuns: ModelValidationRun[];
  auditEvents: AuditEvent[];
  releaseGates: ReleaseGateRecord[];
  adminAuth: AdminAuthRecord | null;
  // Section 32-34: Universal Credential Pool & Rotation
  credentialPool: CredentialPoolEntry[];
  rotationEvents: RotationEventRecord[];
  rotationSettings: RotationSettings;
  // Curated Ecosystem Resource Hub
  ecosystemResources: EcosystemResource[];
  ecosystemAccounts: EcosystemAccount[];
  ecosystemSubmissions: EcosystemSubmission[];
  // Bounded Self-Evolution Engine (optional additive fields)
  evolutionProposals?: SelfEvolutionProposal[];
  reflexionLessons?: ReflexionLesson[];
  verifiedSkills?: VerifiedSkillEntry[];
  memoryEntries?: MemoryEntryRecord[];
  knowledgeDocuments?: KnowledgeDocumentRecord[];
  skillCatalog?: SkillCatalogRecord[];
  skillEvaluations?: SkillEvaluationRecord[];
}

export type EvolutionRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type EvolutionProposalStatus =
  | 'draft'
  | 'verification_failed'
  | 'awaiting_admin_approval'
  | 'approved_applied'
  | 'rejected'
  | 'rolled_back';

export type AllowedEvolutionAdminAction =
  | 'none'
  | 'verify_catalog'
  | 'probe_free_endpoints'
  | 'audit_security_posture';

export interface SelfEvolutionProposal {
  id: string;
  title: string;
  patternId: string;
  workspaceId: string;
  targetRelPath: string;
  proposedCode: string;
  rationale: string;
  riskLevel: EvolutionRiskLevel;
  requestedAdminAction: AllowedEvolutionAdminAction;
  modelUsed: string;
  status: EvolutionProposalStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  verification: {
    checkedAt: string;
    passed: boolean;
    syntaxChecked: boolean;
    exitCode: number | null;
    staticFindings: string[];
    stdoutExcerpt: string;
    stderrExcerpt: string;
    summary: string;
  } | null;
  decision: {
    decidedBy: string;
    decidedAt: string;
    action: 'approve' | 'reject' | 'rollback';
    note: string;
    executedActionResult: string | null;
  } | null;
}

export interface ReflexionLesson {
  id: string;
  proposalId: string | null;
  patternId: string;
  outcome: 'passed' | 'failed' | 'rejected' | 'approved' | 'rolled_back';
  lesson: string;
  evidence: string;
  createdAt: string;
}

export interface VerifiedSkillEntry {
  id: string;
  name: string;
  patternId: string;
  workspaceId: string;
  relPath: string;
  description: string;
  verifiedAt: string;
  approvedBy: string;
  proposalId: string;
}

// Unified internal inference request format
export interface UnifiedToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface UnifiedMessagePart {
  type: 'text' | 'image' | 'tool_use' | 'tool_result';
  text?: string;
  mimeType?: string;
  data?: string; // base64
  url?: string;
  toolUseId?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  toolResultContent?: string;
  isError?: boolean;
}

export interface UnifiedMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  parts: UnifiedMessagePart[];
}

export interface UnifiedInferenceRequest {
  protocol: 'anthropic' | 'openai' | 'responses';
  requestedModel: string;
  systemInstruction?: string;
  messages: UnifiedMessage[];
  tools?: UnifiedToolDefinition[];
  stream: boolean;
  maxTokens?: number;
  structuredJson?: boolean;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  estimatedInputTokens: number;
  requiredCapabilities: {
    toolCalling: boolean;
    vision: boolean;
    streaming: boolean;
    reasoning: boolean;
    structuredOutput: boolean;
  };
}

export interface UnifiedInferenceResponse {
  id: string;
  modelId: string;
  providerId: string;
  providerModelId: string;
  classification: ModelClassification;
  isLocal: boolean;
  text: string;
  thoughts: string[];
  toolCalls: {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'error';
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    source: 'provider_reported' | 'estimated' | 'unavailable';
  };
  estimatedCostUsd: number;
  routerAdapter?: 'direct' | 'litellm';
  routerTelemetry?: {
    attemptedRetries?: number;
    attemptedFallbacks?: number;
    modelGroup?: string | null;
    responseCostUsd?: number | null;
  };
}
