import type {
  GatewayDatabaseState,
  ModelRecord,
  ProviderRecord,
  RouteAlias,
  UnifiedInferenceRequest,
  ApiKeyRecord,
  DiagnosticCategory,
} from './types.ts';
import { getOrCreateCircuitBreaker, saveState } from './store.ts';
import { normalizeProviderError, resolveProviderApiKey } from './providers.ts';

const ROUTE_ALIASES: Set<string> = new Set([
  'alo-auto',
  'alo-free',
  'alo-free-coding',
  'alo-coding',
  'alo-local',
  'alo-fast',
  'alo-reasoning',
  'alo-image',
  'alo-video',
  'alo-audio',
  'alo-vision',
]);

export interface RoutingCandidate {
  model: ModelRecord;
  provider: ProviderRecord;
  reason: string;
}

export interface RoutingSelectionResult {
  candidates: RoutingCandidate[];
  resolvedAlias: RouteAlias | null;
  rejectedReasons: { modelId: string; reason: string }[];
  diagnosticCategory: DiagnosticCategory;
}

// Per-provider active concurrency tracker
const activeConcurrency = new Map<string, number>();

export function acquireConcurrency(provider: ProviderRecord): boolean {
  const current = activeConcurrency.get(provider.id) || 0;
  if (current >= provider.maxConcurrentRequests) return false;
  activeConcurrency.set(provider.id, current + 1);
  return true;
}

export function releaseConcurrency(providerId: string): void {
  const current = activeConcurrency.get(providerId) || 0;
  activeConcurrency.set(providerId, Math.max(0, current - 1));
}

export function isCircuitOpen(state: GatewayDatabaseState, providerId: string): boolean {
  const cb = getOrCreateCircuitBreaker(state, providerId);
  if (cb.state === 'OPEN') {
    if (cb.nextAttemptAt && Date.now() >= new Date(cb.nextAttemptAt).getTime()) {
      cb.state = 'HALF_OPEN';
      saveState(state);
      return false;
    }
    return true;
  }
  return false;
}

export function recordProviderSuccess(state: GatewayDatabaseState, providerId: string, modelId: string): void {
  const cb = getOrCreateCircuitBreaker(state, providerId);
  cb.state = 'CLOSED';
  cb.failureCount = 0;
  cb.openedAt = null;
  cb.nextAttemptAt = null;
  cb.lastError = null;

  const model = state.models.find((m) => m.id === modelId);
  const now = new Date().toISOString();
  if (model) {
    model.lastSuccessfulInferenceAt = now;
    model.availability = 'available';
    if (model.validationStatus === 'pending') {
      model.validationStatus = 'validated';
    }
  }
  const provider = state.providers.find((p) => p.id === providerId);
  if (provider) {
    provider.healthStatus = 'healthy';
    provider.lastHealthCheckAt = now;
  }
}

export function recordProviderFailure(
  state: GatewayDatabaseState,
  providerId: string,
  errorMsg: string,
  cooldownSeconds?: number
): void {
  const cb = getOrCreateCircuitBreaker(state, providerId);
  const provider = state.providers.find((p) => p.id === providerId);
  const effectiveCooldown = cooldownSeconds ?? provider?.cooldownSeconds ?? state.routingPolicy.defaultCooldownSeconds;
  const now = new Date();
  cb.failureCount += 1;
  cb.lastFailureAt = now.toISOString();
  cb.lastError = errorMsg;

  if (cb.failureCount >= cb.failureThreshold || cb.state === 'HALF_OPEN') {
    cb.state = 'OPEN';
    cb.openedAt = now.toISOString();
    cb.nextAttemptAt = new Date(now.getTime() + effectiveCooldown * 1000).toISOString();
    if (provider) {
      provider.healthStatus = 'degraded';
    }
  }
}

function getTierRank(model: ModelRecord, state: GatewayDatabaseState): number {
  const order = state.routingPolicy.priorityOrder;
  const idx = order.indexOf(model.classification as (typeof order)[number]);
  return idx === -1 ? 99 : idx;
}

export function isModelCompatibleWithRequest(
  model: ModelRecord,
  req: UnifiedInferenceRequest
): { compatible: boolean; reason?: string } {
  if (req.estimatedInputTokens > model.contextWindow) {
    return {
      compatible: false,
      reason: `Estimated input (${req.estimatedInputTokens} tok) exceeds context window (${model.contextWindow}).`,
    };
  }
  if (req.requiredCapabilities.toolCalling && !model.capabilities.toolCalling) {
    return { compatible: false, reason: 'Model does not support required tool calling.' };
  }
  if (req.requiredCapabilities.vision && !model.capabilities.vision) {
    return { compatible: false, reason: 'Model does not support required vision input.' };
  }
  if (req.requiredCapabilities.streaming && !model.capabilities.streaming) {
    return { compatible: false, reason: 'Model does not support streaming.' };
  }
  if (req.requiredCapabilities.structuredOutput && !model.capabilities.structuredOutput) {
    return { compatible: false, reason: 'Model does not support structured JSON output.' };
  }
  if (req.requiredCapabilities.reasoning && !model.capabilities.reasoning) {
    return { compatible: false, reason: 'Model does not advertise reasoning capability.' };
  }
  // Decisions model is non-generative
  if (model.providerModelId === 'gemini-decision-2') {
    return { compatible: false, reason: 'Decisions model is restricted to /api/decisions/classify.' };
  }
  return { compatible: true };
}

