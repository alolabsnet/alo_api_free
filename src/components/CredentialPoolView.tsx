import React, { useState } from 'react';
import { RefreshCw, Trash2, Play, Power, ShieldCheck } from 'lucide-react';
import type {
  CredentialPoolItem,
  ProviderSummary,
  QuotaState,
  RotationDecisionTrace,
  RotationEventItem,
  RotationSettings,
  RotationStrategy,
} from '../types';
import { apiFetch } from '../api';

interface CredentialPoolViewProps {
  credentials: CredentialPoolItem[];
  providers: ProviderSummary[];
  rotationSettings: RotationSettings;
  rotationEvents: RotationEventItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => void;
}

const STRATEGIES: { value: RotationStrategy; label: string; desc: string }[] = [
  { value: 'quota_aware_priority', label: 'Quota-Aware Priority', desc: 'Ranks AVAILABLE ahead of UNKNOWN/LOW_QUOTA, then priority.' },
  { value: 'least_recently_used', label: 'Least Recently Used', desc: 'Spreads requests across the oldest idle authorized accounts.' },
  { value: 'lowest_utilization', label: 'Lowest Utilization', desc: 'Picks accounts with lowest known usage or fewest requests.' },
  { value: 'weighted_round_robin', label: 'Weighted Round Robin', desc: 'Cycles eligible accounts proportional to assigned weight.' },
  { value: 'health_based', label: 'Health-Based', desc: 'Prefers accounts with fewest consecutive and total errors.' },
  { value: 'provider_affinity', label: 'Provider Affinity', desc: 'Keeps traffic pinned to preferred provider when healthy.' },
  { value: 'cost_aware', label: 'Cost-Aware', desc: 'Prioritizes available zero/free-tier credentials first.' },
];

const QUOTA_COLOR: Record<QuotaState, string> = {
  AVAILABLE: 'text-emerald-700 dark:text-emerald-400',
  LOW_QUOTA: 'text-amber-700 dark:text-amber-400',
  RATE_LIMITED: 'text-amber-700 dark:text-amber-400',
  QUOTA_EXHAUSTED: 'text-red-700 dark:text-red-400',
  TOKEN_EXPIRED: 'text-amber-700 dark:text-amber-400',
  AUTH_REVOKED: 'text-red-700 dark:text-red-400',
  PROVIDER_OFFLINE: 'text-red-700 dark:text-red-400',
  UNKNOWN: 'text-slate-500 dark:text-slate-400',
};

const OUTCOME_COLOR: Record<RotationDecisionTrace['outcome'], string> = {
  SELECTED: 'text-emerald-700 dark:text-emerald-400',
  SKIPPED: 'text-slate-500 dark:text-slate-400',
  FAILED: 'text-red-700 dark:text-red-400',
};

