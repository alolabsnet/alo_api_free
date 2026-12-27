/**
 * Alert rule defaults, validation, and the PURE condition evaluator.
 *
 * No I/O and no store import here, so this module can be imported by the
 * store (for defaults/merging) without an import cycle. The stateful runner
 * (dedupe, persistence, delivery) lives in alerts.ts.
 *
 * Gateway downtime is intentionally NOT evaluated in-process: a process cannot
 * observe its own outage. It is detected by an external uptime probe against
 * GET /health (see docs/operations/ALERTING.md). The category exists so that
 * external probes can be recorded against the same rule set in future.
 */
import { z } from 'zod';
import type {
  AlertCategory,
  AlertRuleRecord,
  AlertSeverity,
  GatewayDatabaseState,
} from './types.ts';
import { countSignals, topSubjectCount } from './signals.ts';

export const ALERT_CATEGORIES: AlertCategory[] = [
  'gateway_downtime',
  'provider_failure',
  'error_rate',
  'latency',
  'rate_limit_abuse',
  'quota_exhaustion',
  'agent_failure',
  'job_failure',
  'storage_failure',
  'security_incident',
];

export const DEFAULT_ALERT_RULES: Record<AlertCategory, AlertRuleRecord> = {
  gateway_downtime: { enabled: true, threshold: 1, windowMinutes: 5, severity: 'critical' },
  provider_failure: { enabled: true, threshold: 1, windowMinutes: 5, severity: 'warning' },
  // threshold = failure ratio (0..1). Requires a minimum sample (see MIN_SAMPLE).
  error_rate: { enabled: true, threshold: 0.2, windowMinutes: 15, severity: 'critical' },
  // threshold = p95 latency in milliseconds.
  latency: { enabled: true, threshold: 15000, windowMinutes: 15, severity: 'warning' },
  // threshold = rate-limit rejections for a single API key within the window.
  rate_limit_abuse: { enabled: true, threshold: 50, windowMinutes: 15, severity: 'warning' },
  quota_exhaustion: { enabled: true, threshold: 1, windowMinutes: 60, severity: 'warning' },
  agent_failure: { enabled: true, threshold: 1, windowMinutes: 60, severity: 'warning' },
  job_failure: { enabled: true, threshold: 1, windowMinutes: 60, severity: 'warning' },
  storage_failure: { enabled: true, threshold: 1, windowMinutes: 60, severity: 'critical' },
  // threshold = failed admin sign-ins within the window (rate-limited sign-ins are counted separately).
  security_incident: { enabled: true, threshold: 20, windowMinutes: 15, severity: 'critical' },
};

/** Minimum requests in window before error-rate or latency rules can fire. */
export const MIN_SAMPLE = 10;

const ruleSchema = z.object({
  enabled: z.boolean(),
  threshold: z.number().finite().min(0).max(1_000_000),
  windowMinutes: z.number().int().min(1).max(7 * 24 * 60),
  severity: z.enum(['info', 'warning', 'critical']),
});

export const alertRulesPatchSchema = z.object(
  Object.fromEntries(ALERT_CATEGORIES.map((c) => [c, ruleSchema.partial()])) as Record<string, z.ZodTypeAny>,
).partial().strict();

/** Validate a partial rule patch. Error-rate threshold must be a ratio; latency/rate thresholds must be non-negative. */
export function validateAlertRulesPatch(input: unknown): {
  ok: true; patch: Partial<Record<AlertCategory, Partial<AlertRuleRecord>>>;
} | { ok: false; message: string } {
  const parsed = alertRulesPatchSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  }
  const patch = parsed.data as Partial<Record<AlertCategory, Partial<AlertRuleRecord>>>;
  if (patch.error_rate?.threshold !== undefined && patch.error_rate.threshold > 1) {
    return { ok: false, message: 'error_rate.threshold is a ratio between 0 and 1.' };
  }
  return { ok: true, patch };
}

