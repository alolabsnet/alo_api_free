/**
 * Alert runner: reconciles evaluated conditions with persisted alert history,
 * de-duplicates repeats, applies a re-notification cooldown, and delivers
 * notifications through pluggable channels.
 *
 * Delivery abstraction
 * - AlertChannel is the only delivery interface. The audit log is always the
 *   durable history (appendAudit); channels are external notifications.
 * - Built-in channel: generic HTTPS webhook (ALO_ALERT_WEBHOOK_URL). It uses the
 *   SSRF-safe fetchWithTimeout, requires https, and sends no secrets. Chat-ops
 *   or paid pagers can be added as further channels without touching the engine.
 * - No paid alerting vendor is integrated (requires owner approval).
 */
import type { AlertCategory, AlertEventRecord, AlertSeverity, GatewayDatabaseState } from './types.ts';
import { appendAudit, saveState } from './store.ts';
import { fetchWithTimeout } from './httpClient.ts';
import { evaluateAlertConditions, type AlertCondition } from './alertRules.ts';

export const RENOTIFY_COOLDOWN_MS = 30 * 60 * 1000;
export const MAX_ALERT_EVENTS = 200;

export interface AlertNotification {
  id: string;
  kind: 'opened' | 'reminder' | 'resolved';
  category: AlertCategory;
  severity: AlertSeverity;
  title: string;
  detail: string;
  fingerprint: string;
  timestamp: string;
}

export interface AlertChannel {
  name: string;
  send(notification: AlertNotification): Promise<{ ok: true } | { ok: false; error: string }>;
}

export function createWebhookChannel(url: string): AlertChannel | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  return {
    name: 'webhook',
    async send(notification) {
      try {
        const resp = await fetchWithTimeout(parsed.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'alo-ai-alerts/1' },
          body: JSON.stringify({ source: 'alo-ai', ...notification }),
          timeoutMs: 5_000,
          allowPrivateHosts: false,
        });
        if (!resp.ok) return { ok: false as const, error: `webhook returned HTTP ${resp.status}` };
        return { ok: true as const };
      } catch (err) {
        return { ok: false as const, error: sanitize((err as Error).message || 'delivery failed') };
      }
    },
  };
}

/** Channels configured from the environment. Secrets are never returned to the UI. */
export function channelsFromEnv(env: NodeJS.ProcessEnv = process.env): AlertChannel[] {
  const channels: AlertChannel[] = [];
  const webhook = env.ALO_ALERT_WEBHOOK_URL?.trim();
  if (webhook) {
    const ch = createWebhookChannel(webhook);
    if (ch) channels.push(ch);
  }
  return channels;
}

function sanitize(message: string): string {
  return message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 160);
}

export interface AlertRunSummary {
  evaluatedAt: string;
  conditions: number;
  opened: number;
  reminded: number;
  resolved: number;
  deliveries: number;
  failedDeliveries: number;
  firing: number;
}

async function deliver(
  event: AlertEventRecord,
  notification: AlertNotification,
  channels: AlertChannel[],
): Promise<{ delivered: number; failed: number }> {
  let delivered = 0;
  let failed = 0;
  for (const channel of channels) {
    let result: { ok: boolean; error: string | null };
    try {
      const r = await channel.send(notification);
      result = r.ok === true ? { ok: true, error: null } : { ok: false, error: r.error };
    } catch (err) {
      result = { ok: false, error: sanitize((err as Error).message || 'delivery threw') };
    }
    event.deliveries.push({ channel: channel.name, ok: result.ok, at: new Date().toISOString(), error: result.error });
    if (result.ok) delivered += 1; else failed += 1;
  }
  if (event.deliveries.length > 20) event.deliveries.splice(0, event.deliveries.length - 20);
  return { delivered, failed };
}

/**
 * Reconcile conditions with stored events and notify. Persists the state.
 * Repeats of a firing condition update occurrences and only re-notify after the cooldown.
 */
