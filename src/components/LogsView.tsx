import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Download, Archive, RefreshCw, FileSpreadsheet } from 'lucide-react';
import type { RequestLogItem, AuditEventItem, AggregateMetrics } from '../types';
import { apiFetch, formatDiagnosticCategory, formatRelativeTime } from '../api';
import {
  buildExportFilename,
  formatAuditEventsCsv,
  formatExportJson,
  formatRequestLogsCsv,
  triggerBlobDownload,
} from '../lib/logExport';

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
  const [exportNotice, setExportNotice] = useState<string | null>(null);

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

  function handleExportRequestLogs(format: 'csv' | 'json') {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    if (filteredLogs.length === 0) return;
    const suffix = statusFilter === 'all' ? undefined : statusFilter === 'ok' ? '2xx' : 'errors';
    const filename = buildExportFilename('request-logs', format, suffix);
    if (format === 'csv') {
      triggerBlobDownload(formatRequestLogsCsv(filteredLogs), filename, 'text/csv;charset=utf-8');
    } else {
      triggerBlobDownload(
        formatExportJson('request_logs', filteredLogs, { statusFilter }),
        filename,
        'application/json;charset=utf-8'
      );
    }
    setExportNotice(`Exported ${filteredLogs.length} gateway access log${filteredLogs.length === 1 ? '' : 's'} to ${filename}.`);
  }

  function handleExportAuditEvents(format: 'csv' | 'json') {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    if (auditEvents.length === 0) return;
    const filename = buildExportFilename('audit-events', format);
    if (format === 'csv') {
      triggerBlobDownload(formatAuditEventsCsv(auditEvents), filename, 'text/csv;charset=utf-8');
    } else {
      triggerBlobDownload(
        formatExportJson('audit_events', auditEvents),
        filename,
        'application/json;charset=utf-8'
      );
    }
    setExportNotice(`Exported ${auditEvents.length} audit event${auditEvents.length === 1 ? '' : 's'} to ${filename}.`);
  }

  const errorEntries = Object.entries(metrics.errorBreakdown).sort(([, a], [, b]) => b - a);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Logs & Diagnostics
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Sanitized operational telemetry — raw API keys, provider credentials, and prompt contents are never logged by default.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] self-start">
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'requests'
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Request Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'audit'
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Admin Audit ({auditEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'backups'
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Backups & Rollback
          </button>
        </div>
      </div>

      {/* Latency & Diagnostic Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Latency Percentiles</h2>
          <div className="grid grid-cols-3 gap-4 pt-1">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">p50</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.p50LatencyMs != null ? `${metrics.p50LatencyMs} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">p95</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.p95LatencyMs != null ? `${metrics.p95LatencyMs} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">p99</p>
              <p className="text-lg font-mono font-semibold tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.p99LatencyMs != null ? `${metrics.p99LatencyMs} ms` : '—'}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Computed from real logged gateway calls only. Rate limit events (429): {metrics.rateLimitEvents} · Fallback events: {metrics.fallbackEvents}.
          </p>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Diagnostic Failure Categories</h2>
          {errorEntries.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
              No categorized failure events recorded in the current log window.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-1">
              {errorEntries.map(([cat, count]) => (
                <div key={cat} className="border border-[#E2E8F0] dark:border-[#23304F] rounded-lg px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-700 dark:text-slate-300 truncate">{formatDiagnosticCategory(cat)}</span>
                  <span className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400 ml-2">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {exportNotice && tab !== 'backups' && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice(null)}
            className="text-[11px] font-medium underline hover:opacity-80 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {tab === 'requests' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F]">
              {(['all', 'ok', 'err'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStatusFilter(k)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    statusFilter === k
                      ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {k === 'all' ? 'All' : k === 'ok' ? '2xx OK' : 'Errors'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={filteredLogs.length === 0}
                onClick={() => handleExportRequestLogs('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#1454B8] dark:text-[#60A5FA]" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={filteredLogs.length === 0}
                onClick={() => handleExportRequestLogs('json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#1454B8] text-white hover:bg-[#17286A] dark:hover:bg-[#104396] disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8F0] dark:border-[#23304F] text-slate-500 dark:text-slate-400 bg-[#F6F8FC] dark:bg-[#111830]">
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
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                        No request logs yet. Run a Decisions evaluation, Playground call, or provider health probe to populate real telemetry.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/60">
                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                          <div>{formatRelativeTime(log.timestamp)}</div>
                          <div className="text-[10px] font-mono">{log.requestId}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-[#101D50] dark:text-slate-100">{log.protocol}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{log.requestedModel}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          <div>{log.selectedModelId || '—'}</div>
                          {(log.selectedCredentialLabel || log.selectedCredentialId) && (
                            <div className="text-[#1454B8] dark:text-[#60A5FA]">
                              {log.selectedCredentialLabel || log.selectedCredentialId}
                            </div>
                          )}
                          <div className="text-slate-500 dark:text-slate-400">{log.routingDecision}</div>
                        </td>
                        <td className={`px-4 py-3 font-mono font-medium tabular-nums ${log.httpStatus >= 400 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {log.httpStatus}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {log.latencyMs} ms
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          <div>{(log.inputTokens + log.outputTokens).toLocaleString()}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{log.tokenAccounting}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400 max-w-xs truncate" title={log.errorMessage || ''}>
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
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {auditEvents.length} secret-redacted admin audit event{auditEvents.length === 1 ? '' : 's'}.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={auditEvents.length === 0}
                onClick={() => handleExportAuditEvents('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#1454B8] dark:text-[#60A5FA]" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={auditEvents.length === 0}
                onClick={() => handleExportAuditEvents('json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#1454B8] text-white hover:bg-[#17286A] dark:hover:bg-[#104396] disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8F0] dark:border-[#23304F] text-slate-500 dark:text-slate-400 bg-[#F6F8FC] dark:bg-[#111830]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Actor</th>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Target</th>
                    <th className="px-5 py-2.5 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
                  {auditEvents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                        {isAdmin
                          ? 'No admin audit events recorded yet.'
                          : 'Unlock admin access to view and export audit events.'}
                      </td>
                    </tr>
                  ) : (
                    auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-5 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                          {formatRelativeTime(ev.timestamp)}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">{ev.actor}</td>
                        <td className="px-4 py-3 font-mono font-medium text-[#101D50] dark:text-slate-100">{ev.action}</td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">{ev.target}</td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-400">{ev.detail}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Secret-Redacted Backups & Rollback Snapshots
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Snapshots include SHA-256 checksums and strip raw secrets and encrypted token blobs. Stored locally under data/backups with mode 0600.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={backupBusy}
                onClick={createSnapshot}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" />
                Save Snapshot
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={exportRedactedBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={loadSnapshots}
                  className="p-1.5 text-slate-500 hover:text-[#101D50] dark:hover:text-slate-100"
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
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
              }`}
            >
              {backupNotice.text}
            </div>
          )}

          {!isAdmin ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Unlock admin access to create, list, or export rollback snapshots.
            </p>
          ) : snapshots.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No local rollback snapshots saved yet.
            </p>
          ) : (
            <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs font-mono">
              {snapshots.map((s) => (
                <div key={s.fileName} className="py-2.5 flex items-center justify-between gap-4">
                  <span className="text-[#101D50] dark:text-slate-100 truncate">{s.fileName}</span>
                  <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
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
