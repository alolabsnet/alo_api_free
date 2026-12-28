import React, { useCallback, useEffect, useState } from 'react';
import {
  Play,
  RefreshCw,
  Lock,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Repeat,
  Info,
} from 'lucide-react';
import { apiFetch } from '../api';

interface BackgroundJobItem {
  id: string;
  name: string;
  description: string;
  intervalMs: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'idle' | 'running' | 'success' | 'warning' | 'failed';
  lastSummary: string;
  nextRunAt: string | null;
  runCount: number;
}

interface JobRunItem {
  id: string;
  jobId: string;
  trigger: 'manual' | 'scheduled';
  status: 'success' | 'warning' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
}

interface FreeApiAgentConfig {
  enabled: boolean;
  intervalMinutes: number;
  autoSeedPresets: boolean;
  autoEnableHealthyFreeModels: boolean;
  autoDisableOfflineModels: boolean;
  probeOpenRouterFreeCatalog: boolean;
  probeNoAuthProviders: boolean;
}

interface FreeApiAgentRunRecord {
  id: string;
  trigger: 'manual' | 'scheduled';
  status: 'success' | 'warning' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
  metrics: {
    presetsSeeded: number;
    providersProbed: number;
    providersHealthy: number;
    providersDegraded: number;
    providersNeedsKey: number;
    providersOffline: number;
    openRouterZeroModels: number;
    modelsDiscovered: number;
    modelsAdded: number;
    modelsEnabled: number;
    modelsDisabled: number;
    loopEligibleModels: number;
  };
  issues: string[];
}

interface FreeApiAgentStatus {
  config: FreeApiAgentConfig;
  running: boolean;
  lastRunAt: string | null;
  lastSummary: string;
  catalog: {
    totalPresets: number;
    noAuthPresets: number;
    freeKeyPresets: number;
    trialPresets: number;
    localPresets: number;
    paidPresets: number;
  };
  live: {
    connectedProviders: number;
    healthyProviders: number;
    degradedProviders: number;
    needsKeyProviders: number;
    offlineProviders: number;
    discoveredFreeModels: number;
    loopEligibleModels: number;
    openRouterZeroModels: number;
  };
  history: FreeApiAgentRunRecord[];
  referenceFamilies: Array<{
    family: string;
    examples: string[];
    modalities: string[];
    typicalProviders: string[];
    accessNote: string;
  }>;
  compatibilityNotes: Array<{
    name: string;
    status: string;
    note: string;
  }>;
}

interface JobsViewProps {
  isAdmin: boolean;
  onRequireAdmin: () => void;
}

const INTERVAL_OPTIONS = [
  { label: '5m', value: 5 },
  { label: '15m', value: 15 },
  { label: '30m', value: 30 },
  { label: '1h', value: 60 },
  { label: '6h', value: 360 },
];

function formatInterval(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins >= 60) return `Every ${Math.round(mins / 60)}h`;
  return `Every ${mins}m`;
}

function statusBadge(status: BackgroundJobItem['lastStatus']) {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Success
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
        <AlertTriangle className="h-3 w-3" />
        Warning
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300">
        <XCircle className="h-3 w-3" />
        Failed
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]">
        <RefreshCw className="h-3 w-3 animate-spin" />
        Running
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300">
      <Clock className="h-3 w-3" />
      Idle
    </span>
  );
}

