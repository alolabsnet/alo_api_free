import React, { useMemo, useState } from 'react';
import { ExternalLink, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import type { EcosystemCategory, EcosystemResourceItem } from '../types';
import { apiFetch } from '../api';

interface EcosystemViewProps {
  resources: EcosystemResourceItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => void;
}

const CATEGORIES: { id: 'all' | EcosystemCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'free_apis', label: 'Free APIs & Gateways' },
  { id: 'ai_agents', label: 'AI Agents & MCP' },
  { id: 'voice_audio', label: 'Voice & Live Audio' },
  { id: 'video_music', label: 'Video, Avatar & Music' },
  { id: 'marketing_seo', label: 'Marketing & SEO' },
  { id: 'email_messaging', label: 'Email, SMS & Chat' },
  { id: 'mobile_ui_dev', label: 'Mobile, UI & Dev' },
];

const CATEGORY_LABEL: Record<EcosystemCategory, string> = {
  free_apis: 'Free APIs & Gateways',
  ai_agents: 'AI Agents & MCP',
  voice_audio: 'Voice & Live Audio',
  video_music: 'Video, Avatar & Music',
  marketing_seo: 'Marketing & SEO',
  email_messaging: 'Email, SMS & Chat',
  mobile_ui_dev: 'Mobile, UI & Dev',
};

const STATUS_STYLE: Record<EcosystemResourceItem['status'], string> = {
  approved: 'text-emerald-700 dark:text-emerald-400',
  reference: 'text-slate-600 dark:text-slate-400',
  needs_review: 'text-amber-700 dark:text-amber-400',
};

const STATUS_LABEL: Record<EcosystemResourceItem['status'], string> = {
  approved: 'Approved',
  reference: 'Reference',
  needs_review: 'Needs review',
};

function safeHref(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // invalid
  }
  return '#';
}

