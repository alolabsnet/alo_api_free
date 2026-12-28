import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Play,
  Trash2,
  Lock,
  Search,
  RefreshCw,
  ExternalLink,
  KeyRound,
  CheckCircle2,
  X,
  Server,
  PlugZap,
} from 'lucide-react';
import type {
  ProviderSummary,
  CircuitBreakerItem,
  ProviderPresetItem,
  ProviderPresetCategory,
} from '../types';
import { apiFetch, formatRelativeTime } from '../api';

interface ProvidersViewProps {
  providers: ProviderSummary[];
  circuitBreakers: CircuitBreakerItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => Promise<void>;
}

const CATEGORIES: Array<'All' | ProviderPresetCategory> = [
  'All',
  'Free-Tier Cloud',
  'Multi-Model Router',
  'Local / Self-Hosted',
  'Frontier & Paid',
  'Compatible Proxy',
];

function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '#';
  } catch {
    return '#';
  }
}

function tierLabel(tier: ProviderPresetItem['tier']): string {
  if (tier === 'free_tier') return 'Free Tier';
  if (tier === 'free_and_paid') return 'Free + Paid';
  if (tier === 'local') return 'Local / No Key';
  return 'Paid API';
}

export function ProvidersView({
  providers,
  circuitBreakers,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: ProvidersViewProps) {
  const [presets, setPresets] = useState<ProviderPresetItem[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<'All' | ProviderPresetCategory>('All');
  const [query, setQuery] = useState('');

  const [testingId, setTestingId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [updatingKeyId, setUpdatingKeyId] = useState<string | null>(null);
  const [inlineKeyValue, setInlineKeyValue] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [seedingFree, setSeedingFree] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<ProviderPresetItem | null>(null);

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<ProviderSummary['type']>('openai');
  const [newUrl, setNewUrl] = useState('https://api.groq.com/openai/v1');
  const [newKey, setNewKey] = useState('');
  const [newPriority, setNewPriority] = useState(5);
  const [newIsLocal, setNewIsLocal] = useState(false);
  const [newRequiresKey, setNewRequiresKey] = useState(true);

  async function loadPresets() {
    try {
      const res = await apiFetch<{ count: number; presets: ProviderPresetItem[] }>('/api/providers/presets');
      setPresets(res.presets || []);
    } catch (err) {
      setFeedback({ type: 'err', text: `Failed to load provider catalog: ${(err as Error).message}` });
    } finally {
      setPresetsLoading(false);
    }
  }

  useEffect(() => {
    void loadPresets();
  }, [providers.length]);

  const filteredPresets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return presets.filter((preset) => {
      if (activeCategory !== 'All' && preset.category !== activeCategory) return false;
      if (!q) return true;
      return (
        preset.name.toLowerCase().includes(q) ||
        preset.presetId.toLowerCase().includes(q) ||
        preset.category.toLowerCase().includes(q) ||
        preset.freeTierSummary.toLowerCase().includes(q) ||
        preset.baseUrl.toLowerCase().includes(q)
      );
    });
  }, [presets, activeCategory, query]);

  const connectedCounts = useMemo(() => {
    const freeCatalogList = presets.filter(
      (p) => p.presetId !== 'custom_openai' && (p.tier === 'free_tier' || p.tier === 'free_and_paid' || p.tier === 'local')
    );
    return {
      total: providers.length,
      healthy: providers.filter((p) => p.healthStatus === 'healthy').length,
      configured: providers.filter((p) => !p.requiresApiKey || p.hasStoredCredential || p.hasEnvKey).length,
      freeCatalog: freeCatalogList.length,
      missingFree: freeCatalogList.filter((p) => !p.alreadyAdded).length,
    };
  }, [providers, presets]);

  async function handleSeedAllFree() {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setSeedingFree(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ addedCount: number; skippedCount: number }>('/admin/providers/seed-free', {
        method: 'POST',
        requireAdmin: true,
      });
      setFeedback({
        type: 'ok',
        text:
          res.addedCount > 0
            ? `Added ${res.addedCount} free & local provider presets. Add your API keys where required (or click Test on no-auth engines like Ollama, Pollinations.ai & LLM7.io).`
            : 'All free & local provider presets are already connected.',
      });
      await onUpdated();
      await loadPresets();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSeedingFree(false);
    }
  }

  function openConnectModal(preset: ProviderPresetItem | null) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setFeedback(null);
    setSelectedPreset(preset);
    if (preset) {
      setNewName(preset.name);
      setNewType(preset.adapterType);
      setNewUrl(preset.baseUrl);
      setNewPriority(preset.defaultPriority);
      setNewIsLocal(preset.isLocal);
      setNewRequiresKey(preset.requiresApiKey);
    } else {
      setNewName('Custom OpenAI-Compatible API');
      setNewType('openai');
      setNewUrl('https://');
      setNewPriority(10);
      setNewIsLocal(false);
      setNewRequiresKey(true);
    }
    setNewKey('');
    setShowAdd(true);
  }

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

  async function runDiscoverModels(provider: ProviderSummary) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setDiscoveringId(provider.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        summary: Array<{ providerId: string; count: number; message: string; error?: string }>;
      }>('/admin/models/discover', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({ providerId: provider.id }),
      });
      const entry = res.summary[0];
      if (!entry || entry.error) {
        setFeedback({ type: 'err', text: `${provider.name}: ${entry?.error || 'Model discovery failed.'}` });
      } else {
        setFeedback({
          type: 'ok',
          text: `${provider.name}: ${entry.message} (+${entry.count} newly registered as pending review).`,
        });
      }
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setDiscoveringId(null);
    }
  }

  async function runFinishConnect(provider: ProviderSummary) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setFinishingId(provider.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        healthStatus: string | null;
        discoveredCount: number;
        registeredCount: number;
        message: string;
      }>(`/admin/providers/${provider.id}/finish-connect`, {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({ healthCheck: true, discover: true }),
      });
      setFeedback({
        type: res.healthStatus === 'healthy' || res.healthStatus === 'unknown' ? 'ok' : 'err',
        text: `${provider.name}: health=${res.healthStatus ?? 'skipped'}, discovered ${res.discoveredCount} model(s), registered ${res.registeredCount} new. ${res.message || ''}`,
      });
      await onUpdated();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setFinishingId(null);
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

  async function handleSaveInlineKey(p: ProviderSummary) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    const trimmed = inlineKeyValue.trim();
    if (!trimmed) {
      setFeedback({ type: 'err', text: 'Paste an API key before saving.' });
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(`/admin/providers/${p.id}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ apiKey: trimmed }),
      });
      setUpdatingKeyId(null);
      setInlineKeyValue('');
      setFeedback({
        type: 'ok',
        text: `Encrypted API key saved for ${p.name}. Run Test Connection or Discover Models to verify live access.`,
      });
      await onUpdated();
      await loadPresets();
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
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        provider: ProviderSummary;
        health: { status: string; message: string; latencyMs: number } | null;
        discoveredCount: number;
        discoveryMessage: string | null;
      }>('/admin/providers', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({
          name: newName.trim(),
          type: newType,
          baseUrl: newUrl.trim(),
          priority: newPriority,
          apiKey: newKey.trim() || undefined,
          presetId: selectedPreset?.presetId,
          isLocal: newIsLocal,
          requiresApiKey: newRequiresKey,
          autoProbe: true,
        }),
      });
      setNewName('');
      setNewKey('');
      setSelectedPreset(null);
      setShowAdd(false);

      const parts = [`Added ${res.provider.name}.`];
      if (res.health) {
        parts.push(`Probe: ${res.health.message} (${res.health.latencyMs} ms).`);
      } else if (res.provider.requiresApiKey && !res.provider.hasStoredCredential) {
        parts.push('Add an API key anytime to run live probing and model discovery.');
      }
      if (res.discoveredCount > 0) {
        parts.push(`Discovered +${res.discoveredCount} models (pending review in Models).`);
      } else if (res.discoveryMessage) {
        parts.push(res.discoveryMessage);
      }

      setFeedback({
        type: res.health && res.health.status !== 'healthy' ? 'err' : 'ok',
        text: parts.join(' '),
      });
      await onUpdated();
      await loadPresets();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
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
      await loadPresets();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Providers
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Connect free-tier cloud APIs, multi-model routers, local engines, or paid frontier endpoints with AES-256-GCM encrypted keys and live model discovery.
          </p>
          <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
            {connectedCounts.total} connected · {connectedCounts.configured} configured · {connectedCounts.healthy} healthy · {presets.length} presets ({connectedCounts.freeCatalog} free / local)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {connectedCounts.missingFree > 0 && (
            <button
              type="button"
              disabled={seedingFree}
              onClick={handleSeedAllFree}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#101D50] dark:text-blue-200 bg-[#EEF4FD] dark:bg-[#1454B8]/18 border border-[#C6DAF7] dark:border-[#1E3A6D] rounded-lg hover:bg-[#DCE9FB] dark:hover:bg-[#1454B8]/30 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {isAdmin ? <Plus className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {seedingFree ? 'Adding...' : `Add All Free & Local (${connectedCounts.missingFree})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => openConnectModal(null)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#101D50] dark:bg-[#3B82F6] rounded-lg hover:bg-[#17286A] dark:hover:bg-[#2563EB] transition-colors whitespace-nowrap"
          >
            {isAdmin ? <Plus className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            Custom OpenAI-Compatible
          </button>
        </div>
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
          className="rounded-xl border border-[#93B9EE] dark:border-[#1E3A6D] bg-white dark:bg-[#111830] p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                {selectedPreset ? `Connect ${selectedPreset.name}` : 'Add Custom OpenAI-Compatible Provider'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedPreset
                  ? selectedPreset.freeTierSummary
                  : 'Connect any HTTPS OpenAI-compatible endpoint (or local engine) with encrypted key storage.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAdd(false);
                setSelectedPreset(null);
              }}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
              aria-label="Close provider form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Display Name</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Groq Free Tier"
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs text-[#101D50] dark:text-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Adapter Type</label>
              <select
                value={newType}
                onChange={(e) => {
                  const t = e.target.value as ProviderSummary['type'];
                  setNewType(t);
                  if (t === 'ollama' || t === 'vllm') {
                    setNewIsLocal(true);
                    setNewRequiresKey(false);
                  }
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs text-[#101D50] dark:text-slate-100"
              >
                <option value="openai">OpenAI-Compatible API</option>
                <option value="openrouter">OpenRouter</option>
                <option value="gemini">Google Gemini API</option>
                <option value="anthropic">Anthropic Messages API</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="vllm">vLLM / Local Engine</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Base URL</label>
              <input
                type="url"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono text-[#101D50] dark:text-slate-100"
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
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono tabular-nums text-[#101D50] dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-end">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {newRequiresKey ? 'API Key (encrypted at rest via AES-256-GCM)' : 'API Key (optional for local/no-auth engine)'}
                </label>
                {selectedPreset?.keysUrl && (
                  <a
                    href={safeHref(selectedPreset.keysUrl)}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline"
                  >
                    Get API Key
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <input
                type="password"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder={selectedPreset?.envVarHint ? `Paste key (${selectedPreset.envVarHint})` : 'Paste API key (never returned to browser)'}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono text-[#101D50] dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsLocal}
                    onChange={(e) => setNewIsLocal(e.target.checked)}
                    className="rounded border-slate-300 dark:border-[#33446D]"
                  />
                  Local / self-hosted
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRequiresKey}
                    onChange={(e) => setNewRequiresKey(e.target.checked)}
                    className="rounded border-slate-300 dark:border-[#33446D]"
                  />
                  Requires key
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAdd(false);
                    setSelectedPreset(null);
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-[#E2E8F0] dark:border-[#33446D] rounded-lg hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1454B8] hover:bg-[#0F459A] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {submitting ? 'Probing & Discovering...' : 'Save, Probe & Discover Models'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Connected Providers */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-2">
          <Server className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          Connected Providers ({providers.length})
        </h2>
        <div className="divide-y divide-[#E2E8F0] dark:divide-[#23304F] rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          {providers.map((p) => {
            const cb = circuitBreakers.find((c) => c.providerId === p.id);
            const hasKey = p.hasStoredCredential || p.hasEnvKey;
            const healthColor =
              p.healthStatus === 'healthy'
                ? 'text-emerald-700 dark:text-emerald-400'
                : p.healthStatus === 'degraded'
                  ? 'text-amber-700 dark:text-amber-400'
                  : p.healthStatus === 'offline'
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-slate-500 dark:text-slate-400';

            return (
              <div key={p.id} className="p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{p.name}</h3>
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
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {!p.requiresApiKey ? 'No key required' : hasKey ? 'Key configured' : 'Missing key'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{p.healthMessage}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 break-all">
                      {p.baseUrl ? `${p.baseUrl} · ` : ''}
                      {p.quotaStatus.tier} · Concurrency {p.maxConcurrentRequests} · Cooldown {p.cooldownSeconds}s · Last check {formatRelativeTime(p.lastHealthCheckAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {p.requiresApiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!isAdmin) {
                            onRequireAdmin();
                            return;
                          }
                          setUpdatingKeyId(updatingKeyId === p.id ? null : p.id);
                          setInlineKeyValue('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] dark:border-[#33446D] text-slate-700 dark:text-slate-200 rounded-lg hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors whitespace-nowrap"
                      >
                        <KeyRound className="h-3 w-3" />
                        {hasKey ? 'Update Key' : 'Add Key'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={discoveringId === p.id}
                      onClick={() => runDiscoverModels(p)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] dark:border-[#33446D] text-slate-700 dark:text-slate-200 rounded-lg hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3 w-3 ${discoveringId === p.id ? 'animate-spin' : ''}`} />
                      {discoveringId === p.id ? 'Discovering...' : 'Discover Models'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleEnabled(p)}
                      className="px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] dark:border-[#33446D] text-slate-700 dark:text-slate-200 rounded-lg hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors whitespace-nowrap"
                    >
                      {p.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      disabled={finishingId === p.id}
                      onClick={() => runFinishConnect(p)}
                      title="Health-check, discover models and register them in one step"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-500 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <PlugZap className="h-3 w-3" />
                      {finishingId === p.id ? 'Connecting...' : 'Finish connect'}
                    </button>
                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => runHealthProbe(p.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#101D50] dark:bg-slate-100 text-white dark:text-[#101D50] rounded-lg hover:bg-[#17286A] dark:hover:bg-white transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      {testingId === p.id ? 'Checking...' : 'Test'}
                    </button>
                    {p.id !== 'prov_gemini' && (
                      <button
                        type="button"
                        onClick={() => handleDelete(p)}
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-slate-100 dark:hover:bg-[#17213F] transition-colors"
                        aria-label={`Delete ${p.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {updatingKeyId === p.id && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100 dark:border-[#23304F]">
                    <input
                      type="password"
                      value={inlineKeyValue}
                      onChange={(e) => setInlineKeyValue(e.target.value)}
                      placeholder={`Enter new API key for ${p.name} (encrypted via AES-256-GCM)`}
                      className="flex-1 rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-1.5 text-xs font-mono text-[#101D50] dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveInlineKey(p)}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1454B8] hover:bg-[#0F459A] rounded-lg transition-colors whitespace-nowrap"
                    >
                      Save Encrypted Key
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUpdatingKeyId(null);
                        setInlineKeyValue('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-[#E2E8F0] dark:border-[#33446D] rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* OmniRoute / OpenRouter-Style Universal Provider Catalog */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
              Universal Provider Catalog ({presets.length})
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              One-click presets for free-tier cloud APIs, multi-model routers, local engines, paid frontier APIs, and OmniRoute/FreeLLMAPI/LiteLLM proxies.
            </p>
          </div>
          <div className="relative w-full lg:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Groq, Cerebras, DeepSeek, Ollama..."
              className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] pl-9 pr-3 py-2 text-xs text-[#101D50] dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] dark:border-[#23304F] pb-3">
          {CATEGORIES.map((cat) => {
            const active = activeCategory === cat;
            const count =
              cat === 'All' ? presets.length : presets.filter((p) => p.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#101D50] dark:bg-[#3B82F6] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#17213F]'
                }`}
              >
                {cat} <span className="opacity-70 font-mono tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>

        {presetsLoading ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-8">Loading provider presets...</div>
        ) : filteredPresets.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-8">
            No providers match your current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredPresets.map((preset) => (
              <div
                key={preset.presetId}
                className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 truncate">
                        {preset.name}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {preset.category} · {tierLabel(preset.tier)}
                      </p>
                    </div>
                    {preset.alreadyAdded && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {preset.configured ? 'Connected' : 'Added'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {preset.freeTierSummary}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                    {preset.baseUrl}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-[#23304F]">
                  <div className="flex items-center gap-3 text-[11px]">
                    <a
                      href={safeHref(preset.keysUrl)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-[#1454B8] dark:text-[#60A5FA] hover:underline font-medium"
                    >
                      Get Key
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={safeHref(preset.docsUrl)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      Docs
                    </a>
                  </div>
                  <button
                    type="button"
                    onClick={() => openConnectModal(preset)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-slate-800 dark:text-slate-100 hover:bg-[#101D50] hover:text-white dark:hover:bg-[#2563EB] dark:hover:border-[#60A5FA] transition-colors whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    {preset.alreadyAdded ? 'Add Account' : 'Connect'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