export async function runAlertEvaluation(
  state: GatewayDatabaseState,
  options: { now?: number; channels?: AlertChannel[] } = {},
): Promise<{ summary: AlertRunSummary; conditions: AlertCondition[] }> {
  const now = options.now ?? Date.now();
  const nowIso = new Date(now).toISOString();
  const channels = options.channels ?? [];
  const conditions = evaluateAlertConditions(state, state.alertRules, now);
  const activeFingerprints = new Set(conditions.map((c) => c.fingerprint));

  const summary: AlertRunSummary = {
    evaluatedAt: nowIso, conditions: conditions.length, opened: 0, reminded: 0,
    resolved: 0, deliveries: 0, failedDeliveries: 0, firing: 0,
  };

  const pending: Array<{ event: AlertEventRecord; notification: AlertNotification }> = [];

  for (const cond of conditions) {
    const existing = state.alertEvents.find((e) => e.status === 'firing' && e.fingerprint === cond.fingerprint);
    if (existing) {
      existing.occurrences += 1;
      existing.lastSeenAt = nowIso;
      existing.detail = cond.detail;
      const due = !existing.lastNotifiedAt || now - new Date(existing.lastNotifiedAt).getTime() >= RENOTIFY_COOLDOWN_MS;
      if (due) {
        existing.lastNotifiedAt = nowIso;
        summary.reminded += 1;
        pending.push({ event: existing, notification: toNotification(existing, 'reminder', nowIso) });
      }
      continue;
    }
    const event: AlertEventRecord = {
      id: `alert_${Math.random().toString(36).slice(2, 10)}${now.toString(36)}`,
      category: cond.category,
      severity: cond.severity,
      fingerprint: cond.fingerprint,
      title: cond.title,
      detail: cond.detail,
      status: 'firing',
      openedAt: nowIso,
      lastSeenAt: nowIso,
      lastNotifiedAt: nowIso,
      resolvedAt: null,
      occurrences: 1,
      deliveries: [],
    };
    state.alertEvents.unshift(event);
    summary.opened += 1;
    appendAudit(state, 'system:alerts', 'alert_opened', cond.fingerprint, `${cond.severity}: ${cond.title}`);
    pending.push({ event, notification: toNotification(event, 'opened', nowIso) });
  }

  for (const event of state.alertEvents) {
    if (event.status !== 'firing' || activeFingerprints.has(event.fingerprint)) continue;
    event.status = 'resolved';
    event.resolvedAt = nowIso;
    summary.resolved += 1;
    appendAudit(state, 'system:alerts', 'alert_resolved', event.fingerprint, event.title);
    pending.push({ event, notification: toNotification(event, 'resolved', nowIso) });
  }

  // Trim history without ever dropping a firing alert.
  if (state.alertEvents.length > MAX_ALERT_EVENTS) {
    const firing = state.alertEvents.filter((e) => e.status === 'firing');
    const resolved = state.alertEvents.filter((e) => e.status === 'resolved');
    state.alertEvents = [...firing, ...resolved.slice(0, Math.max(0, MAX_ALERT_EVENTS - firing.length))];
  }

  for (const item of pending) {
    if (channels.length === 0) break;
    const { delivered, failed } = await deliver(item.event, item.notification, channels);
    summary.deliveries += delivered + failed;
    summary.failedDeliveries += failed;
  }

  summary.firing = state.alertEvents.filter((e) => e.status === 'firing').length;
  state.alertLastEvaluatedAt = nowIso;
  saveState(state);
  return { summary, conditions };
}

function toNotification(event: AlertEventRecord, kind: AlertNotification['kind'], timestamp: string): AlertNotification {
  return {
    id: event.id,
    kind,
    category: event.category,
    severity: event.severity,
    title: event.title,
    detail: event.detail,
    fingerprint: event.fingerprint,
    timestamp,
  };
}