export function EcosystemView({
  resources,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: EcosystemViewProps) {
  const [category, setCategory] = useState<'all' | EcosystemCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pinned' | EcosystemResourceItem['status']>('all');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add resource form state
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState<EcosystemCategory>('ai_agents');
  const [newKind, setNewKind] = useState<EcosystemResourceItem['kind']>('repo');
  const [newStatus, setNewStatus] = useState<EcosystemResourceItem['status']>('reference');
  const [newNotes, setNewNotes] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...resources]
      .filter((r) => (category === 'all' ? true : r.category === category))
      .filter((r) => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'pinned') return r.pinned;
        return r.status === statusFilter;
      })
      .filter((r) => {
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.url.toLowerCase().includes(q) ||
          r.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  }, [resources, category, statusFilter, query]);

  const approvedCount = resources.filter((r) => r.status === 'approved').length;
  const pinnedCount = resources.filter((r) => r.pinned).length;
  const reviewCount = resources.filter((r) => r.status === 'needs_review').length;

  function ensureAdmin(): boolean {
    if (!isAdmin) {
      onRequireAdmin();
      return false;
    }
    return true;
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusyId('add');
    try {
      await apiFetch('/admin/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          url: newUrl.trim(),
          category: newCategory,
          kind: newKind,
          status: newStatus,
          notes: newNotes.trim(),
        }),
        requireAdmin: true,
      });
      setNewName('');
      setNewUrl('');
      setNewNotes('');
      setShowAdd(false);
      setNotice({ type: 'ok', text: 'Resource added to Ecosystem Hub.' });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function togglePin(item: EcosystemResourceItem) {
    if (!ensureAdmin()) return;
    setBusyId(item.id);
    try {
      await apiFetch(`/admin/ecosystem/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !item.pinned }),
        requireAdmin: true,
      });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(item: EcosystemResourceItem, status: EcosystemResourceItem['status']) {
    if (!ensureAdmin()) return;
    setBusyId(item.id);
    try {
      await apiFetch(`/admin/ecosystem/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
        requireAdmin: true,
      });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function removeItem(item: EcosystemResourceItem) {
    if (!ensureAdmin()) return;
    setBusyId(item.id);
    try {
      await apiFetch(`/admin/ecosystem/${item.id}`, {
        method: 'DELETE',
        requireAdmin: true,
      });
      setNotice({ type: 'ok', text: `Removed ${item.name}.` });
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Ecosystem Hub
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Curated, deduplicated catalog of repositories, MCP servers, local inference tools, audio/video stacks, and marketing utilities.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (ensureAdmin()) setShowAdd((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {showAdd ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showAdd ? 'Close Form' : 'Add Resource'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
        <span>
          {resources.length} curated · {approvedCount} approved · {pinnedCount} pinned · {reviewCount} needs review
        </span>
        <span>Showing {filtered.length} matching items</span>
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

      {showAdd && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Add Ecosystem Resource</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Name</span>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Repository or tool name"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1 text-xs lg:col-span-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">URL (https:// or http://)</span>
              <input
                required
                type="url"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://github.com/org/repo"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Category</span>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as EcosystemCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Type</span>
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as EcosystemResourceItem['kind'])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="repo">Repository</option>
                <option value="site">Website</option>
                <option value="docs">Docs</option>
                <option value="tool">Tool / MCP</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Review status</span>
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as EcosystemResourceItem['status'])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="approved">Approved</option>
                <option value="reference">Reference</option>
                <option value="needs_review">Needs review</option>
              </select>
            </label>
            <label className="space-y-1 text-xs lg:col-span-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">Notes</span>
              <input
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="How this supports ALO Labs workflows"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busyId === 'add'}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-teal-600 text-white hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-50"
            >
              Save Resource
            </button>
          </div>
        </form>
      )}

      {/* Search + Category & Status filters */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, URL, or notes..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shrink-0"
          >
            <option value="all">All statuses</option>
            <option value="pinned">Pinned only</option>
            <option value="approved">Approved</option>
            <option value="reference">Reference</option>
            <option value="needs_review">Needs review</option>
          </select>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                category === c.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Resource Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No resources match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                  <th className="px-5 py-3">Resource</th>
                  <th className="px-4 py-3">Category · Type</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-5 py-3.5">
                      <a
                        href={safeHref(item.url)}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400"
                      >
                        {item.name}
                        <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
                      </a>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 max-w-xs truncate">
                        {item.url}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {CATEGORY_LABEL[item.category]} · {item.kind}
                    </td>
                    <td className="px-4 py-3.5">
                      {isAdmin ? (
                        <select
                          value={item.status}
                          disabled={busyId === item.id}
                          onChange={(e) => changeStatus(item, e.target.value as EcosystemResourceItem['status'])}
                          className={`bg-transparent text-xs font-medium focus:outline-none cursor-pointer ${STATUS_STYLE[item.status]}`}
                        >
                          <option value="approved" className="text-slate-900">Approved</option>
                          <option value="reference" className="text-slate-900">Reference</option>
                          <option value="needs_review" className="text-slate-900">Needs review</option>
                        </select>
                      ) : (
                        <span className={`font-medium ${STATUS_STYLE[item.status]}`}>
                          {STATUS_LABEL[item.status]}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 max-w-sm">
                      {item.notes || '—'}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => togglePin(item)}
                        title={item.pinned ? 'Unpin resource' : 'Pin resource'}
                        className={`p-1.5 disabled:opacity-40 ${
                          item.pinned
                            ? 'text-teal-700 dark:text-teal-400'
                            : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => removeItem(item)}
                        title="Remove resource"
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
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

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Safety & curation note: Duplicate links, adult-content repositories, offensive password-cracking tools, and shortened promotional links were excluded from the seeded catalog. Entries with truncated URLs or requiring license/ToS verification are marked <span className="font-medium text-amber-700 dark:text-amber-400">Needs review</span>. Bookmarking an entry does not activate any external integration or credential.
      </p>
    </div>
  );
}
