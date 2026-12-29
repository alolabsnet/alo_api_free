import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Bookmark,
  Check,
  ExternalLink,
  LogOut,
  Pin,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  EcosystemCategory,
  EcosystemProfile,
  EcosystemResourceItem,
  EcosystemSubmissionItem,
  NavSection,
} from '../types';
import { apiFetch, getUserToken, setUserToken } from '../api';
import { FreeAlternativesDirectory } from './FreeAlternativesDirectory';
import { FREE_ALTERNATIVES_DIRECTORY } from '../data/freeAlternativesDirectory';

interface EcosystemViewProps {
  resources: EcosystemResourceItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => void;
  onNavigate?: (section: NavSection) => void;
}

const CATEGORIES: { id: 'all' | EcosystemCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'free_apis', label: 'Free APIs & Models' },
  { id: 'ai_agents', label: 'AI Agents & Skills' },
  { id: 'dev_infra', label: 'Dev, DB & Hosting' },
  { id: 'security_oss', label: 'Auth, TLS & Security' },
  { id: 'voice_audio', label: 'Voice & Audio' },
  { id: 'video_music', label: 'Video & Music' },
  { id: 'marketing_seo', label: 'Marketing & SEO' },
  { id: 'email_messaging', label: 'Email & Messaging' },
  { id: 'mobile_ui_dev', label: 'Mobile, UI & Misc' },
];

const CATEGORY_LABEL: Record<EcosystemCategory, string> = {
  free_apis: 'Free APIs & Models',
  ai_agents: 'AI Agents & Skills',
  dev_infra: 'Dev, DB & Hosting',
  security_oss: 'Auth, TLS & Security',
  voice_audio: 'Voice & Audio',
  video_music: 'Video & Music',
  marketing_seo: 'Marketing & SEO',
  email_messaging: 'Email & Messaging',
  mobile_ui_dev: 'Mobile, UI & Misc',
};

const STACK_OPTIONS: { id: string; label: string }[] = [
  { id: 'free-apis', label: 'Free APIs' },
  { id: 'ai-agents', label: 'AI Agents' },
  { id: 'coding-agents', label: 'Coding Agents' },
  { id: 'local-llm', label: 'Local LLMs' },
  { id: 'typescript-react', label: 'TypeScript & React' },
  { id: 'python-ml', label: 'Python & ML' },
  { id: 'databases', label: 'Databases & Vector' },
  { id: 'devops-infra', label: 'DevOps & Cloud' },
  { id: 'self-hosting', label: 'Self-Hosting' },
  { id: 'security-auth', label: 'Auth & Security' },
  { id: 'voice-audio', label: 'Voice & Audio' },
  { id: 'video-music', label: 'Video & Music' },
  { id: 'marketing', label: 'Marketing & SEO' },
  { id: 'messaging', label: 'Email & Messaging' },
];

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

