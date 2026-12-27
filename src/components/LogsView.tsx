import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Download, Archive, RefreshCw } from 'lucide-react';
import type { RequestLogItem, AuditEventItem, AggregateMetrics } from '../types';
import { apiFetch, formatDiagnosticCategory, formatRelativeTime } from '../api';

interface BackupSnapshotMeta {
  fileName: string;
  bytes: number;
  createdAt: string;
}

interface LogsViewProps {
  logs: RequestLogItem[];
  auditEvents: AuditEventItem[];
  metrics: AggregateMetrics;
  isAdmin: boolean;
  onRequireAdmin: () => void;
}

export function LogsView({ logs, auditEvents, metrics, isAdmin, onRequireAdmin }: LogsViewProps) {
  const [tab, setTab] = useState<'requests' | 'audit' | 'backups'>('requests');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'err'>('all');
  const [snapshots, setSnapshots] = useState<BackupSnapshotMeta[]>([]);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const loadSnapshots = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await apiFetch<{ snapshots: BackupSnapshotMeta[] }>('/admin/backup/list', {
        requireAdmin: true,
      });
      setSnapshots(res.snapshots);
    } catch (err) {
      setBackupNotice({ type: 'err', text: (err as Error).message });
    }
  }, [isAdmin]);

  useEffect(() => {
    if (tab === 'backups' && isAdmin) loadSnapshots();
  }, [tab, isAdmin, loadSnapshots]);

  async function createSnapshot() {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const res = await apiFetch<{ snapshot: { fileName: string; checksumSha256: string } }>(
        '/admin/backup/snapshot',
        { method: 'POST', requireAdmin: true }
      );
      setBackupNotice({
        type: 'ok',
        text: `Saved rollback snapshot ${res.snapshot.fileName} (SHA-256 ${res.snapshot.checksumSha256.slice(0, 12)}...).`,
      });
      await loadSnapshots();
    } catch (err) {
      setBackupNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBackupBusy(false);
    }
  }

  async function exportRedactedBackup() {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const snap = await apiFetch<Record<string, unknown>>('/admin/backup/export', { requireAdmin: true });
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alo-ai-gateway-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupNotice({ type: 'ok', text: 'Downloaded secret-redacted backup JSON with SHA-256 checksum.' });
    } catch (err) {
      setBackupNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBackupBusy(false);
    }
  }

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (statusFilter === 'ok' && l.httpStatus >= 400) return false;
      if (statusFilter === 'err' && l.httpStatus < 400) return false;
      return true;
    });
  }, [logs, statusFilter]);

  const errorEntries = Object.entries(metrics.errorBreakdown).sort(([, a], [, b]) => b - a);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-line pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground ">
            Logs & Diagnostics
          </h1>
          <p className="text-sm text-foreground ">
            Sanitized operational telemetry — raw API keys, provider credentials, and prompt contents are never logged by default.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-subtle border border-line self-start">
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'requests'
                ? 'bg-surface text-foreground shadow-xs'
                : 'text-foreground '
            }`}
          >
            Request Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'audit'
                ? 'bg-surface text-foreground shadow-xs'
                : 'text-foreground '
            }`}
          >
            Admin Audit ({auditEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'backups'
                ? 'bg-surface text-foreground shadow-xs'
                : 'text-foreground '
            }`}
          >
            Backups & Rollback
          </button>
        </div>
      </div>

      {/* Latency & Diagnostic Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl border border-line bg-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground ">Latency Percentiles</h2>
          <div className="grid grid-cols-3 gap-4 pt-1">
            <div>
              <p className="text-xs text-muted ">p50</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-foreground ">
                {metrics.p50LatencyMs != null ? `${metrics.p50LatencyMs} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted ">p95</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-foreground ">
                {metrics.p95LatencyMs != null ? `${metrics.p95LatencyMs} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted ">p99</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-foreground ">
                {metrics.p99LatencyMs != null ? `${metrics.p99LatencyMs} ms` : '—'}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-muted ">
            Computed from real logged gateway calls only. Rate limit events (429): {metrics.rateLimitEvents} · Fallback events: {metrics.fallbackEvents}.
          </p>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-line bg-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground ">Diagnostic Failure Categories</h2>
          {errorEntries.length === 0 ? (
            <p className="text-xs text-muted pt-2">
              No categorized failure events recorded in the current log window.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-1">
              {errorEntries.map(([cat, count]) => (
                <div key={cat} className="border border-line rounded-lg px-3 py-2 flex items-center justify-between">
                  <span className="text-foreground truncate">{formatDiagnosticCategory(cat)}</span>
                  <span className="font-mono font-semibold tabular-nums text-error ml-2">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {tab === 'requests' ? (
        <div className="space-y-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-subtle border border-line ">
            {(['all', 'ok', 'err'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  statusFilter === k
                    ? 'bg-surface text-foreground shadow-xs'
                    : 'text-foreground '
                }`}
              >
                {k === 'all' ? 'All' : k === 'ok' ? '2xx OK' : 'Errors'}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-line bg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Protocol / Route</th>
                    <th className="px-4 py-2.5 font-medium">Selected Target</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Latency</th>
                    <th className="px-4 py-2.5 font-medium text-right">Tokens</th>
                    <th className="px-4 py-2.5 font-medium">Diagnostic</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line ">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-muted ">
                        No request logs yet. Run a Decisions evaluation, Playground call, or provider health probe to populate real telemetry.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-surface-subtle/70 ">
                        <td className="px-4 py-3 text-muted whitespace-nowrap tabular-nums">
                          <div>{formatRelativeTime(log.timestamp)}</div>
                          <div className="text-[10px] font-mono">{log.requestId}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-foreground ">{log.protocol}</div>
                          <div className="text-[11px] font-mono text-muted ">{log.requestedModel}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-foreground ">
                          <div>{log.selectedModelId || '—'}</div>
                          {(log.selectedCredentialLabel || log.selectedCredentialId) && (
                            <div className="text-brand ">
                              {log.selectedCredentialLabel || log.selectedCredentialId}
                            </div>
                          )}
                          <div className="text-muted ">{log.routingDecision}</div>
                        </td>
                        <td className={`px-4 py-3 font-mono font-medium tabular-nums ${log.httpStatus >= 400 ? 'text-error ' : 'text-success '}`}>
                          {log.httpStatus}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                          {log.latencyMs} ms
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                          <div>{(log.inputTokens + log.outputTokens).toLocaleString()}</div>
                          <div className="text-[10px] text-muted ">{log.tokenAccounting}</div>
                        </td>
                        <td className="px-4 py-3 text-foreground max-w-xs truncate" title={log.errorMessage || ''}>
                          {log.diagnosticCategory !== 'none'
                            ? `${formatDiagnosticCategory(log.diagnosticCategory)}${log.errorMessage ? `: ${log.errorMessage}` : ''}`
                            : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : tab === 'audit' ? (
        <div className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Time</th>
                  <th className="px-4 py-2.5 font-medium">Actor</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">Target</th>
                  <th className="px-5 py-2.5 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
                {auditEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-5 py-3 text-muted whitespace-nowrap tabular-nums">
                      {formatRelativeTime(ev.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-mono text-foreground ">{ev.actor}</td>
                    <td className="px-4 py-3 font-mono font-medium text-foreground ">{ev.action}</td>
                    <td className="px-4 py-3 font-mono text-foreground ">{ev.target}</td>
                    <td className="px-5 py-3 text-foreground ">{ev.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground ">
                Secret-Redacted Backups & Rollback Snapshots
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Snapshots include SHA-256 checksums and strip raw secrets and encrypted token blobs. Stored locally under data/backups with mode 0600.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={backupBusy}
                onClick={createSnapshot}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-primary text-on-primary hover:bg-secondary disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" />
                Save Snapshot
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={exportRedactedBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-line text-foreground hover:bg-surface-subtle disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={loadSnapshots}
                  className="p-1.5 text-muted hover:text-foreground "
                  title="Refresh snapshot list"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {backupNotice && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                backupNotice.type === 'ok'
                  ? 'border-success/40 bg-success-soft text-success '
                  : 'border-error/40 bg-error-soft text-error '
              }`}
            >
              {backupNotice.text}
            </div>
          )}

          {!isAdmin ? (
            <p className="text-xs text-muted ">
              Unlock admin access to create, list, or export rollback snapshots.
            </p>
          ) : snapshots.length === 0 ? (
            <p className="text-xs text-muted ">
              No local rollback snapshots saved yet.
            </p>
          ) : (
            <div className="divide-y divide-line text-xs font-mono">
              {snapshots.map((s) => (
                <div key={s.fileName} className="py-2.5 flex items-center justify-between gap-4">
                  <span className="text-foreground truncate">{s.fileName}</span>
                  <span className="text-muted whitespace-nowrap tabular-nums">
                    {(s.bytes / 1024).toFixed(1)} KB · {formatRelativeTime(s.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
