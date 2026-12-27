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
  AVAILABLE: 'text-success ',
  LOW_QUOTA: 'text-warning ',
  RATE_LIMITED: 'text-warning ',
  QUOTA_EXHAUSTED: 'text-error ',
  TOKEN_EXPIRED: 'text-warning ',
  AUTH_REVOKED: 'text-error ',
  PROVIDER_OFFLINE: 'text-error ',
  UNKNOWN: 'text-muted ',
};

const OUTCOME_COLOR: Record<RotationDecisionTrace['outcome'], string> = {
  SELECTED: 'text-success ',
  SKIPPED: 'text-muted ',
  FAILED: 'text-error ',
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground ">
            Credential Pool & Rotation
          </h1>
          <p className="text-sm text-foreground ">
            Multi-account credential ownership, 8-state quota engine, single-flight token refresh, and automatic routing trace diagnostics.
          </p>
        </div>
        <div className="text-xs text-muted tabular-nums whitespace-nowrap">
          {credentials.length} connected · {availableCount} available · {degradedCount} flagged
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.type === 'ok'
              ? 'border-success/40 bg-success-soft text-success '
              : 'border-error/40 bg-error-soft text-error '
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Rotation Controls */}
      <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground ">Automatic Rotation Policy</h2>
            <p className="text-xs text-muted ">
              Applies across authorized credentials while preserving caller API key scope and ownership isolation.
            </p>
          </div>
          <span className="text-[11px] font-mono text-muted ">
            Strategy: {rotationSettings.strategy}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Selection algorithm</span>
            <select
              value={rotationSettings.strategy}
              onChange={(e) => updateRotation({ strategy: e.target.value as RotationStrategy })}
              disabled={busyId === 'rotation'}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-foreground "
            >
              {STRATEGIES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Low-quota threshold (%)</span>
            <input
              type="number"
              min={1}
              max={50}
              value={rotationSettings.lowQuotaThresholdPct}
              onChange={(e) => updateRotation({ lowQuotaThresholdPct: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface tabular-nums text-foreground "
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Default cooldown (seconds)</span>
            <input
              type="number"
              min={5}
              max={600}
              value={rotationSettings.defaultCooldownSeconds}
              onChange={(e) => updateRotation({ defaultCooldownSeconds: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface tabular-nums text-foreground "
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-xs text-foreground ">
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
                className="rounded border-line-strong "
              />
              {label}
            </label>
          ))}
        </div>
      </div>

      {/* Connected Accounts Table */}
      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-line ">
          <h2 className="text-sm font-semibold text-foreground ">Connected Accounts</h2>
        </div>
        {credentials.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted ">
            No credentials registered in the pool yet. Connect an OAuth account, device flow, API key, CLI import, or local endpoint from Universal Auth Center.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line text-muted font-medium">
                  <th className="px-5 py-3">Account</th>
                  <th className="px-4 py-3">Auth · Ownership</th>
                  <th className="px-4 py-3">Quota State</th>
                  <th className="px-4 py-3">Priority · Usage</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
                {credentials.map((cred) => (
                  <tr key={cred.id} className="align-top hover:bg-surface-subtle/60 ">
                    <td className="px-5 py-3.5">
                      <p className={`font-medium ${cred.enabled ? 'text-foreground ' : 'text-muted line-through'}`}>
                        {cred.label}
                      </p>
                      <p className="text-[11px] text-muted font-mono mt-0.5">
                        {providerName(cred.providerId)} · {cred.accountHint}
                      </p>
                      {cred.tokenFingerprint && (
                        <p className="text-[11px] text-muted font-mono mt-0.5">
                          Fingerprint {cred.tokenFingerprint}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-foreground ">
                      <p>{cred.authMethod} · {cred.ownership}</p>
                      <p className="text-[11px] text-muted mt-0.5">
                        {cred.sharedAcrossAuthorizedUsers ? 'Shared with authorized users' : 'Owner-isolated'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className={`font-mono font-medium ${QUOTA_COLOR[cred.quota.state]}`}>
                        {cred.quota.state}
                      </p>
                      <p className="text-[11px] text-muted tabular-nums mt-0.5">
                        Remaining: {cred.quota.remainingRequests ?? '—'} req / {cred.quota.remainingTokens ?? '—'} tok
                      </p>
                      {cred.lastError && (
                        <p className="text-[11px] text-error mt-0.5 max-w-xs truncate" title={cred.lastError}>
                          {cred.lastError}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums text-foreground ">
                      <p>P{cred.priority} · W{cred.weight}</p>
                      <p className="text-[11px] text-muted mt-0.5">
                        {cred.totalRequests} req · {cred.totalErrors} err
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => validateCredential(cred)}
                        title="Validate credential & probe health"
                        className="p-1.5 text-muted hover:text-success disabled:opacity-40"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                      </button>
                      {cred.hasRefreshToken && (
                        <button
                          type="button"
                          disabled={busyId === cred.id}
                          onClick={() => refreshCredential(cred)}
                          title="Refresh OAuth token"
                          className="p-1.5 text-muted hover:text-brand disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => toggleCredential(cred)}
                        title={cred.enabled ? 'Disable credential' : 'Enable credential'}
                        className="p-1.5 text-muted hover:text-foreground disabled:opacity-40"
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === cred.id}
                        onClick={() => deleteCredential(cred)}
                        title="Disconnect credential"
                        className="p-1.5 text-muted hover:text-error disabled:opacity-40"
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
      <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground ">
            Rotation Simulator & Decision Trace
          </h2>
          <p className="text-xs text-muted ">
            Run a dry-run pool selection to inspect why each credential was SELECTED or SKIPPED under the active policy.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Provider</span>
            <select
              value={simProviderId}
              onChange={(e) => setSimProviderId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-foreground "
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Model alias</span>
            <input
              value={simModel}
              onChange={(e) => setSimModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface font-mono text-foreground "
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground ">Requesting owner</span>
            <input
              value={simOwner}
              onChange={(e) => setSimOwner(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface font-mono text-foreground "
            />
          </label>
          <button
            type="button"
            disabled={busyId === 'simulate'}
            onClick={runSimulation}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-primary text-on-primary hover:bg-secondary disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Simulate Selection
          </button>
        </div>

        {simTrace && (
          <div className="border-t border-line pt-4 space-y-2">
            <p className="text-xs font-medium text-foreground ">Latest Simulation Trace</p>
            {simTrace.length === 0 ? (
              <p className="text-xs text-muted">No credentials registered for the selected provider.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <tbody className="divide-y divide-line ">
                    {simTrace.map((row) => (
                      <tr key={`${row.credentialId}-${row.outcome}`}>
                        <td className={`py-2 pr-4 font-mono font-medium ${OUTCOME_COLOR[row.outcome]}`}>{row.outcome}</td>
                        <td className="py-2 pr-4 font-medium text-foreground ">{row.label}</td>
                        <td className={`py-2 pr-4 font-mono ${QUOTA_COLOR[row.quotaState]}`}>{row.quotaState}</td>
                        <td className="py-2 text-foreground ">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {rotationEvents.length > 0 && (
          <div className="border-t border-line pt-4 space-y-2">
            <p className="text-xs font-medium text-foreground ">Recent Rotation Events</p>
            <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs font-mono">
              {rotationEvents.slice(0, 12).map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-line text-foreground ">
                  <span>
                    {ev.requestId} · {ev.requestedModel} · {ev.strategy}
                  </span>
                  <span className={ev.selectedCredentialId ? 'text-success ' : 'text-warning '}>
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