export function CredentialPoolView({
  credentials,
  providers,
  rotationSettings,
  rotationEvents,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: CredentialPoolViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Simulator state
  const [simProviderId, setSimProviderId] = useState(providers[0]?.id || 'prov_gemini');
  const [simModel, setSimModel] = useState('alo-auto');
  const [simOwner, setSimOwner] = useState('admin');
  const [simTrace, setSimTrace] = useState<RotationDecisionTrace[] | null>(null);

  function ensureAdmin(): boolean {
    if (!isAdmin) {
      onRequireAdmin();
      return false;
    }
    return true;
  }

  function providerName(id: string) {
    return providers.find((p) => p.id === id)?.name || id;
  }

  async function updateRotation(patch: Partial<RotationSettings>) {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId('rotation');
    try {
      await apiFetch('/admin/rotation', {
        method: 'PATCH',
        body: JSON.stringify(patch),
        requireAdmin: true,
      });
      setNotice({ type: 'ok', text: 'Rotation policy updated.' });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function toggleCredential(cred: CredentialPoolItem) {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId(cred.id);
    try {
      await apiFetch(`/admin/credentials/${cred.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !cred.enabled }),
        requireAdmin: true,
      });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function refreshCredential(cred: CredentialPoolItem) {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId(cred.id);
    try {
      const res = await apiFetch<{ outcome: { state: string; message: string } }>(
        `/admin/credentials/${cred.id}/refresh`,
        { method: 'POST', requireAdmin: true }
      );
      setNotice({ type: 'ok', text: `${cred.label}: ${res.outcome.state} — ${res.outcome.message}` });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function validateCredential(cred: CredentialPoolItem) {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId(cred.id);
    try {
      const res = await apiFetch<{
        steps: { step: string; status: 'passed' | 'warning' | 'failed' | 'skipped'; detail: string }[];
        credential: CredentialPoolItem;
      }>(`/admin/credentials/${cred.id}/validate`, {
        method: 'POST',
        requireAdmin: true,
      });
      const hasFail = res.steps.some((s) => s.status === 'failed');
      const summary = res.steps.map((s) => `${s.step}: ${s.status} (${s.detail})`).join(' · ');
      setNotice({
        type: hasFail ? 'err' : 'ok',
        text: `${cred.label} → ${res.credential.quota.state} — ${summary}`,
      });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function deleteCredential(cred: CredentialPoolItem) {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId(cred.id);
    try {
      await apiFetch(`/admin/credentials/${cred.id}`, {
        method: 'DELETE',
        requireAdmin: true,
      });
      setNotice({ type: 'ok', text: `Disconnected ${cred.label}.` });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function runSimulation() {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId('simulate');
    try {
      const res = await apiFetch<{ trace: RotationDecisionTrace[] }>('/admin/rotation/simulate', {
        method: 'POST',
        body: JSON.stringify({
          providerId: simProviderId,
          requestedModel: simModel,
          requestingOwnerId: simOwner,
        }),
        requireAdmin: true,
      });
      setSimTrace(res.trace);
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  const availableCount = credentials.filter((c) => c.enabled && c.quota.state === 'AVAILABLE').length;
  const degradedCount = credentials.filter((c) =>
    ['RATE_LIMITED', 'LOW_QUOTA', 'TOKEN_EXPIRED', 'QUOTA_EXHAUSTED', 'AUTH_REVOKED', 'PROVIDER_OFFLINE'].includes(c.quota.state)
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Credential Pool & Rotation
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Multi-account credential ownership, 8-state quota engine, single-flight token refresh, and automatic routing trace diagnostics.
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          {credentials.length} connected · {availableCount} available · {degradedCount} flagged
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Rotation Controls */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Automatic Rotation Policy</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Applies across authorized credentials while preserving caller API key scope and ownership isolation.
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Strategy: {rotationSettings.strategy}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Selection algorithm</span>
            <select
              value={rotationSettings.strategy}
              onChange={(e) => updateRotation({ strategy: e.target.value as RotationStrategy })}
              disabled={busyId === 'rotation'}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            >
              {STRATEGIES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Low-quota threshold (%)</span>
            <input
              type="number"
              min={1}
              max={50}
              value={rotationSettings.lowQuotaThresholdPct}
              onChange={(e) => updateRotation({ lowQuotaThresholdPct: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] tabular-nums text-[#101D50] dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Default cooldown (seconds)</span>
            <input
              type="number"
              min={5}
              max={600}
              value={rotationSettings.defaultCooldownSeconds}
              onChange={(e) => updateRotation({ defaultCooldownSeconds: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] tabular-nums text-[#101D50] dark:text-slate-100"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-xs text-slate-700 dark:text-slate-300">
          {(
            [
              ['enabled', 'Rotation enabled'],
              ['sameProviderRotation', 'Same-provider rotation'],
              ['crossProviderFallback', 'Cross-provider fallback'],
              ['localFallback', 'Local engine fallback'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rotationSettings[field]}
                onChange={(e) => updateRotation({ [field]: e.target.checked })}
                className="rounded border-slate-300 dark:border-slate-600"
              />
              {label}
            </label>
          ))}
        </div>
      </div>

      {/* Connected Accounts Table */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#23304F]">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Connected Accounts</h2>
        </div>
        {credentials.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No credentials registered in the pool yet. Connect an OAuth account, device flow, API key, CLI import, or local endpoint from Universal Auth Center.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-slate-500 dark:text-slate-400 font-medium">
                  <th className="px-5 py-3">Account</th>
                  <th className="px-4 py-3">Auth · Ownership</th>
                  <th className="px-4 py-3">Quota State</th>
                  <th className="px-4 py-3">Priority · Usage</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                {credentials.map((cred) => (
                  <tr key={cred.id} className="align-top hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/30">
                    <td className="px-5 py-3.5">
                      <p className={`font-medium ${cred.enabled ? 'text-[#101D50] dark:text-slate-100' : 'text-slate-400 line-through'}`}>
                        {cred.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        {providerName(cred.providerId)} · {cred.accountHint}
                      </p>
                      {cred.tokenFingerprint && (
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                          Fingerprint {cred.tokenFingerprint}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                      <p>{cred.authMethod} · {cred.ownership}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {cred.sharedAcrossAuthorizedUsers ? 'Shared with authorized users' : 'Owner-isolated'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className={`font-mono font-medium ${QUOTA_COLOR[cred.quota.state]}`}>
                        {cred.quota.state}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        Remaining: {cred.quota.remainingRequests ?? '—'} req / {cred.quota.remainingTokens ?? '—'} tok
                      </p>
                      {cred.lastError && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-0.5 max-w-xs truncate" title={cred.lastError}>
                          {cred.lastError}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums text-slate-600 dark:text-slate-300">
                      <p>P{cred.priority} · W{cred.weight}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {cred.totalRequests} req · {cred.totalErrors} err
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => validateCredential(cred)}
                        title="Validate credential & probe health"
                        className="p-1.5 text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400 disabled:opacity-40"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                      </button>
                      {cred.hasRefreshToken && (
                        <button
                          type="button"
                          disabled={busyId === cred.id}
                          onClick={() => refreshCredential(cred)}
                          title="Refresh OAuth token"
                          className="p-1.5 text-slate-500 hover:text-[#0F459A] dark:hover:text-[#93C5FD] disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => toggleCredential(cred)}
                        title={cred.enabled ? 'Disable credential' : 'Enable credential'}
                        className="p-1.5 text-slate-500 hover:text-[#101D50] dark:hover:text-slate-100 disabled:opacity-40"
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => deleteCredential(cred)}
                        title="Disconnect credential"
                        className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rotation Diagnostics & Simulator */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
            Rotation Simulator & Decision Trace
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Run a dry-run pool selection to inspect why each credential was SELECTED or SKIPPED under the active policy.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Provider</span>
            <select
              value={simProviderId}
              onChange={(e) => setSimProviderId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Model alias</span>
            <input
              value={simModel}
              onChange={(e) => setSimModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Requesting owner</span>
            <input
              value={simOwner}
              onChange={(e) => setSimOwner(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
            />
          </label>
          <button
            type="button"
            disabled={busyId === 'simulate'}
            onClick={runSimulation}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Simulate Selection
          </button>
        </div>

        {simTrace && (
          <div className="border-t border-[#E2E8F0] dark:border-[#23304F] pt-4 space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Latest Simulation Trace</p>
            {simTrace.length === 0 ? (
              <p className="text-xs text-slate-500">No credentials registered for the selected provider.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                    {simTrace.map((row) => (
                      <tr key={`${row.credentialId}-${row.outcome}`}>
                        <td className={`py-2 pr-4 font-mono font-medium ${OUTCOME_COLOR[row.outcome]}`}>{row.outcome}</td>
                        <td className="py-2 pr-4 font-medium text-[#101D50] dark:text-slate-100">{row.label}</td>
                        <td className={`py-2 pr-4 font-mono ${QUOTA_COLOR[row.quotaState]}`}>{row.quotaState}</td>
                        <td className="py-2 text-slate-600 dark:text-slate-400">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {rotationEvents.length > 0 && (
          <div className="border-t border-[#E2E8F0] dark:border-[#23304F] pt-4 space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Recent Rotation Events</p>
            <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs font-mono">
              {rotationEvents.slice(0, 12).map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-[#23304F]/60 text-slate-600 dark:text-slate-400">
                  <span>
                    {ev.requestId} · {ev.requestedModel} · {ev.strategy}
                  </span>
                  <span className={ev.selectedCredentialId ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                    {ev.selectedCredentialId ? `selected ${ev.selectedCredentialId}` : 'no eligible account'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
