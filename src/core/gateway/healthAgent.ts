/**
 * Health agent — the "agentic" half of the automated rotation loop.
 *
 * On each sweep it:
 *  1. selects the accounts and keyless free endpoints that are due for a check
 *     (never-yet-verified, stale, degraded, or cooling down with an expired
 *     cooldown), oldest-first so the loop rotates through the fleet;
 *  2. probes them for real (real `GET /models`-class request through the pinned
 *     SSRF-safe transport; no fabricated status);
 *  3. classifies every result with rotationPolicy and derives an explicit,
 *     explainable decision (keep / recover / cool_down / require_reauth /
 *     quarantine / recheck);
 *  4. applies the decision and records a rotation event with its rationale,
 *     confidence and reason code.
 *
 * The probe functions are injectable so contract tests can exercise every
 * decision path without a network, and so operators can substitute a probe
 * implementation in a future multi-node deployment.
 */
import type {
  AccountHealthStatus,
  FreeEndpointHealth,
  HealthAction,
  ProviderAccount,
  ProviderRegistryEntry,
  RotationEventRecord,
  RotationReasonCode,
  RotationSweepSummary
} from "../../types";
import {
  appendRotationEvent,
  applyAccountHealthDecision,
  loadGatewayStore,
  recordFreeEndpointHealth,
  recordRotationSweep,
  redactSecretsInText
} from "./gatewayStore";
import { getProviderRegistry } from "./providerRegistry";
import {
  classifyUpstreamOutcome,
  evaluateAccountHealth,
  type ClassifiedOutcome,
  type HealthDecision
} from "./rotationPolicy";
import {
  assertSafeUpstream,
  gatewayOutboundAllowPrivate,
  isSafeUpstreamUrl,
  verifyAccountConnection
} from "./gatewayEngine";
import { outboundFetch } from "../security/outboundTransport";
import { OUTBOUND_LIMITS } from "../security/securityPolicy";

export interface HealthProbeResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  error?: string;
  retryAfterMs?: number;
  modelCount?: number;
  discoveredModels?: string[];
}

export interface FreeEndpointTarget {
  providerId: string;
  name: string;
  category: string;
  modelsEndpoint: string;
  allowPrivate: boolean;
}

export interface AccountSweepFinding {
  accountId: string;
  provider: string;
  label: string;
  action: HealthAction;
  reasonCode: RotationReasonCode;
  previousHealthStatus: AccountHealthStatus;
  healthStatus: AccountHealthStatus;
  confidence: number;
  rationale: string;
  latencyMs: number;
  statusCode?: number;
  cooldownUntil?: number;
  detail?: string;
}

export interface EndpointSweepFinding {
  providerId: string;
  name: string;
  status: AccountHealthStatus;
  reasonCode: RotationReasonCode;
  latencyMs?: number;
  modelCount?: number;
  detail?: string;
  changed: boolean;
}

export interface HealthSweepReport {
  source: RotationEventRecord["source"];
  summary: RotationSweepSummary;
  accounts: AccountSweepFinding[];
  endpoints: EndpointSweepFinding[];
}

export interface HealthSweepOptions {
  now?: () => number;
  staleMs?: number;
  maxAccounts?: number;
  maxEndpoints?: number;
  concurrency?: number;
  /** Probe accounts already flagged needs_reauth (manual sweeps only). */
  includeNeedsReauth?: boolean;
  /** Restrict the sweep to these account ids (manual/diagnostic). */
  accountIds?: string[];
  /** Set false to skip keyless endpoint probes. */
  includeEndpoints?: boolean;
  source?: RotationEventRecord["source"];
  probeAccount?: (accountId: string) => Promise<HealthProbeResult>;
  probeEndpoint?: (target: FreeEndpointTarget) => Promise<HealthProbeResult>;
}

const DEFAULT_STALE_MS = 5 * 60_000;
const DEFAULT_MAX_ACCOUNTS = 25;
const DEFAULT_MAX_ENDPOINTS = 10;
const DEFAULT_CONCURRENCY = 3;
const ENDPOINT_PROBE_MAX_BYTES = 512 * 1024;

let lastReport: HealthSweepReport | undefined;

export function getLastHealthSweepReport(): HealthSweepReport | undefined {
  return lastReport;
}