/** Merge persisted rules over defaults so newly added categories always exist. */
export function mergeAlertRules(persisted: unknown): Record<AlertCategory, AlertRuleRecord> {
  const merged = { ...DEFAULT_ALERT_RULES };
  if (persisted && typeof persisted === 'object') {
    for (const category of ALERT_CATEGORIES) {
      const candidate = (persisted as Record<string, unknown>)[category];
      const parsed = ruleSchema.safeParse(candidate);
      if (parsed.success) merged[category] = parsed.data;
    }
  }
  return merged;
}

export interface AlertCondition {
  category: AlertCategory;
  fingerprint: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
}

const MINUTE = 60_000;

function p95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

/**
 * Evaluate every enabled rule against current state and bounded signal counters.
 * Pure with respect to its inputs (the signal store is read, never written).
 */
export function evaluateAlertConditions(
  state: GatewayDatabaseState,
  rules: Record<AlertCategory, AlertRuleRecord>,
  now: number = Date.now(),
): AlertCondition[] {
  const out: AlertCondition[] = [];
  const add = (c: AlertCondition) => out.push(c);
  const windowMs = (cat: AlertCategory) => rules[cat].windowMinutes * MINUTE;
  const sinceIso = (cat: AlertCategory) => now - windowMs(cat);

  // Provider failure: offline/degraded providers, or an OPEN circuit breaker.
  if (rules.provider_failure.enabled) {
    const openBreakers = new Set(
      state.circuitBreakers.filter((cb) => cb.state === 'OPEN').map((cb) => cb.providerId),
    );
    const failing = state.providers.filter(
      (p) => p.enabled && (p.healthStatus === 'offline' || p.healthStatus === 'degraded' || openBreakers.has(p.id)),
    );
    if (failing.length >= rules.provider_failure.threshold && failing.length > 0) {
      for (const p of failing) {
        const why = openBreakers.has(p.id) ? 'circuit breaker OPEN' : p.healthStatus;
        add({
          category: 'provider_failure',
          fingerprint: `provider_failure:${p.id}`,
          severity: rules.provider_failure.severity,
          title: `Provider unhealthy: ${p.name}`,
          detail: `${p.name} is ${why}. ${p.healthMessage || ''}`.trim().slice(0, 300),
        });
      }
    }
  }

  // Request-log based rules share one window scan.
  const errorWindow = sinceIso('error_rate');
  const latencyWindow = sinceIso('latency');
  const logsWide = state.requestLogs.filter((l) => {
    const t = new Date(l.timestamp).getTime();
    return t >= Math.min(errorWindow, latencyWindow);
  });

  if (rules.error_rate.enabled) {
    const inWindow = logsWide.filter((l) => new Date(l.timestamp).getTime() >= errorWindow);
    if (inWindow.length >= MIN_SAMPLE) {
      const serverErrors = inWindow.filter((l) => l.httpStatus >= 500 && l.httpStatus !== 503 && l.httpStatus !== 499).length;
      const ratio = serverErrors / inWindow.length;
      if (ratio >= rules.error_rate.threshold) {
        add({
          category: 'error_rate',
          fingerprint: 'error_rate:global',
          severity: rules.error_rate.severity,
          title: 'High server error rate',
          detail: `${serverErrors}/${inWindow.length} requests in the last ${rules.error_rate.windowMinutes} min returned 5xx (threshold ${Math.round(rules.error_rate.threshold * 100)}%).`,
        });
      }
    }
  }

  if (rules.latency.enabled) {
    const inWindow = logsWide.filter((l) => new Date(l.timestamp).getTime() >= latencyWindow && l.latencyMs > 0);
    if (inWindow.length >= MIN_SAMPLE) {
      const value = p95(inWindow.map((l) => l.latencyMs));
      if (value >= rules.latency.threshold) {
        add({
          category: 'latency',
          fingerprint: 'latency:p95',
          severity: rules.latency.severity,
          title: 'High gateway latency',
          detail: `p95 latency ${Math.round(value)} ms over ${inWindow.length} requests in the last ${rules.latency.windowMinutes} min (threshold ${rules.latency.threshold} ms).`,
        });
      }
    }
  }

  if (rules.rate_limit_abuse.enabled) {
    const top = topSubjectCount('rate_limited', windowMs('rate_limit_abuse'), now);
    if (top.count >= rules.rate_limit_abuse.threshold && top.count > 0) {
      add({
        category: 'rate_limit_abuse',
        fingerprint: `rate_limit_abuse:${top.subject}`,
        severity: rules.rate_limit_abuse.severity,
        title: 'Rate-limit abuse suspected',
        detail: `API key ${top.subject} was rate-limited ${top.count} times in the last ${rules.rate_limit_abuse.windowMinutes} min.`,
      });
    }
  }

  if (rules.quota_exhaustion.enabled) {
    const count = countSignals('daily_quota_exhausted', windowMs('quota_exhaustion'), now);
    if (count >= rules.quota_exhaustion.threshold && count > 0) {
      const top = topSubjectCount('daily_quota_exhausted', windowMs('quota_exhaustion'), now);
      add({
        category: 'quota_exhaustion',
        fingerprint: `quota_exhaustion:${top.subject}`,
        severity: rules.quota_exhaustion.severity,
        title: 'Daily token quota exhausted',
        detail: `${count} request(s) rejected for exhausted daily quota in the last ${rules.quota_exhaustion.windowMinutes} min (noisiest key ${top.subject}).`,
      });
    }
  }

  if (rules.agent_failure.enabled) {
    const since = sinceIso('agent_failure');
    const failed = state.agentRuns.filter((r) => r.status === 'failed' && new Date(r.updatedAt).getTime() >= since).length;
    if (failed >= rules.agent_failure.threshold && failed > 0) {
      add({
        category: 'agent_failure',
        fingerprint: 'agent_failure:global',
        severity: rules.agent_failure.severity,
        title: 'Agent run failures',
        detail: `${failed} agent run(s) failed in the last ${rules.agent_failure.windowMinutes} min.`,
      });
    }
  }

  if (rules.job_failure.enabled) {
    const since = sinceIso('job_failure');
    const failed = state.platformJobs.filter((j) => j.status === 'failed' && new Date(j.finishedAt ?? j.createdAt).getTime() >= since).length;
    if (failed >= rules.job_failure.threshold && failed > 0) {
      add({
        category: 'job_failure',
        fingerprint: 'job_failure:global',
        severity: rules.job_failure.severity,
        title: 'Background job failures',
        detail: `${failed} background job(s) failed in the last ${rules.job_failure.windowMinutes} min.`,
      });
    }
  }

  if (rules.storage_failure.enabled) {
    const count = countSignals('storage_failure', windowMs('storage_failure'), now);
    if (count >= rules.storage_failure.threshold && count > 0) {
      add({
        category: 'storage_failure',
        fingerprint: 'storage_failure:state-file',
        severity: rules.storage_failure.severity,
        title: 'State persistence failure',
        detail: `${count} state write(s) failed in the last ${rules.storage_failure.windowMinutes} min. Check disk space and permissions on the data directory.`,
      });
    }
  }

  if (rules.security_incident.enabled) {
    const failedLogins = countSignals('login_failed', windowMs('security_incident'), now);
    const limitedLogins = countSignals('login_rate_limited', windowMs('security_incident'), now);
    if (failedLogins >= rules.security_incident.threshold && failedLogins > 0) {
      const top = topSubjectCount('login_failed', windowMs('security_incident'), now);
      add({
        category: 'security_incident',
        fingerprint: 'security_incident:admin-login',
        severity: rules.security_incident.severity,
        title: 'Admin sign-in failures',
        detail: `${failedLogins} failed admin sign-ins in the last ${rules.security_incident.windowMinutes} min (busiest source ${top.subject}, ${top.count}).`,
      });
    } else if (limitedLogins > 0 && failedLogins + limitedLogins >= rules.security_incident.threshold) {
      add({
        category: 'security_incident',
        fingerprint: 'security_incident:admin-login-throttled',
        severity: rules.security_incident.severity,
        title: 'Admin sign-in throttling active',
        detail: `${limitedLogins} sign-in attempt(s) were throttled in the last ${rules.security_incident.windowMinutes} min.`,
      });
    }
  }

  return out;
}