export function selectRoutingCandidates(
  state: GatewayDatabaseState,
  req: UnifiedInferenceRequest,
  apiKey?: ApiKeyRecord | null
): RoutingSelectionResult {
  const policy = state.routingPolicy;
  const rawReqModel = (req.requestedModel || policy.defaultAlias).trim();
  // alo/* namespace: alo/<name> maps to the alo-<name> alias when one exists
  // (e.g. alo/auto -> alo-auto, alo/image -> alo-image). Unknown suffixes fall
  // through to direct model lookup and fail with a model_discovery rejection.
  let aliasRequest = rawReqModel;
  if (rawReqModel.startsWith('alo/')) {
    const mapped = `alo-${rawReqModel.slice(4).trim().toLowerCase()}`;
    if (ROUTE_ALIASES.has(mapped)) aliasRequest = mapped;
  }
  const isAlias = ROUTE_ALIASES.has(aliasRequest);
  const resolvedAlias = isAlias ? (aliasRequest as RouteAlias) : null;

  const rejectedReasons: { modelId: string; reason: string }[] = [];

  // Capability aliases are served by their capability endpoints, never by
  // chat completions. Reject explicitly so clients get an actionable error
  // instead of a silently misrouted chat request.
  if (resolvedAlias === 'alo-image' || resolvedAlias === 'alo-video' || resolvedAlias === 'alo-audio') {
    const capabilityEndpoint: Record<string, string> = {
      'alo-image': '/v1/images/generations',
      'alo-video': '/v1/video/generations',
      'alo-audio': '/v1/audio/speech',
    };
    rejectedReasons.push({
      modelId: resolvedAlias,
      reason: `Alias "${resolvedAlias}" is a capability route served by ${capabilityEndpoint[resolvedAlias]}, not by chat completions. Register a model with the matching capability kind, then call the capability endpoint.`,
    });
    return { candidates: [], resolvedAlias, rejectedReasons, diagnosticCategory: 'capability_filtering' };
  }
  const allowPaid =
    policy.enablePaidModels && policy.allowPaidFallback && (!apiKey || apiKey.allowPaidModels);

  let pool: ModelRecord[] = [];
  if (resolvedAlias) {
    const boundIds = policy.aliasBindings[resolvedAlias] || [];
    const boundModels = boundIds
      .map((id) => state.models.find((m) => m.id === id))
      .filter((m): m is ModelRecord => Boolean(m));
    const others = state.models.filter((m) => !boundIds.includes(m.id));
    pool = resolvedAlias === 'alo-local' ? boundModels.filter((m) => m.classification === 'local') : [...boundModels, ...others];
  } else {
    // Direct model lookup by internal id or providerModelId
    const direct = state.models.find(
      (m) => m.id === rawReqModel || m.providerModelId === rawReqModel
    );
    if (direct) {
      pool = [direct, ...state.models.filter((m) => m.id !== direct.id)];
    } else {
      // Fallback search through all enabled models if alias-like unknown string passed? No—return honest error unless auto
      rejectedReasons.push({
        modelId: rawReqModel,
        reason: `Model "${rawReqModel}" was not found in the ALO model registry.`,
      });
      return {
        candidates: [],
        resolvedAlias: null,
        rejectedReasons,
        diagnosticCategory: 'model_discovery',
      };
    }
  }

  // Filter and score candidates
  const eligible: RoutingCandidate[] = [];
  for (const model of pool) {
    const isDirectExact = !resolvedAlias && (model.id === rawReqModel || model.providerModelId === rawReqModel);

    // Capability-kind guard: non-chat models (tts, stt, image, video, ...)
    // are never silently selected for chat inference.
    if (model.kind && model.kind !== 'chat') {
      rejectedReasons.push({
        modelId: model.id,
        reason: `Model kind "${model.kind}" is not eligible for chat routing.`,
      });
      continue;
    }

    if (!model.enabled || model.classification === 'disabled') {
      rejectedReasons.push({ modelId: model.id, reason: 'Model is disabled by administrator.' });
      continue;
    }

    if (apiKey && apiKey.allowedModels.length > 0) {
      if (!apiKey.allowedModels.includes(model.id) && !apiKey.allowedModels.includes(model.providerModelId)) {
        rejectedReasons.push({ modelId: model.id, reason: 'Not permitted by API key model allowlist.' });
        continue;
      }
    }

    // Strict paid-fallback gate: never silently route to paid models
    if (model.classification === 'paid_hosted') {
      const explicitPaidRequest = isDirectExact && (!apiKey || apiKey.allowPaidModels) && policy.enablePaidModels;
      if (!explicitPaidRequest && !allowPaid) {
        rejectedReasons.push({
          modelId: model.id,
          reason: 'Paid model blocked: free-first policy prohibits silent paid fallback.',
        });
        continue;
      }
    }

    if (model.classification === 'local' && !policy.enableLocalModels) {
      rejectedReasons.push({ modelId: model.id, reason: 'Local models disabled by routing policy.' });
      continue;
    }

    if ((model.classification === 'free_hosted' || model.classification === 'free_restricted') && !policy.enableFreeModels) {
      rejectedReasons.push({ modelId: model.id, reason: 'Free-tier hosted models disabled by routing policy.' });
      continue;
    }

    // Never allow alo-local to fall back to hosted
    if (resolvedAlias === 'alo-local' && model.classification !== 'local') {
      rejectedReasons.push({ modelId: model.id, reason: 'alo-local alias restricts routing to local engines.' });
      continue;
    }

    // Strict free/local-only coding alias: never escalate to paid_hosted models
    if (resolvedAlias === 'alo-free-coding') {
      if (model.classification === 'paid_hosted') {
        rejectedReasons.push({ modelId: model.id, reason: 'alo-free-coding restricts routing to free-tier and local models.' });
        continue;
      }
      if (!model.capabilities.toolCalling) {
        rejectedReasons.push({ modelId: model.id, reason: 'alo-free-coding requires coding/tool-calling capability.' });
        continue;
      }
    }

    // alo-vision requires image-input capability; never silently downgrade.
    if (resolvedAlias === 'alo-vision' && !model.capabilities.vision) {
      rejectedReasons.push({ modelId: model.id, reason: 'alo-vision requires image-input (vision) capability.' });
      continue;
    }

    const compat = isModelCompatibleWithRequest(model, req);
    if (!compat.compatible) {
      rejectedReasons.push({ modelId: model.id, reason: compat.reason || 'Incompatible capabilities.' });
      continue;
    }

    const provider = state.providers.find((p) => p.id === model.providerId);
    if (!provider || !provider.enabled) {
      rejectedReasons.push({ modelId: model.id, reason: 'Parent provider is disabled.' });
      continue;
    }

    // Pool-managed providers are credentialed through the credential pool;
    // resolveProviderApiKey only sees stored/env keys, so accept an enabled
    // pool entry as satisfying the credential requirement (fine-grained
    // eligibility — revoked/cooling/quota — is enforced at selection time).
    const hasPoolCredential = state.credentialPool.some(
      (c) => c.providerId === provider.id && c.enabled
    );
    if (provider.requiresApiKey && !resolveProviderApiKey(state, provider) && !hasPoolCredential) {
      rejectedReasons.push({ modelId: model.id, reason: `Provider ${provider.name} is missing credentials.` });
      continue;
    }

    if (isCircuitOpen(state, provider.id)) {
      rejectedReasons.push({ modelId: model.id, reason: `Circuit breaker is OPEN for ${provider.name}.` });
      continue;
    }

    eligible.push({
      model,
      provider,
      reason: isDirectExact
        ? `Direct match for ${rawReqModel}`
        : resolvedAlias
          ? `Selected via ${resolvedAlias} (${model.classification})`
          : `Compatible fallback (${model.classification})`,
    });
  }

  // Respect exact alias binding order first, otherwise sort by policy priority order
  if (resolvedAlias) {
    const boundIds = policy.aliasBindings[resolvedAlias] || [];
    eligible.sort((a, b) => {
      const tierA = getTierRank(a.model, state);
      const tierB = getTierRank(b.model, state);
      if (policy.mode === 'free_first' || policy.mode === 'local_first') {
        // Explicit paid gate already handled; prefer bound priority inside free/local tiers
        const idxA = boundIds.indexOf(a.model.id);
        const idxB = boundIds.indexOf(b.model.id);
        if (tierA !== tierB && (tierA <= 2 || tierB <= 2)) {
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          return tierA - tierB;
        }
        if (idxA !== -1 && idxB === -1) return -1;
        if (idxA === -1 && idxB !== -1) return 1;
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      }
      return a.provider.priority - b.provider.priority || a.model.priority - b.model.priority;
    });
  }

  let diagnosticCategory: DiagnosticCategory = 'none';
  if (eligible.length === 0) {
    if (rejectedReasons.some((r) => r.reason.includes('tool calling') || r.reason.includes('vision') || r.reason.includes('context'))) {
      diagnosticCategory = 'capability_filtering';
    } else if (rejectedReasons.some((r) => r.reason.includes('missing credentials'))) {
      diagnosticCategory = 'provider_credentials';
    } else if (rejectedReasons.some((r) => r.reason.includes('Circuit breaker'))) {
      diagnosticCategory = 'provider_availability';
    } else if (rejectedReasons.some((r) => r.reason.includes('Paid model blocked'))) {
      diagnosticCategory = 'provider_quota';
    } else {
      diagnosticCategory = 'provider_availability';
    }
  }

  return {
    candidates: eligible,
    resolvedAlias,
    rejectedReasons,
    diagnosticCategory,
  };
}

export function computeBackoffMs(attempt: number): number {
  const base = 250 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 150);
  return Math.min(2500, base + jitter);
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export { normalizeProviderError };