/** Bounded worker pool; preserves input order in the output. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  const size = Math.max(1, Math.min(Math.floor(limit) || 1, items.length || 1));
  let cursor = 0;

  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      out[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return out;
}

function parseModelCount(raw: string): number | undefined {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.data)) return parsed.data.length;
    if (Array.isArray(parsed?.models)) return parsed.models.length;
    if (Array.isArray(parsed)) return parsed.length;
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Default keyless endpoint probe. Uses the pinned outbound transport and the
 * same private-space policy as dispatch, so a local Ollama/vLLM endpoint is
 * reachable while a metadata address never is.
 */
export async function defaultProbeFreeEndpoint(target: FreeEndpointTarget): Promise<HealthProbeResult> {
  const start = Date.now();
  if (!isSafeUpstreamUrl(target.modelsEndpoint, target.allowPrivate)) {
    return { ok: false, statusCode: 0, latencyMs: 0, error: "Blocked unsafe endpoint URL." };
  }
  const unsafe = await assertSafeUpstream(target.modelsEndpoint, target.allowPrivate);
  if (unsafe) {
    return {
      ok: false,
      statusCode: 0,
      latencyMs: Date.now() - start,
      error: `Blocked endpoint target: ${unsafe}`
    };
  }

  try {
    const res = await outboundFetch(target.modelsEndpoint, {
      allowPrivate: target.allowPrivate,
      allowHttp: true,
      timeoutMs: OUTBOUND_LIMITS.proxyProbeTimeoutMs,
      maxBytes: ENDPOINT_PROBE_MAX_BYTES
    });
    const text = await res.text();
    const retryAfterMs = (() => {
      const header = res.headers.get("retry-after");
      if (!header) return undefined;
      const classified = classifyUpstreamOutcome({
        statusCode: res.status,
        errorMessage: text,
        retryAfterHeader: header
      });
      return classified.retryAfterMs;
    })();

    return {
      ok: res.ok,
      statusCode: res.status,
      latencyMs: Date.now() - start,
      error: res.ok ? undefined : redactSecretsInText(`HTTP ${res.status}: ${text.slice(0, 160)}`),
      retryAfterMs,
      modelCount: parseModelCount(text)
    };
  } catch (err: any) {
    return {
      ok: false,
      statusCode: 0,
      latencyMs: Date.now() - start,
      error: redactSecretsInText(err?.message || "Endpoint probe failed")
    };
  }
}

/**
 * Keyless free endpoints are local/self-hosted model servers registered without
 * an account row. Endpoints that already have an account are covered by the
 * account probe (which sends the stored credential).
 */
export function selectKeylessFreeEndpoints(
  registry: ProviderRegistryEntry[],
  accounts: ProviderAccount[],
  limit: number
): FreeEndpointTarget[] {
  const providersWithAccounts = new Set(
    accounts.filter((a) => a.isActive).map((a) => String(a.provider).toLowerCase())
  );
  const previous = loadGatewayStore().rotation.endpointHealth;

  const candidates: FreeEndpointTarget[] = [];
  for (const provider of registry) {
    if (!provider.isEnabled) continue;
    if (!provider.authMethods.includes("keyless")) continue;
    if (providersWithAccounts.has(provider.id.toLowerCase())) continue;
    // Only endpoints the outbound policy is willing to reach without an
    // explicit operator baseUrl: the registered local/self-hosted servers.
    if (!gatewayOutboundAllowPrivate(provider.id)) continue;
    candidates.push({
      providerId: provider.id,
      name: provider.name,
      category: provider.category,
      modelsEndpoint: provider.modelsEndpoint,
      allowPrivate: true
    });
  }

  // Rotate by staleness: never-checked first, then oldest check.
  candidates.sort((a, b) => {
    const ta = previous[a.providerId]?.lastCheckedAt ? Date.parse(previous[a.providerId].lastCheckedAt) : 0;
    const tb = previous[b.providerId]?.lastCheckedAt ? Date.parse(previous[b.providerId].lastCheckedAt) : 0;
    return ta - tb || a.providerId.localeCompare(b.providerId);
  });

  return candidates.slice(0, Math.max(0, limit));
}

