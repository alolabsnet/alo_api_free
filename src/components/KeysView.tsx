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
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-line pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground ">
            API Keys
          </h1>
          <p className="text-sm text-foreground ">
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-on-primary bg-primary rounded-lg hover:bg-secondary transition-colors whitespace-nowrap shrink-0"
        >
          {isAdmin ? <Plus className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {showCreate ? 'Cancel' : 'Create API Key'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-error/40 bg-error-soft px-4 py-3 text-xs text-error ">
          {error}
        </div>
      )}

      {revealedSecret && (
        <div className="rounded-xl border border-success/40 bg-success-soft p-5 space-y-3">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-success ">
              API Key Created — Copy Now
            </h2>
            <p className="text-xs text-success ">
              This full secret is displayed exactly once. Only its SHA-256 hash is stored on the server.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <code className="flex-1 rounded-lg border border-success/40 bg-surface px-3 py-2.5 text-xs font-mono text-foreground break-all">
              {revealedSecret}
            </code>
            <button
              type="button"
              onClick={copySecret}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-success hover:bg-success text-on-primary rounded-lg transition-colors whitespace-nowrap shrink-0"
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
          className="rounded-xl border border-line bg-surface p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-foreground ">Issue New ALO Gateway Key</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Key Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Claude Code Workstation"
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs text-foreground "
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Owner / Label</label>
              <input
                type="text"
                value={ownerLabel}
                onChange={(e) => setOwnerLabel(e.target.value)}
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs text-foreground "
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Expires In (days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                placeholder="Leave blank for no expiry"
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs font-mono tabular-nums text-foreground "
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Rate Limit (RPM)</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={rateLimitRpm}
                onChange={(e) => setRateLimitRpm(Number(e.target.value))}
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs font-mono tabular-nums text-foreground "
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Daily Token Cap</label>
              <input
                type="number"
                min={1000}
                max={50000000}
                step={1000}
                value={dailyTokenLimit}
                onChange={(e) => setDailyTokenLimit(Number(e.target.value))}
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs font-mono tabular-nums text-foreground "
              />
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={allowPaidModels}
                onChange={(e) => setAllowPaidModels(e.target.checked)}
                className="rounded border-line-strong text-brand"
              />
              Permit explicit paid models on this key
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-on-primary bg-primary hover:bg-primary rounded-lg transition-colors whitespace-nowrap"
            >
              Generate Secret Key
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
              <tr>
                <th className="px-5 py-2.5 font-medium">Key / Owner</th>
                <th className="px-4 py-2.5 font-medium">Prefix</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Limits</th>
                <th className="px-4 py-2.5 font-medium text-right">Usage</th>
                <th className="px-5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line ">
              {apiKeys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted ">
                    No API keys issued yet. Create one to test <span className="font-mono">/v1/messages</span> or <span className="font-mono">/v1/chat/completions</span>.
                  </td>
                </tr>
              ) : (
                apiKeys.map((k) => (
                  <tr key={k.id} className="hover:bg-surface-subtle/70 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-foreground ">{k.name}</div>
                      <div className="text-[11px] text-muted ">
                        {k.ownerLabel} · Paid: {k.allowPaidModels ? 'Allowed' : 'Blocked'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-foreground whitespace-nowrap">
                      {k.prefix}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`font-medium capitalize ${
                          k.status === 'active'
                            ? 'text-success '
                            : 'text-error '
                        }`}
                      >
                        {k.status}
                      </span>
                      <span className="text-muted mx-1.5">·</span>
                      <span className="text-muted ">{formatRelativeTime(k.lastUsedAt)}</span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                      {k.rateLimitRpm} rpm · {(k.dailyTokenLimit / 1000).toFixed(0)}k/d
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                      {k.totalRequests} req · {k.totalTokens.toLocaleString()} tok
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleRevoke(k)}
                          className="p-1.5 text-muted hover:text-warning rounded-md hover:bg-surface-subtle transition-colors"
                          title={k.status === 'active' ? 'Revoke key' : 'Reactivate key'}
                        >
                          {k.status === 'active' ? <Ban className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(k)}
                          className="p-1.5 text-muted hover:text-error rounded-md hover:bg-surface-subtle transition-colors"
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
