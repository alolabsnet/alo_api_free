import React, { useState, useMemo } from 'react';
import { RefreshCw, Check, X, Play, Search } from 'lucide-react';
import type { ModelItem, ProviderSummary } from '../types';
import { apiFetch, formatClassification, formatContextWindow } from '../api';

interface ModelsViewProps {
  models: ModelItem[];
  providers: ProviderSummary[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => Promise<void>;
}

type FilterKey = 'all' | 'free' | 'local' | 'paid' | 'pending';

export function ModelsView({
  models,
  providers,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: ModelsViewProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (filter === 'free' && m.classification !== 'free_hosted' && m.classification !== 'free_restricted') return false;
      if (filter === 'local' && m.classification !== 'local') return false;
      if (filter === 'paid' && m.classification !== 'paid_hosted') return false;
      if (filter === 'pending' && m.validationStatus !== 'pending' && m.validationStatus !== 'untested') return false;
      if (q) {
        return (
          m.displayName.toLowerCase().includes(q) ||
          m.providerModelId.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [models, filter, query]);

  async function handleDiscover() {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setDiscovering(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ summary: { providerId: string; count: number; message: string; error?: string }[] }>(
        '/admin/models/discover',
        { method: 'POST', requireAdmin: true, body: JSON.stringify({}) }
      );
      setMessage(
        res.summary
          .map((s) => `${s.providerId}: ${s.error ? `Error — ${s.error}` : s.message}`)
          .join(' | ')
      );
      await onUpdated();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setDiscovering(false);
    }
  }

  async function handleValidate(modelId: string) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setValidatingId(modelId);
    setMessage(null);
    try {
      const res = await apiFetch<{ run: { status: string; message: string; latencyMs: number } }>(
        `/admin/models/${encodeURIComponent(modelId)}/validate`,
        { method: 'POST', requireAdmin: true }
      );
      setMessage(`${modelId}: ${res.run.status.toUpperCase()} (${res.run.latencyMs} ms) — ${res.run.message}`);
      await onUpdated();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setValidatingId(null);
    }
  }

  async function updateModel(modelId: string, patch: Record<string, unknown>) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    try {
      await apiFetch(`/admin/models/${encodeURIComponent(modelId)}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify(patch),
      });
      await onUpdated();
    } catch (err) {
      setMessage((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Model Registry
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Newly discovered models enter pending validation and never auto-enable without approval or probe verification.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDiscover}
          disabled={discovering}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
          {discovering ? 'Discovering...' : 'Discover Models'}
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              ['all', 'All'],
              ['free', 'Free Tier'],
              ['local', 'Local'],
              ['paid', 'Paid'],
              ['pending', 'Pending'],
            ] as [FilterKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by model name or ID..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          />
        </div>
      </div>

      {message && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 px-4 py-3 text-xs text-slate-700 dark:text-slate-300 font-mono">
          {message}
        </div>
      )}

      {/* Registry Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
              <tr>
                <th className="px-5 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 font-medium">Tier</th>
                <th className="px-4 py-2.5 font-medium text-right">Context</th>
                <th className="px-4 py-2.5 font-medium">Capabilities</th>
                <th className="px-4 py-2.5 font-medium">Validation</th>
                <th className="px-5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                    No models match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((m) => {
                  const provName = providers.find((p) => p.id === m.providerId)?.name || m.providerId;
                  const caps = [
                    m.capabilities.toolCalling ? 'Tools' : null,
                    m.capabilities.vision ? 'Vision' : null,
                    m.capabilities.streaming ? 'Stream' : null,
                    m.capabilities.reasoning ? 'Reason' : null,
                    m.capabilities.structuredOutput ? 'JSON' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  const valColor =
                    m.validationStatus === 'validated'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : m.validationStatus === 'failed'
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-amber-700 dark:text-amber-400';

                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {provName} · {m.providerModelId}
                        </div>
                        {m.aliases.length > 0 && (
                          <div className="text-[11px] text-teal-700 dark:text-teal-400 mt-0.5 font-mono">
                            Aliases: {m.aliases.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <div>{formatClassification(m.classification)}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {m.pricing.source === 'provider_reported' && m.pricing.inputPerMillionUsd != null
                            ? `$${m.pricing.inputPerMillionUsd.toFixed(2)} / M in`
                            : m.pricing.outputPerMillionUsd === 0
                              ? '0 out tokens'
                              : 'Account-dependent'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatContextWindow(m.contextWindow)}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {caps || 'Text only'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className={`font-medium capitalize ${valColor}`}>{m.validationStatus}</span>
                        <span className="text-slate-400 mx-1.5">·</span>
                        <span className="text-slate-500 dark:text-slate-400">{m.enabled ? 'Enabled' : 'Disabled'}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={validatingId === m.id}
                            onClick={() => handleValidate(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            {validatingId === m.id ? 'Testing' : 'Probe'}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateModel(m.id, { enabled: !m.enabled })}
                            className="inline-flex items-center justify-center p-1.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title={m.enabled ? 'Disable model' : 'Enable model'}
                            aria-label={m.enabled ? 'Disable model' : 'Enable model'}
                          >
                            {m.enabled ? <X className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
