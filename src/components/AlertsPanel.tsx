import React, { useCallback, useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { apiFetch } from '../api';

// Admin alert status: rules, persisted history, current conditions, channels.
// Every control here calls a real endpoint (GET /admin/alerts, POST /admin/alerts/evaluate).
// Rule editing is API-only (PUT /admin/alerts/rules) and is documented as such.

type Severity = 'info' | 'warning' | 'critical';

export interface AlertRule { enabled: boolean; threshold: number; windowMinutes: number; severity: Severity }
export interface AlertEvent {
  id: string;
  category: string;
  severity: Severity;
  title: string;
  detail: string;
  status: 'firing' | 'resolved';
  openedAt: string;
  lastSeenAt: string;
  occurrences: number;
}
export interface AlertsPayload {
  rules: Record<string, AlertRule>;
  events: AlertEvent[];
  firing: number;
  currentConditions: { category: string; severity: Severity; title: string; detail: string }[];
  lastEvaluatedAt: string | null;
  channels: { name: string; configured: boolean }[];
  evaluationIntervalSeconds: number;
  note: string;
}
export interface EvaluationSummary {
  evaluatedAt: string;
  conditions: number;
  opened: number;
  reminded: number;
  resolved: number;
  deliveries: number;
  failedDeliveries: number;
  firing: number;
}

const SEVERITY_CLASS: Record<Severity, string> = {
  info: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  critical: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
};

const btn =
  'rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed';

function formatTime(iso: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function AlertsPanel({ isAdmin, onRequireAdmin }: { isAdmin: boolean; onRequireAdmin: () => void }) {
  const [data, setData] = useState<AlertsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [summary, setSummary] = useState<EvaluationSummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiFetch<AlertsPayload>('/admin/alerts', { requireAdmin: true });
      setData(payload);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void load();
    else {
      setData(null);
      setError(null);
    }
  }, [isAdmin, load]);

  async function evaluateNow() {
    setEvaluating(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ summary: EvaluationSummary }>('/admin/alerts/evaluate', {
        method: 'POST',
        requireAdmin: true,
        body: '{}',
      });
      setSummary(res.summary);
      await load();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setEvaluating(false);
    }
  }

  return (
    <section
      aria-labelledby="alerts-panel-title"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 sm:col-span-2"
    >
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <BellRing className="h-4 w-4 text-slate-500" />
          <h3 id="alerts-panel-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Alerts
          </h3>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <button type="button" className={btn} onClick={() => void load()} disabled={loading || evaluating}>
              Refresh
            </button>
            <button type="button" className={btn} onClick={() => void evaluateNow()} disabled={evaluating || loading}>
              {evaluating ? 'Evaluating…' : 'Evaluate now'}
            </button>
          </div>
        )}
      </div>

      {!isAdmin && (
        <div className="text-xs text-slate-600 dark:text-slate-400">
          <p className="mb-2">Admin sign-in is required to view alert history and conditions.</p>
          <button type="button" className={btn} onClick={onRequireAdmin}>
            Sign in as admin
          </button>
        </div>
      )}

      {isAdmin && loading && !data && <p role="status" className="text-xs text-slate-500">Loading alerts…</p>}

      {isAdmin && error && (
        <div role="alert" className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          Could not load alerts: {error}
        </div>
      )}

      {isAdmin && actionError && (
        <div role="alert" className="mb-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          Evaluation failed: {actionError}
        </div>
      )}

      {summary && (
        <p role="status" className="mb-3 text-xs text-slate-600 dark:text-slate-400">
          Evaluated {formatTime(summary.evaluatedAt)}: {summary.conditions} active condition(s), {summary.opened} opened,{' '}
          {summary.resolved} resolved, {summary.failedDeliveries} failed notification(s).
        </p>
      )}

      {isAdmin && data && (
        <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
          <dl className="grid sm:grid-cols-3 gap-2">
            <div><dt className="text-slate-500">Firing now</dt><dd className="font-semibold">{data.firing}</dd></div>
            <div><dt className="text-slate-500">Last evaluated</dt><dd>{formatTime(data.lastEvaluatedAt)}</dd></div>
            <div>
              <dt className="text-slate-500">Notification channel</dt>
              <dd>
                {data.channels.length > 0
                  ? data.channels.map((c) => c.name).join(', ')
                  : 'None configured (alerts are recorded in history and the audit log)'}
              </dd>
            </div>
          </dl>

          <div>
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Active conditions</h4>
            {data.currentConditions.length === 0 ? (
              <p className="text-slate-500">No active alert conditions.</p>
            ) : (
              <ul className="space-y-1.5">
                {data.currentConditions.map((c, i) => (
                  <li key={`${c.category}-${i}`} className="flex items-start gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEVERITY_CLASS[c.severity]}`}>{c.severity}</span>
                    <span><strong>{c.title}:</strong> {c.detail}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">History</h4>
            {data.events.length === 0 ? (
              <p className="text-slate-500">No alert events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="text-slate-500">
                    <tr><th className="py-1 pr-3">Status</th><th className="py-1 pr-3">Severity</th><th className="py-1 pr-3">Alert</th><th className="py-1 pr-3">Opened</th><th className="py-1">Occurrences</th></tr>
                  </thead>
                  <tbody>
                    {data.events.slice(0, 50).map((e) => (
                      <tr key={e.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="py-1 pr-3">{e.status}</td>
                        <td className="py-1 pr-3"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEVERITY_CLASS[e.severity]}`}>{e.severity}</span></td>
                        <td className="py-1 pr-3">{e.title}</td>
                        <td className="py-1 pr-3">{formatTime(e.openedAt)}</td>
                        <td className="py-1">{e.occurrences}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Rules</h4>
            <table className="w-full text-left">
              <thead className="text-slate-500">
                <tr><th className="py-1 pr-3">Category</th><th className="py-1 pr-3">Enabled</th><th className="py-1 pr-3">Threshold</th><th className="py-1 pr-3">Window (min)</th><th className="py-1">Severity</th></tr>
              </thead>
              <tbody>
                {Object.entries(data.rules).map(([name, r]) => (
                  <tr key={name} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1 pr-3 font-mono">{name}</td>
                    <td className="py-1 pr-3">{r.enabled ? 'yes' : 'no'}</td>
                    <td className="py-1 pr-3">{r.threshold}</td>
                    <td className="py-1 pr-3">{r.windowMinutes}</td>
                    <td className="py-1">{r.severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-500">
              Rules are changed through the admin API (PUT /admin/alerts/rules). Evaluation runs every{' '}
              {data.evaluationIntervalSeconds > 0 ? `${data.evaluationIntervalSeconds} s` : 'on demand only'}.
              {' '}{data.note}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
