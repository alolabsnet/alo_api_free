import React, { useState } from 'react';
import { Plus, Copy, Check, Ban, RotateCcw, Trash2, Lock } from 'lucide-react';
import type { ApiKeyItem } from '../types';
import { apiFetch, formatRelativeTime } from '../api';

interface KeysViewProps {
  apiKeys: ApiKeyItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => Promise<void>;
}

export function KeysView({ apiKeys, isAdmin, onRequireAdmin, onUpdated }: KeysViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [ownerLabel, setOwnerLabel] = useState('Personal / Claude Code');
  const [rateLimitRpm, setRateLimitRpm] = useState(30);
  const [dailyTokenLimit, setDailyTokenLimit] = useState(250000);
  const [allowPaidModels, setAllowPaidModels] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<string>('90');
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setError(null);
    setRevealedSecret(null);
    try {
      const res = await apiFetch<{ secret: string }>('/admin/keys', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({
          name: name.trim(),
          ownerLabel: ownerLabel.trim(),
          rateLimitRpm,
          dailyTokenLimit,
          allowPaidModels,
          expiresInDays: expiresInDays ? Number(expiresInDays) : null,
        }),
      });
      setRevealedSecret(res.secret);
      setName('');
      setShowCreate(false);
      await onUpdated();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleRevoke(key: ApiKeyItem) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    try {
      await apiFetch(`/admin/keys/${key.id}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ status: key.status === 'active' ? 'revoked' : 'active' }),
      });
      await onUpdated();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelete(key: ApiKeyItem) {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    try {
      await apiFetch(`/admin/keys/${key.id}`, { method: 'DELETE', requireAdmin: true });
      await onUpdated();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function copySecret() {
    if (!revealedSecret) return;
    await navigator.clipboard.writeText(revealedSecret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            API Keys
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Single unified <span className="font-mono text-xs">sk-alo-ai-...</span> key system compatible with Bearer and Anthropic <span className="font-mono text-xs">x-api-key</span> headers. Hashed with SHA-256 at rest.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!isAdmin) {
              onRequireAdmin();
              return;
            }
            setShowCreate((v) => !v);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors whitespace-nowrap shrink-0"
        >
          {isAdmin ? <Plus className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {showCreate ? 'Cancel' : 'Create API Key'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {revealedSecret && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5 space-y-3">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              API Key Created — Copy Now
            </h2>
            <p className="text-xs text-emerald-800 dark:text-emerald-300">
              This full secret is displayed exactly once. Only its SHA-256 hash is stored on the server.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <code className="flex-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
              {revealedSecret}
            </code>
            <button
              type="button"
              onClick={copySecret}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy Key'}
            </button>
          </div>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Issue New ALO Gateway Key</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Key Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Claude Code Workstation"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Owner / Label</label>
              <input
                type="text"
                value={ownerLabel}
                onChange={(e) => setOwnerLabel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Expires In (days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                placeholder="Leave blank for no expiry"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Rate Limit (RPM)</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={rateLimitRpm}
                onChange={(e) => setRateLimitRpm(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Daily Token Cap</label>
              <input
                type="number"
                min={1000}
                max={50000000}
                step={1000}
                value={dailyTokenLimit}
                onChange={(e) => setDailyTokenLimit(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowPaidModels}
                onChange={(e) => setAllowPaidModels(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-teal-600"
              />
              Permit explicit paid models on this key
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap"
            >
              Generate Secret Key
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
              <tr>
                <th className="px-5 py-2.5 font-medium">Key / Owner</th>
                <th className="px-4 py-2.5 font-medium">Prefix</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Limits</th>
                <th className="px-4 py-2.5 font-medium text-right">Usage</th>
                <th className="px-5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {apiKeys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                    No API keys issued yet. Create one to test <span className="font-mono">/v1/messages</span> or <span className="font-mono">/v1/chat/completions</span>.
                  </td>
                </tr>
              ) : (
                apiKeys.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{k.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {k.ownerLabel} · Paid: {k.allowPaidModels ? 'Allowed' : 'Blocked'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {k.prefix}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`font-medium capitalize ${
                          k.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {k.status}
                      </span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{formatRelativeTime(k.lastUsedAt)}</span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {k.rateLimitRpm} rpm · {(k.dailyTokenLimit / 1000).toFixed(0)}k/d
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {k.totalRequests} req · {k.totalTokens.toLocaleString()} tok
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleRevoke(k)}
                          className="p-1.5 text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          title={k.status === 'active' ? 'Revoke key' : 'Reactivate key'}
                        >
                          {k.status === 'active' ? <Ban className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(k)}
                          className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          title="Delete key"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