function defaultProbeAccount(accountId: string): Promise<HealthProbeResult> {
  // Scheduled sweeps are not operator actions: record their decisions as
  // rotation events (source: "scheduled_sweep"), not as admin audit entries.
  return verifyAccountConnection(accountId, { audit: false }).then((res) => ({
    ok: res.ok,
    statusCode: res.statusCode,
    latencyMs: res.latencyMs,
    error: res.error,
    retryAfterMs: res.retryAfterMs,
    discoveredModels: res.discoveredModels
  }));
}

function endpointStatusFor(
  outcome: ClassifiedOutcome,
  probe: HealthProbeResult
): { status: AccountHealthStatus; detail: string } {
  if (probe.ok) {
    return {
      status: "healthy",
      detail: `Endpoint reachable${probe.modelCount !== undefined ? ` (${probe.modelCount} models advertised)` : ""}.`
    };
  }
  if (outcome.requiresReauth) {
    return {
      status: "unverified",
      detail: "Endpoint reachable but requires credentials; register an account to use it."
    };
  }
  if (outcome.reasonCode === "rate_limited" || outcome.quotaExhausted) {
    return { status: "degraded", detail: probe.error || "Endpoint is rate limited." };
  }
  if (outcome.reasonCode === "model_unavailable") {
    return {
      status: "unverified",
      detail: probe.error || "Models endpoint returned 404; verify the configured path."
    };
  }
  return { status: "unhealthy", detail: probe.error || "Endpoint probe failed." };
}

function shouldEmitEndpointEvent(
  previous: FreeEndpointHealth | undefined,
  nextStatus: AccountHealthStatus
): boolean {
  if (!previous) return true;
  return previous.status !== nextStatus;
}

/**
 * Runs one health sweep. Idempotent in the sense that re-running it is safe:
 * no request usage is recorded, and only changed health states produce events.
 */