const SUB_STATUS_STYLE: Record<EcosystemSubmissionItem['status'], string> = {
  pending: 'text-amber-700 dark:text-amber-400',
  approved: 'text-emerald-700 dark:text-emerald-400',
  rejected: 'text-red-700 dark:text-red-400',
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

type HubTab = 'directory' | 'library' | 'picks' | 'saved' | 'submissions';

export function EcosystemView({
  resources,
  isAdmin,
  onRequireAdmin,
  onUpdated,
  onNavigate,
}: EcosystemViewProps) {
  const [hubTab, setHubTab] = useState<HubTab>('directory');
  const [category, setCategory] = useState<'all' | EcosystemCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pinned' | EcosystemResourceItem['status']>('all');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Member free account state (session token strictly in JS memory)
  const [profile, setProfile] = useState<EcosystemProfile | null>(null);
  const [mySubmissions, setMySubmissions] = useState<EcosystemSubmissionItem[]>([]);
  const [recommendations, setRecommendations] = useState<EcosystemResourceItem[]>([]);
  const [authModalMode, setAuthModalMode] = useState<'register' | 'login' | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authStack, setAuthStack] = useState<string[]>(['free-apis', 'coding-agents', 'typescript-react']);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Admin review queue
  const [adminSubmissions, setAdminSubmissions] = useState<EcosystemSubmissionItem[]>([]);

  // Community submission form state
  const [subName, setSubName] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subCategory, setSubCategory] = useState<EcosystemCategory>('free_apis');
  const [subKind, setSubKind] = useState<EcosystemResourceItem['kind']>('repo');
  const [subTags, setSubTags] = useState<string[]>(['free-apis']);
  const [subNotes, setSubNotes] = useState('');

  // Admin direct add resource form state
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState<EcosystemCategory>('ai_agents');
  const [newKind, setNewKind] = useState<EcosystemResourceItem['kind']>('repo');
  const [newStatus, setNewStatus] = useState<EcosystemResourceItem['status']>('reference');
  const [newNotes, setNewNotes] = useState('');

  const loadMemberProfile = useCallback(async () => {
    if (!getUserToken()) return;
    try {
      const res = await apiFetch<{
        account: EcosystemProfile;
        submissions: EcosystemSubmissionItem[];
        recommendations: EcosystemResourceItem[];
      }>('/api/account/me', { requireUser: true });
      setProfile(res.account);
      setMySubmissions(res.submissions);
      setRecommendations(res.recommendations);
    } catch {
      setUserToken(null);
      setProfile(null);
    }
  }, []);

  const loadAdminSubmissions = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await apiFetch<{ submissions: EcosystemSubmissionItem[] }>('/admin/ecosystem/submissions', {
        requireAdmin: true,
      });
      setAdminSubmissions(res.submissions);
    } catch {
      // ignore
    }
  }, [isAdmin]);

  useEffect(() => {
    loadMemberProfile();
  }, [loadMemberProfile]);

  useEffect(() => {
    if (hubTab === 'submissions' && isAdmin) {
      loadAdminSubmissions();
    }
  }, [hubTab, isAdmin, loadAdminSubmissions]);

  const savedSet = useMemo(() => new Set(profile?.savedResourceIds || []), [profile]);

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
          r.notes.toLowerCase().includes(q) ||
          (r.tags || []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  }, [resources, category, statusFilter, query]);

  const savedResources = useMemo(
    () => resources.filter((r) => savedSet.has(r.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [resources, savedSet]
  );

  // Local fallback preview picks for signed-out visitors exploring stack matching
  const previewStackPicks = useMemo(() => {
    const stackSet = new Set(authStack);
    return resources
      .filter((r) => (r.tags || []).some((t) => stackSet.has(t)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.status === 'approved') - Number(a.status === 'approved'))
      .slice(0, 12);
  }, [resources, authStack]);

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

  async function handleAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const endpoint = authModalMode === 'register' ? '/api/account/register' : '/api/account/login';
      const body =
        authModalMode === 'register'
          ? { email: authEmail.trim(), displayName: authName.trim(), password: authPassword, stack: authStack }
          : { email: authEmail.trim(), password: authPassword };
      const res = await apiFetch<{
        token: string;
        account: EcosystemProfile;
        submissions: EcosystemSubmissionItem[];
        recommendations: EcosystemResourceItem[];
      }>(endpoint, { method: 'POST', body: JSON.stringify(body) });
      setUserToken(res.token);
      setProfile(res.account);
      setMySubmissions(res.submissions);
      setRecommendations(res.recommendations);
      setAuthPassword('');
      setAuthModalMode(null);
      setNotice({
        type: 'ok',
        text:
          authModalMode === 'register'
            ? `Welcome, ${res.account.displayName}. Your free account is ready.`
            : `Signed in as ${res.account.displayName}.`,
      });
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAccountLogout() {
    try {
      await apiFetch('/api/account/logout', { method: 'POST', requireUser: true });
    } catch {
      // ignore
    }
    setUserToken(null);
    setProfile(null);
    setMySubmissions([]);
    setRecommendations([]);
    setNotice({ type: 'ok', text: 'Signed out of your free account.' });
  }

  async function toggleSaved(item: EcosystemResourceItem) {
    if (!profile) {
      setAuthError(null);
      setAuthModalMode('register');
      return;
    }
    setBusyId(`save_${item.id}`);
    try {
      const res = await apiFetch<{
        saved: boolean;
        account: EcosystemProfile;
        recommendations: EcosystemResourceItem[];
      }>(`/api/account/saved/${item.id}`, { method: 'POST', requireUser: true });
      setProfile(res.account);
      setRecommendations(res.recommendations);
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function toggleStackTag(tagId: string) {
    if (!profile) {
      setAuthStack((prev) => (prev.includes(tagId) ? prev.filter((t) => t !== tagId) : [...prev, tagId]));
      return;
    }
    const next = profile.stack.includes(tagId)
      ? profile.stack.filter((t) => t !== tagId)
      : [...profile.stack, tagId];
    setBusyId('stack');
    try {
      const res = await apiFetch<{
        account: EcosystemProfile;
        recommendations: EcosystemResourceItem[];
      }>('/api/account/stack', {
        method: 'PATCH',
        body: JSON.stringify({ stack: next }),
        requireUser: true,
      });
      setProfile(res.account);
      setRecommendations(res.recommendations);
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCommunitySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) {
      setAuthModalMode('register');
      return;
    }
    setNotice(null);
    setBusyId('submit_community');
    try {
      const res = await apiFetch<{ submissions: EcosystemSubmissionItem[] }>('/api/account/submissions', {
        method: 'POST',
        body: JSON.stringify({
          name: subName.trim(),
          url: subUrl.trim(),
          category: subCategory,
          kind: subKind,
          tags: subTags,
          notes: subNotes.trim(),
        }),
        requireUser: true,
      });
      setMySubmissions(res.submissions);
      setSubName('');
      setSubUrl('');
      setSubNotes('');
      setNotice({ type: 'ok', text: 'Submission received and queued for review.' });
      if (isAdmin) loadAdminSubmissions();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function reviewSubmission(subId: string, status: 'approved' | 'rejected') {
    if (!ensureAdmin()) return;
    setBusyId(`rev_${subId}`);
    try {
      await apiFetch(`/admin/ecosystem/submissions/${subId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
        requireAdmin: true,
      });
      setNotice({ type: 'ok', text: `Submission ${status}.` });
      await loadAdminSubmissions();
      if (profile) await loadMemberProfile();
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyId(null);
    }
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
      setNotice({ type: 'ok', text: 'Resource added to library.' });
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

  function renderResourceTable(items: EcosystemResourceItem[], emptyText: string) {
    if (items.length === 0) {
      return <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">{emptyText}</div>;
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-slate-500 dark:text-slate-400 font-medium">
              <th className="px-5 py-3">Resource</th>
              <th className="px-4 py-3">Category · Kind</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
            {items.map((item) => {
              const isSaved = savedSet.has(item.id);
              return (
                <tr key={item.id} className="align-top hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/30">
                  <td className="px-5 py-3.5 max-w-md">
                    <div className="flex items-center gap-1.5">
                      {item.pinned && <Pin className="h-3 w-3 text-[#1454B8] dark:text-[#60A5FA] shrink-0" />}
                      <a
                        href={safeHref(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[#101D50] dark:text-slate-100 hover:text-[#0F459A] dark:hover:text-[#93C5FD] inline-flex items-center gap-1"
                      >
                        {item.name}
                        <ExternalLink className="h-3 w-3 opacity-60 shrink-0" />
                      </a>
                    </div>
                    <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 break-all">
                      {item.url}
                    </p>
                    {item.notes && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">{item.notes}</p>
                    )}
                    {item.lastCheckedAt && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-mono">
                        <span
                          className={
                            item.healthStatus === 'healthy'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : item.healthStatus === 'archived'
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-red-700 dark:text-red-400 font-semibold'
                          }
                        >
                          {item.healthStatus === 'healthy'
                            ? `HTTP ${item.lastHttpStatus ?? 200} Healthy`
                            : item.healthStatus === 'archived'
                              ? 'Archived'
                              : `Unhealthy (HTTP ${item.lastHttpStatus ?? 0})`}
                        </span>
                        {typeof item.stars === 'number' && (
                          <span className="text-[#1454B8] dark:text-[#93C5FD]">
                            {item.stars.toLocaleString()} stars
                          </span>
                        )}
                        {item.license && (
                          <span className="text-slate-500 dark:text-slate-400">{item.license}</span>
                        )}
                        {item.lastPushedAt && (
                          <span className="text-slate-500 dark:text-slate-400">
                            pushed {item.lastPushedAt}
                          </span>
                        )}
                        {typeof item.lastLatencyMs === 'number' && (
                          <span className="text-slate-400 dark:text-slate-500">
                            {item.lastLatencyMs} ms
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {CATEGORY_LABEL[item.category]} · {item.kind}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    {isAdmin ? (
                      <select
                        value={item.status}
                        disabled={busyId === item.id}
                        onChange={(e) => changeStatus(item, e.target.value as EcosystemResourceItem['status'])}
                        className={`bg-transparent font-medium cursor-pointer focus:outline-none ${STATUS_STYLE[item.status]}`}
                      >
                        <option value="approved">Approved</option>
                        <option value="reference">Reference</option>
                        <option value="needs_review">Needs review</option>
                      </select>
                    ) : (
                      <span className={`font-medium ${STATUS_STYLE[item.status]}`}>
                        {STATUS_LABEL[item.status]}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-1">
                    <button
                      type="button"
                      disabled={busyId === `save_${item.id}`}
                      onClick={() => toggleSaved(item)}
                      title={isSaved ? 'Remove from saved library' : 'Save to your library'}
                      className={`p-1.5 disabled:opacity-40 ${
                        isSaved
                          ? 'text-[#1454B8] dark:text-[#60A5FA]'
                          : 'text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} />
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => togglePin(item)}
                          title={item.pinned ? 'Unpin' : 'Pin'}
                          className={`p-1.5 disabled:opacity-40 ${
                            item.pinned
                              ? 'text-[#1454B8] dark:text-[#60A5FA]'
                              : 'text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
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
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  const activeStack = profile ? profile.stack : authStack;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Free APIs, AI Models & Ecosystem Hub
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            One curated, safety-screened library of free LLM APIs, coding agents, dev infrastructure, and open security tools.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {resources.length} total · {approvedCount} approved · {pinnedCount} pinned · {reviewCount} review
          </span>
          {profile ? (
            <div className="inline-flex items-center gap-2 text-xs border border-[#E2E8F0] dark:border-[#33446D] rounded-lg px-3 py-1.5 bg-white dark:bg-[#111830]">
              <span className="font-medium text-[#101D50] dark:text-slate-100 truncate max-w-[140px]">
                {profile.displayName}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-[#1454B8] dark:text-[#60A5FA] tabular-nums">
                {profile.savedResourceIds.length} saved
              </span>
              <button
                type="button"
                onClick={handleAccountLogout}
                className="p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthModalMode('register');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Create Free Account
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-slate-800 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Admin Add
            </button>
          )}
        </div>
      </div>

      {/* Signed-out account prompt */}
      {!profile && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-[#101D50] dark:text-slate-100">
              Free APIs & AI models — all in one place.
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Create a free account to save resources, track your submissions, and get picks tailored to your stack.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthModalMode('login');
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthModalMode('register');
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB]"
            >
              Create Account
            </button>
          </div>
        </div>
      )}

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

      {/* Primary Hub Tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] overflow-x-auto max-w-full">
        {(
          [
            { id: 'directory', label: `Free Alternatives (${FREE_ALTERNATIVES_DIRECTORY.length})` },
            { id: 'library', label: `Library (${resources.length})` },
            { id: 'picks', label: 'Tailored Picks' },
            { id: 'saved', label: `Saved (${profile ? profile.savedResourceIds.length : 0})` },
            { id: 'submissions', label: `Submissions (${mySubmissions.length})` },
          ] as { id: HubTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setHubTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              hubTab === t.id
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Admin Direct Add Form */}
      {showAdd && isAdmin && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Add Ecosystem Resource (Admin)</h2>
            <button type="button" onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-slate-700">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <input
              required
              minLength={2}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Resource name"
              className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            />
            <input
              required
              type="url"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://github.com/org/repo"
              className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
            />
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as EcosystemCategory)}
              className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            >
              {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as EcosystemResourceItem['kind'])}
                className="flex-1 px-2 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="repo">Repo</option>
                <option value="site">Site</option>
                <option value="docs">Docs</option>
                <option value="tool">Tool</option>
              </select>
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as EcosystemResourceItem['status'])}
                className="flex-1 px-2 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="approved">Approved</option>
                <option value="reference">Reference</option>
                <option value="needs_review">Needs review</option>
              </select>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <input
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="Short curation note"
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busyId === 'add'}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
            >
              Save Resource
            </button>
          </div>
        </form>
      )}

      {/* TAB: FREE ALTERNATIVES RANKED DIRECTORY */}
      {hubTab === 'directory' && (
        <FreeAlternativesDirectory onNavigate={onNavigate} />
      )}

      {/* TAB: LIBRARY */}
      {hubTab === 'library' && (
        <>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] overflow-x-auto">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  category === c.id
                    ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search APIs, models, repos, tags..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Filter:</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="all">All statuses</option>
                <option value="pinned">Pinned only</option>
                <option value="approved">Approved</option>
                <option value="reference">Reference</option>
                <option value="needs_review">Needs review</option>
              </select>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {filtered.length} shown
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            {renderResourceTable(filtered, 'No resources match the current search or filters.')}
          </div>
        </>
      )}

      {/* TAB: TAILORED PICKS */}
      {hubTab === 'picks' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#1454B8] dark:text-[#60A5FA]" />
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Your Stack Interests</h2>
              </div>
              {!profile && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Preview mode — create a free account to save preferences
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {STACK_OPTIONS.map((tag) => {
                const selected = activeStack.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={busyId === 'stack'}
                    onClick={() => toggleStackTag(tag.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selected
                        ? 'border-[#1454B8] dark:border-[#60A5FA] bg-[#EEF4FD] dark:bg-[#1454B8]/18 text-[#101D50] dark:text-[#93C5FD]'
                        : 'border-[#E2E8F0] dark:border-[#33446D] text-slate-600 dark:text-slate-400 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
                    }`}
                  >
                    {selected && <Check className="inline h-3 w-3 mr-1" />}
                    {tag.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            {renderResourceTable(
              profile ? recommendations : previewStackPicks,
              'Select one or more stack tags above to get matched free APIs, AI models, and developer tools.'
            )}
          </div>
        </div>
      )}

      {/* TAB: SAVED */}
      {hubTab === 'saved' && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          {!profile ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#101D50] dark:text-slate-100">
                Save your favorite APIs, models, and tools
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sign in or create a free account to keep a personal bookmark library across sessions.
              </p>
              <button
                type="button"
                onClick={() => setAuthModalMode('register')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB]"
              >
                Create Free Account
              </button>
            </div>
          ) : (
            renderResourceTable(savedResources, 'No saved resources yet. Click the bookmark icon on any item in the Library.')
          )}
        </div>
      )}

      {/* TAB: SUBMISSIONS */}
      {hubTab === 'submissions' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCommunitySubmit}
            className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Submit a Free API, AI Model, or Developer Tool
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Duplicate URLs and unsafe links are automatically rejected; approved submissions join the shared library.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <input
                required
                minLength={2}
                value={subName}
                onChange={(e) => setSubName(e.target.value)}
                placeholder="Name (e.g., Groq Free Tier)"
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
              <input
                required
                type="url"
                value={subUrl}
                onChange={(e) => setSubUrl(e.target.value)}
                placeholder="https://example.com"
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
              />
              <select
                value={subCategory}
                onChange={(e) => setSubCategory(e.target.value as EcosystemCategory)}
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
              <select
                value={subKind}
                onChange={(e) => setSubKind(e.target.value as EcosystemResourceItem['kind'])}
                className="px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="repo">Repository</option>
                <option value="site">Website / Directory</option>
                <option value="docs">Documentation</option>
                <option value="tool">Tool</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STACK_OPTIONS.map((tag) => {
                const active = subTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() =>
                      setSubTags((prev) => (prev.includes(tag.id) ? prev.filter((t) => t !== tag.id) : [...prev, tag.id]))
                    }
                    className={`px-2.5 py-1 text-[11px] rounded-md border ${
                      active
                        ? 'border-[#1454B8] dark:border-[#60A5FA] bg-[#EEF4FD] dark:bg-[#1454B8]/18 text-[#101D50] dark:text-[#93C5FD]'
                        : 'border-[#E2E8F0] dark:border-[#33446D] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tag.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <input
                value={subNotes}
                onChange={(e) => setSubNotes(e.target.value)}
                placeholder="Brief description of what it offers and free-tier terms"
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={busyId === 'submit_community'}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {profile ? 'Submit Resource' : 'Sign In & Submit'}
              </button>
            </div>
          </form>

          {/* My Submissions */}
          {profile && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F]">
                <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Your Submissions</h3>
              </div>
              {mySubmissions.length === 0 ? (
                <p className="p-6 text-xs text-slate-500 dark:text-slate-400">You have not submitted any resources yet.</p>
              ) : (
                <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs">
                  {mySubmissions.map((s) => (
                    <div key={s.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-[#101D50] dark:text-slate-100">{s.name}</p>
                        <p className="font-mono text-[11px] text-slate-400 break-all">{s.url}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={`font-medium capitalize ${SUB_STATUS_STYLE[s.status]}`}>{s.status}</span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{CATEGORY_LABEL[s.category]}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Admin Review Queue */}
          {isAdmin && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F]">
                <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                  Admin Review Queue ({adminSubmissions.filter((s) => s.status === 'pending').length} pending)
                </h3>
              </div>
              {adminSubmissions.length === 0 ? (
                <p className="p-6 text-xs text-slate-500 dark:text-slate-400">No community submissions in the queue.</p>
              ) : (
                <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs">
                  {adminSubmissions.map((s) => (
                    <div key={s.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <a
                          href={safeHref(s.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[#101D50] dark:text-slate-100 hover:text-[#0F459A] inline-flex items-center gap-1"
                        >
                          {s.name}
                          <ExternalLink className="h-3 w-3 opacity-60" />
                        </a>
                        <p className="text-[11px] font-mono text-slate-400 break-all">{s.url}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.accountEmail} · {CATEGORY_LABEL[s.category]} · {s.notes || 'No notes'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {s.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === `rev_${s.id}`}
                              onClick={() => reviewSubmission(s.id, 'approved')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white hover:bg-emerald-600 font-medium"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busyId === `rev_${s.id}`}
                              onClick={() => reviewSubmission(s.id, 'rejected')}
                              className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-medium"
                            >
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className={`font-medium capitalize ${SUB_STATUS_STYLE[s.status]}`}>{s.status}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Account Signup / Sign-In Modal */}
      {authModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1020]/65 backdrop-blur-[2px] p-4">
          <form
            onSubmit={handleAccountSubmit}
            className="w-full max-w-md rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-6 space-y-4 shadow-lg"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="text-base font-semibold text-[#101D50] dark:text-slate-100">
                  {authModalMode === 'register' ? 'Create Free Account' : 'Sign In to Library'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Save resources, track submissions, and get stack-matched picks. Separate from admin access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalMode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {authError && (
              <p className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {authError}
              </p>
            )}

            <div className="space-y-3 text-xs">
              {authModalMode === 'register' && (
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Display name</span>
                  <input
                    required
                    minLength={2}
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                  />
                </label>
              )}
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Email</span>
                <input
                  required
                  type="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Password</span>
                <input
                  required
                  type="password"
                  minLength={authModalMode === 'register' ? 8 : 1}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder={authModalMode === 'register' ? 'Minimum 8 characters' : 'Your password'}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthModalMode(authModalMode === 'register' ? 'login' : 'register');
                }}
                className="text-xs text-[#1454B8] dark:text-[#60A5FA] hover:underline"
              >
                {authModalMode === 'register' ? 'Already have an account? Sign in' : 'Need a free account? Create one'}
              </button>
              <button
                type="submit"
                disabled={authBusy}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                {authBusy ? 'Please wait…' : authModalMode === 'register' ? 'Create Account' : 'Sign In'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