export function JobsView({ isAdmin, onRequireAdmin }: JobsViewProps) {
  const [jobs, setJobs] = useState<BackgroundJobItem[]>([]);
  const [history, setHistory] = useState<JobRunItem[]>([]);
  const [agent, setAgent] = useState<FreeApiAgentStatus | null>(null);
  const [cacheSize, setCacheSize] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAgent, setRunningAgent] = useState(false);
  const [savingAgent, setSavingAgent] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCatalogNotes, setShowCatalogNotes] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [jobsPayload, agentPayload] = await Promise.all([
        apiFetch<{
          jobs: BackgroundJobItem[];
          history: JobRunItem[];
          idempotencyCacheSize: number;
        }>('/admin/jobs', { requireAdmin: true }),
        apiFetch<FreeApiAgentStatus>('/admin/free-agent/status', { requireAdmin: true }),
      ]);
      setJobs(jobsPayload.jobs || []);
      setHistory(jobsPayload.history || []);
      setCacheSize(jobsPayload.idempotencyCacheSize || 0);
      setAgent(agentPayload);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleRunAgentNow() {
    setRunningAgent(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: FreeApiAgentStatus }>('/admin/free-agent/run', {
        method: 'POST',
        requireAdmin: true,
      });
      setAgent(res.status);
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunningAgent(false);
    }
  }

  async function handleUpdateAgentConfig(patch: Partial<FreeApiAgentConfig>) {
    setSavingAgent(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: FreeApiAgentStatus }>('/admin/free-agent/config', {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify(patch),
      });
      setAgent(res.status);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingAgent(false);
    }
  }

  async function handleRunNow(jobId: string) {
    setRunningId(jobId);
    setError(null);
    try {
      await apiFetch(`/admin/jobs/${encodeURIComponent(jobId)}/run`, {
        method: 'POST',
        requireAdmin: true,
      });
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunningId(null);
    }
  }

  async function handleToggle(job: BackgroundJobItem) {
    setTogglingId(job.id);
    setError(null);
    try {
      await apiFetch(`/admin/jobs/${encodeURIComponent(job.id)}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ enabled: !job.enabled }),
      });
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTogglingId(null);
    }
  }

  if (!isAdmin) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Free-API Loop Agent & Scheduler
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Automatically discover free endpoints, verify live reachability, and rotate healthy models behind one api.alolabs.net key.
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-8 text-center space-y-4">
          <Lock className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Unlock admin access to configure the Free-API Discovery Loop Agent, inspect scheduled jobs, or trigger manual sweeps.
          </p>
          <button
            type="button"
            onClick={onRequireAdmin}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] transition-colors"
          >
            Unlock Admin Access
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Free-API Loop Agent & Scheduler
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Continuous discovery, health verification, and unified <code className="font-mono text-[#1454B8] dark:text-[#93C5FD]">alo-free</code> failover behind one API key.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Cache: <strong className="text-[#101D50] dark:text-slate-100 font-mono">{cacheSize}</strong>
          </span>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Autonomous Free-API Discovery & Unified Loop Agent Panel */}
      {agent && (
        <section className="rounded-xl border border-[#1454B8]/25 dark:border-[#3B82F6]/30 bg-white dark:bg-[#111830] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Repeat className="h-4 w-4 text-[#F4510B]" />
                <h2 className="font-display text-base font-semibold text-[#101D50] dark:text-slate-100">
                  Autonomous Free-API Discovery Loop
                </h2>
                {statusBadge(runningAgent || agent.running ? 'running' : agent.config.enabled ? 'success' : 'idle')}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Seeds free & local presets, checks OpenRouter&apos;s public $0 catalog and reachable no-auth/keyed providers, auto-pauses offline endpoints, and keeps <code className="font-mono">alo-free</code> rotating automatically.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Loop interval"
                value={agent.config.intervalMinutes}
                disabled={savingAgent}
                onChange={(e) => void handleUpdateAgentConfig({ intervalMinutes: Number(e.target.value) })}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100"
              >
                {INTERVAL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Every {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={savingAgent}
                onClick={() => void handleUpdateAgentConfig({ enabled: !agent.config.enabled })}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  agent.config.enabled
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-[#E2E8F0] bg-[#F6F8FC] text-slate-600 dark:border-[#33446D] dark:bg-[#17213F] dark:text-slate-300'
                }`}
              >
                {agent.config.enabled ? 'Auto-Loop On' : 'Auto-Loop Paused'}
              </button>
              <button
                type="button"
                disabled={runningAgent || agent.running}
                onClick={() => void handleRunAgentNow()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#F4510B] text-white hover:bg-[#D94507] disabled:opacity-50 transition-colors"
              >
                <Play className="h-3.5 w-3.5" />
                {runningAgent || agent.running ? 'Scanning…' : 'Run Discovery Loop Now'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Cataloged Presets', value: agent.catalog.totalPresets, sub: `${agent.catalog.localPresets} local` },
              { label: 'Zero-Key Ready', value: agent.catalog.noAuthPresets, sub: 'FREE_NO_AUTH' },
              { label: 'Free-Key Presets', value: agent.catalog.freeKeyPresets + agent.catalog.trialPresets, sub: 'Key required' },
              { label: 'Needs Free Key', value: agent.live.needsKeyProviders, sub: 'Unconfigured' },
              { label: 'Live Healthy', value: agent.live.healthyProviders, sub: `${agent.live.offlineProviders} offline` },
              { label: 'OpenRouter $0', value: agent.live.openRouterZeroModels, sub: 'Last synced' },
              { label: 'Active in alo-free', value: agent.live.loopEligibleModels, sub: 'Failover pool' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-[#F6F8FC] dark:bg-[#17213F]/40 px-3 py-2.5"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{stat.label}</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#101D50] dark:text-slate-100">
                  {stat.value}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">{stat.sub}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700 dark:text-slate-300">
            {(
              [
                ['autoSeedPresets', 'Auto-seed free presets'],
                ['probeOpenRouterFreeCatalog', 'Sync OpenRouter $0 catalog'],
                ['probeNoAuthProviders', 'Probe zero-key providers'],
                ['autoEnableHealthyFreeModels', 'Auto-enable healthy free models'],
                ['autoDisableOfflineModels', 'Auto-pause offline endpoints'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={agent.config[key]}
                  disabled={savingAgent}
                  onChange={(e) => void handleUpdateAgentConfig({ [key]: e.target.checked })}
                  className="rounded border-slate-300 text-[#1454B8] focus:ring-[#1454B8]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 font-mono flex flex-wrap items-center justify-between gap-2">
            <span>{agent.lastSummary}</span>
            {agent.lastRunAt && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Last run: {new Date(agent.lastRunAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] px-3.5 py-2.5 bg-[#EEF4FD]/50 dark:bg-[#1454B8]/10 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
            <Info className="h-3.5 w-3.5 text-[#1454B8] dark:text-[#93C5FD] shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1">
              <span>
                Providers requiring an API key honestly display <strong>Needs Free Key</strong> until you add one in Providers or Credential Pool — the gateway never fabricates keys, fakes healthy checks, or bypasses browser-side auth (such as Puter).
              </span>
              <div>
                <button
                  type="button"
                  onClick={() => setShowCatalogNotes((prev) => !prev)}
                  className="font-medium text-[#1454B8] dark:text-[#93C5FD] hover:underline"
                >
                  {showCatalogNotes ? 'Hide' : 'Show'} reference free-model catalog & compatibility notes ({agent.referenceFamilies.length} families)
                </button>
              </div>
            </div>
          </div>

          {showCatalogNotes && (
            <div className="space-y-4 pt-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {agent.compatibilityNotes.map((note) => (
                  <div
                    key={note.name}
                    className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#101D50] dark:text-slate-100">{note.name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]">
                        {note.status}
                      </span>
                    </div>
                    <p className="text-slate-500 dark:text-slate-400">{note.note}</p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-[#23304F]">
                <table className="w-full text-xs">
                  <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Reference Family</th>
                      <th className="px-3 py-2 font-medium">Modalities</th>
                      <th className="px-3 py-2 font-medium">Typical Providers</th>
                      <th className="px-3 py-2 font-medium">Access Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                    {agent.referenceFamilies.map((fam) => (
                      <tr key={fam.family}>
                        <td className="px-3 py-2 font-medium text-[#101D50] dark:text-slate-100">{fam.family}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">{fam.modalities.join(', ')}</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{fam.typicalProviders.join(', ')}</td>
                        <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{fam.accessNote}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Reference catalog — live availability & $0 eligibility are verified by the loop agent against reachable endpoints.
              </p>
            </div>
          )}

          {agent.history.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-[#23304F]">
              <table className="w-full text-xs">
                <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Trigger</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Probed</th>
                    <th className="px-3 py-2 font-medium">Healthy</th>
                    <th className="px-3 py-2 font-medium">Added / Enabled</th>
                    <th className="px-3 py-2 font-medium">Loop Pool</th>
                    <th className="px-3 py-2 font-medium">Finished</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                  {agent.history.slice(0, 8).map((run) => (
                    <tr key={run.id}>
                      <td className="px-3 py-2 capitalize text-slate-600 dark:text-slate-300">{run.trigger}</td>
                      <td className="px-3 py-2">{statusBadge(run.status)}</td>
                      <td className="px-3 py-2 font-mono">{run.metrics.providersProbed}</td>
                      <td className="px-3 py-2 font-mono">{run.metrics.providersHealthy}</td>
                      <td className="px-3 py-2 font-mono">
                        +{run.metrics.modelsAdded} / {run.metrics.modelsEnabled} on
                      </td>
                      <td className="px-3 py-2 font-mono">{run.metrics.loopEligibleModels}</td>
                      <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">
                        {new Date(run.finishedAt).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {jobs.map((job) => (
          <div
            key={job.id}
            className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 flex flex-col gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{job.name}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{job.description}</p>
              </div>
              {statusBadge(job.lastStatus)}
            </div>

            <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 font-mono">
              {job.lastSummary}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-[#23304F]">
              <span>
                {formatInterval(job.intervalMs)} · Runs: {job.runCount}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggle(job)}
                  disabled={togglingId === job.id}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                    job.enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-[#E2E8F0] bg-[#F6F8FC] text-slate-600 dark:border-[#33446D] dark:bg-[#17213F] dark:text-slate-300'
                  }`}
                >
                  {job.enabled ? 'Scheduled' : 'Paused'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunNow(job.id)}
                  disabled={runningId === job.id || job.lastStatus === 'running'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50 transition-colors"
                >
                  <Play className="h-3 w-3" />
                  {runningId === job.id ? 'Running…' : 'Run Now'}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F]">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Execution History</h2>
        </div>
        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No job runs recorded yet in this server process. Click Run Now on any job above to execute it immediately.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Job</th>
                  <th className="px-4 py-2.5 font-medium">Trigger</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Summary</th>
                  <th className="px-4 py-2.5 font-medium">Finished</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                {history.map((run) => (
                  <tr key={run.id} className="hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/30">
                    <td className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">{run.jobId}</td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 capitalize">{run.trigger}</td>
                    <td className="px-4 py-2.5">{statusBadge(run.status)}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">{run.durationMs} ms</td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300 max-w-md truncate">{run.summary}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(run.finishedAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
export default JobsView;