export async function runHealthSweep(options: HealthSweepOptions = {}): Promise<HealthSweepReport> {
  const now = options.now ?? (() => Date.now());
  const startedMs = now();
  const startedAt = new Date(startedMs).toISOString();
  const staleMs = Math.max(15_000, options.staleMs ?? DEFAULT_STALE_MS);
  const concurrency = Math.max(1, Math.min(10, options.concurrency ?? DEFAULT_CONCURRENCY));
  const source = options.source ?? "scheduled_sweep";
  const probeAccount = options.probeAccount ?? defaultProbeAccount;
  const probeEndpoint = options.probeEndpoint ?? defaultProbeFreeEndpoint;

  const store = loadGatewayStore();
  const registry = getProviderRegistry();
  const disabledProviders = new Set(registry.filter((p) => !p.isEnabled).map((p) => p.id.toLowerCase()));

  const requestedIds = options.accountIds ? new Set(options.accountIds) : undefined;
  const considered = store.accounts.filter((a) => {
    if (requestedIds && !requestedIds.has(a.id)) return false;
    if (!a.isActive) return false;
    if (disabledProviders.has(String(a.provider).toLowerCase())) return false;
    if (a.needsReauth || a.healthStatus === "needs_reauth") {
      return options.includeNeedsReauth === true;
    }
    // An active cooldown is authoritative: do not probe before it expires.
    if (a.cooldownUntil && a.cooldownUntil > startedMs) return false;
    return true;
  });

  const isDue = (a: ProviderAccount): boolean => {
    if (!a.lastVerifiedAt) return true;
    const verifiedAt = Date.parse(a.lastVerifiedAt);
    if (Number.isNaN(verifiedAt)) return true;
    if (startedMs - verifiedAt >= staleMs) return true;
    if (a.healthStatus && a.healthStatus !== "healthy") return true;
    if (a.cooldownUntil && a.cooldownUntil <= startedMs) return true;
    return false;
  };

  const due = considered
    .filter(isDue)
    .sort((a, b) => {
      const ta = a.lastVerifiedAt ? Date.parse(a.lastVerifiedAt) : 0;
      const tb = b.lastVerifiedAt ? Date.parse(b.lastVerifiedAt) : 0;
      return ta - tb || a.priority - b.priority || a.id.localeCompare(b.id);
    })
    .slice(0, Math.max(0, options.maxAccounts ?? DEFAULT_MAX_ACCOUNTS));

  const accounts: AccountSweepFinding[] = [];
  const errors: string[] = [];
  let accountsRecovered = 0;
  let accountsCooledDown = 0;
  let accountsRequiringReauth = 0;
  let accountsUnchanged = 0;
  let probesFailed = 0;

  await mapWithConcurrency(due, concurrency, async (account) => {
    const previousHealth: AccountHealthStatus = account.healthStatus ?? "unverified";
    let probe: HealthProbeResult;
    try {
      probe = await probeAccount(account.id);
    } catch (err: any) {
      probe = {
        ok: false,
        statusCode: 0,
        latencyMs: 0,
        error: redactSecretsInText(err?.message || "Probe threw")
      };
    }

    if (!probe.ok) probesFailed += 1;

    const classified = classifyUpstreamOutcome({
      statusCode: probe.statusCode,
      errorMessage: probe.error,
      networkFailure: !probe.statusCode
    });
    if (probe.retryAfterMs !== undefined) classified.retryAfterMs = probe.retryAfterMs;

    const decision: HealthDecision = evaluateAccountHealth({
      account: {
        ...account,
        healthStatus: previousHealth
      },
      outcome: classified,
      now: startedMs,
      failureStreak: (account.consecutiveErrors ?? 0) + 1,
      // A scheduled probe failing is a stronger signal than one failed request.
      failureThreshold: 1,
      staleMs
    });

    const baseDetail = probe.error ? redactSecretsInText(probe.error) : undefined;
    let effectiveHealth: AccountHealthStatus = decision.healthStatus;
    let effectiveAction: HealthAction = decision.action;

    if (probe.ok) {
      if (decision.action === "recover") {
        accountsRecovered += 1;
        await applyAccountHealthDecision({
          accountId: account.id,
          healthStatus: "healthy",
          needsReauth: false,
          clearCooldown: true,
          resetConsecutiveErrors: true,
          lastProbeLatencyMs: probe.latencyMs,
          action: "recover",
          reasonCode: "success",
          confidence: decision.confidence,
          rationale: decision.rationale,
          source
        });
      } else {
        accountsUnchanged += 1;
      }
      if (decision.action === "keep" || decision.action === "recover") {
        effectiveHealth = "healthy";
      }
    } else if (!classified.accountFault) {
      // Request-scoped failure: restore the pre-probe health so a wrong /models
      // path can never quarantine a credential.
      effectiveHealth = previousHealth;
      effectiveAction = "keep";
      accountsUnchanged += 1;
      await applyAccountHealthDecision({
        accountId: account.id,
        healthStatus: previousHealth,
        lastError: baseDetail,
        lastProbeLatencyMs: probe.latencyMs,
        action: "keep",
        reasonCode: decision.reasonCode,
        confidence: decision.confidence,
        rationale: decision.rationale,
        detail: baseDetail,
        source,
        emitEvent: false
      });
    } else {
      switch (decision.action) {
        case "require_reauth":
          accountsRequiringReauth += 1;
          await applyAccountHealthDecision({
            accountId: account.id,
            healthStatus: "needs_reauth",
            needsReauth: true,
            clearCooldown: true,
            lastError: baseDetail,
            lastProbeLatencyMs: probe.latencyMs,
            action: "require_reauth",
            reasonCode: decision.reasonCode,
            confidence: decision.confidence,
            rationale: decision.rationale,
            detail: baseDetail,
            source
          });
          break;
        case "cool_down":
        case "quarantine":
          accountsCooledDown += 1;
          await applyAccountHealthDecision({
            accountId: account.id,
            healthStatus: decision.healthStatus,
            cooldownUntil: decision.cooldownUntil,
            lastError: baseDetail,
            lastProbeLatencyMs: probe.latencyMs,
            action: decision.action,
            reasonCode: decision.reasonCode,
            confidence: decision.confidence,
            rationale: decision.rationale,
            detail: baseDetail,
            source
          });
          break;
        default:
          accountsUnchanged += 1;
          await applyAccountHealthDecision({
            accountId: account.id,
            healthStatus: decision.healthStatus,
            lastError: baseDetail,
            lastProbeLatencyMs: probe.latencyMs,
            action: decision.action,
            reasonCode: decision.reasonCode,
            confidence: decision.confidence,
            rationale: decision.rationale,
            detail: baseDetail,
            source
          });
      }
    }

    accounts.push({
      accountId: account.id,
      provider: String(account.provider),
      label: account.label,
      action: effectiveAction,
      reasonCode: decision.reasonCode,
      previousHealthStatus: previousHealth,
      healthStatus: effectiveHealth,
      confidence: decision.confidence,
      rationale: decision.rationale,
      latencyMs: probe.latencyMs,
      statusCode: probe.statusCode,
      cooldownUntil: decision.cooldownUntil,
      detail: baseDetail
    });
  });

  accounts.sort((a, b) => a.accountId.localeCompare(b.accountId));

  const endpoints: EndpointSweepFinding[] = [];
  let endpointsHealthy = 0;
  let endpointsUnreachable = 0;

  if (options.includeEndpoints !== false) {
    const targets = selectKeylessFreeEndpoints(
      registry,
      store.accounts,
      Math.max(0, options.maxEndpoints ?? DEFAULT_MAX_ENDPOINTS)
    );
    const previousHealth = store.rotation.endpointHealth;

    await mapWithConcurrency(targets, concurrency, async (target) => {
      let probe: HealthProbeResult;
      try {
        probe = await probeEndpoint(target);
      } catch (err: any) {
        probe = {
          ok: false,
          statusCode: 0,
          latencyMs: 0,
          error: redactSecretsInText(err?.message || "Endpoint probe threw")
        };
      }

      const classified = classifyUpstreamOutcome({
        statusCode: probe.statusCode,
        errorMessage: probe.error,
        networkFailure: !probe.statusCode
      });
      const mapped = endpointStatusFor(classified, probe);
      const health: FreeEndpointHealth = {
        providerId: target.providerId,
        name: target.name,
        category: target.category,
        status: mapped.status,
        reasonCode: probe.ok ? "success" : classified.reasonCode,
        lastCheckedAt: new Date(now()).toISOString(),
        latencyMs: probe.latencyMs,
        modelCount: probe.modelCount,
        detail: redactSecretsInText(mapped.detail).slice(0, 300)
      };

      const changed = shouldEmitEndpointEvent(previousHealth[target.providerId], mapped.status);
      await recordFreeEndpointHealth(health);
      if (changed) {
        await applyEndpointEvent(health, source);
      }

      if (mapped.status === "healthy") endpointsHealthy += 1;
      if (mapped.status === "unhealthy") endpointsUnreachable += 1;

      endpoints.push({
        providerId: target.providerId,
        name: target.name,
        status: mapped.status,
        reasonCode: health.reasonCode,
        latencyMs: probe.latencyMs,
        modelCount: probe.modelCount,
        detail: mapped.detail,
        changed
      });
    });
  }

  endpoints.sort((a, b) => a.providerId.localeCompare(b.providerId));
  const finishedMs = now();
  const summary: RotationSweepSummary = {
    startedAt,
    finishedAt: new Date(finishedMs).toISOString(),
    durationMs: Math.max(0, finishedMs - startedMs),
    accountsConsidered: considered.length,
    accountsChecked: accounts.length,
    accountsRecovered,
    accountsCooledDown,
    accountsRequiringReauth,
    accountsUnchanged,
    endpointsChecked: endpoints.length,
    endpointsHealthy,
    endpointsUnreachable,
    probesFailed,
    errors
  };

  await recordRotationSweep(summary);

  const report: HealthSweepReport = { source, summary, accounts, endpoints };
  lastReport = report;
  return report;
}

/** Endpoint events are provider-scoped: no accountId is fabricated for them. */
async function applyEndpointEvent(
  health: FreeEndpointHealth,
  source: RotationEventRecord["source"]
): Promise<void> {
  const action: HealthAction =
    health.status === "healthy" ? "keep" : health.status === "degraded" ? "cool_down" : "quarantine";
  await appendRotationEvent({
    provider: health.providerId,
    accountLabel: `${health.name} (keyless endpoint)`,
    action,
    reasonCode: health.reasonCode,
    healthStatus: health.status,
    confidence: health.status === "healthy" ? 0.9 : 0.7,
    rationale:
      health.status === "healthy"
        ? "Keyless free endpoint responded successfully."
        : "Keyless free endpoint is not serving model metadata; it is excluded from routing until it recovers.",
    detail: health.detail,
    source
  });
}

/** Test helper: clears the in-memory last report. */
export function resetHealthAgentState(): void {
  lastReport = undefined;
}
