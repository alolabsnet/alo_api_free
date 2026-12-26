import React, { useState } from 'react';
import { Plus, Play, Trash2, Lock } from 'lucide-react';
import type { ProviderSummary, CircuitBreakerItem } from '../types';
import { apiFetch, formatRelativeTime } from '../api';

interface ProvidersViewProps {
  providers: ProviderSummary[];
  circuitBreakers: CircuitBreakerItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => Promise<void>;
}

export function ProvidersView({
  providers,
  circuitBreakers,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: ProvidersViewProps) {
  const [testingId, setTestingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'openrouter' | 'ollama' | 'vllm' | 'anthropic' | 'openai'>('openrouter');
  const [newUrl, setNewUrl] = useState('https://openrouter.ai/api/v1');
  const [newKey, setNewKey] = useState('');
  const [newPriority, setNewPriority] = useState(10);

  async function runHealthProbe(providerId: string) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setTestingId(providerId);
    setFeedback(null);
    try {
      const res = await apiFetch<{ health: { status: string; message: string; latencyMs: number } }>(
        `/admin/providers/${providerId}/test`,
        { method: 'POST', requireAdmin: true }
      );
      setFeedback({
        type: res.health.status === 'healthy' ? 'ok' : 'err',
        text: `${res.health.message} (${res.health.latencyMs} ms)`,
      });
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingId(null);
    }
  }

  async function toggleEnabled(p: ProviderSummary) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    try {
      await apiFetch(`/admin/providers/${p.id}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ enabled: !p.enabled }),
      });
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleAddProvider(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setFeedback(null);
    try {
      await apiFetch('/admin/providers', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({
          name: newName.trim(),
          type: newType,
          baseUrl: newUrl.trim(),
          priority: newPriority,
          apiKey: newKey.trim() || undefined,
        }),
      });
      setNewName('');
      setNewKey('');
      setShowAdd(false);
      setFeedback({ type: 'ok', text: 'Provider registered. Credentials encrypted at rest with AES-256-GCM.' });
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleDelete(p: ProviderSummary) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    try {
      await apiFetch(`/admin/providers/${p.id}`, { method: 'DELETE', requireAdmin: true });
      setFeedback({ type: 'ok', text: `Removed provider ${p.name}.` });
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Providers
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Modular upstream adapters with AES-256-GCM encrypted credential storage and strict URL host validation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!isAdmin) {
              onRequireAdmin();
              return;
            }
            setShowAdd((v) => !v);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors whitespace-nowrap shrink-0"
        >
          {isAdmin ? <Plus className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {showAdd ? 'Cancel' : 'Add Provider'}
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddProvider}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Register Upstream Provider</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Display Name</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="OpenRouter Secondary"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Adapter Type</label>
              <select
                value={newType}
                onChange={(e) => {
                  const t = e.target.value as typeof newType;
                  setNewType(t);
                  if (t === 'openrouter') setNewUrl('https://openrouter.ai/api/v1');
                  if (t === 'ollama') setNewUrl('http://127.0.0.1:11434');
                  if (t === 'vllm') setNewUrl('http://127.0.0.1:8000');
                  if (t === 'anthropic') setNewUrl('https://api.anthropic.com');
                  if (t === 'openai') setNewUrl('https://api.openai.com/v1');
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="openrouter">OpenRouter</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="vllm">vLLM (Local)</option>
                <option value="anthropic">Anthropic API (Paid)</option>
                <option value="openai">OpenAI API (Paid)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Base URL</label>
              <input
                type="url"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Priority (1 = highest)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={newPriority}
                onChange={(e) => setNewPriority(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {newType !== 'ollama' && newType !== 'vllm' && (
            <div className="max-w-md">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Upstream API Credential (optional; encrypted on server, never returned to browser)
              </label>
              <input
                type="password"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder="Stored via AES-256-GCM"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
            >
              Save Provider
            </button>
          </div>
        </form>
      )}

      <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {providers.map((p) => {
          const cb = circuitBreakers.find((c) => c.providerId === p.id);
          const healthColor =
            p.healthStatus === 'healthy'
              ? 'text-emerald-700 dark:text-emerald-400'
              : p.healthStatus === 'degraded'
                ? 'text-amber-700 dark:text-amber-400'
                : p.healthStatus === 'offline'
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-slate-500 dark:text-slate-400';

          return (
            <div key={p.id} className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{p.name}</h3>
                  <span className="text-xs text-slate-400">·</span>
                  <span className={`text-xs font-medium ${healthColor}`}>
                    {p.healthStatus === 'healthy'
                      ? 'Healthy'
                      : p.healthStatus === 'degraded'
                        ? 'Degraded'
                        : p.healthStatus === 'offline'
                          ? 'Offline'
                          : p.healthStatus === 'unconfigured'
                            ? 'Unconfigured'
                            : 'Not Probed'}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                    Circuit {cb?.state || 'CLOSED'}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    P{p.priority}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{p.healthMessage}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {p.quotaStatus.tier} · {p.quotaStatus.note} · Concurrency cap: {p.maxConcurrentRequests} · Cooldown: {p.cooldownSeconds}s · Last check: {formatRelativeTime(p.lastHealthCheckAt)}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleEnabled(p)}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  {p.enabled ? 'Disable' : 'Enable'}
                </button>
                <button
                  type="button"
                  disabled={testingId === p.id}
                  onClick={() => runHealthProbe(p.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="h-3 w-3" />
                  {testingId === p.id ? 'Checking...' : 'Test Connection'}
                </button>
                {p.id !== 'prov_gemini' && (
                  <button
                    type="button"
                    onClick={() => handleDelete(p)}
                    className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    aria-label={`Delete ${p.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
