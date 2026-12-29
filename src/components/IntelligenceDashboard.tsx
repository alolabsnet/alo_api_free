import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Check, ExternalLink, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { apiFetch } from '../api';

interface DiscoverySource {
  id: string;
  name: string;
  url: string;
  disposition: 'reference' | 'candidate';
  metadataStatus: string;
  licenseStatus: string;
  integrationStatus: string;
  originalReferences: string[];
}

interface Overview {
  canonicalIdentity: string;
  counts: {
    agents: number;
    activeAgents: number;
    runs: number;
    pendingApprovals: number;
    knowledgeDocuments: number;
    skills: number;
    approvedSkills: number;
    evaluations: number;
  };
  discovery: Record<string, number>;
  discoverySources: number;
  messaging: {
    sms: { configured: boolean; liveVerified: boolean };
    email: { configured: boolean; liveVerified: boolean };
  };
  verification: Record<string, string>;
}

interface Skill {
  id: string;
  name: string;
  version: string;
  license: string;
  status: 'draft' | 'approved' | 'rejected';
  capabilities: string[];
}

function Status({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'emerald' | 'amber' }) {
  const color = tone === 'emerald' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : tone === 'amber' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-50 text-slate-600 border-slate-200';
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${color}`}>{children}</span>;
}

export function IntelligenceDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [sources, setSources] = useState<DiscoverySource[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<{ id: string; title: string; score: number; snippet: string }>>([]);
  const [documentForm, setDocumentForm] = useState({ title: '', content: '', sourceUrl: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewResponse, discoveryResponse, skillsResponse] = await Promise.all([
        apiFetch<Overview>('/admin/intelligence/overview', { requireAdmin: true }),
        apiFetch<{ sources: DiscoverySource[] }>('/admin/intelligence/discovery', { requireAdmin: true }),
        apiFetch<{ skills: Skill[] }>('/admin/intelligence/skills', { requireAdmin: true }),
      ]);
      setOverview(overviewResponse);
      setSources(discoveryResponse.sources);
      setSkills(skillsResponse.skills);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'Admin authentication is required.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const sync = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch<{ checked: number; verified: number; rateLimited: number; unavailable: number; merged: { added: number; updated: number } }>('/admin/intelligence/discovery/sync', { method: 'POST', requireAdmin: true });
      setNotice({ ok: true, text: `Metadata sync complete: ${response.verified}/${response.checked} repositories verified; ${response.rateLimited} rate limited; ${response.unavailable} unavailable. No dependency was approved.` });
      await load();
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : 'Discovery sync failed.' });
    } finally { setBusy(false); }
  };

  const search = async () => {
    if (!query.trim()) return;
    try {
      const response = await apiFetch<{ results: Array<{ id: string; title: string; score: number; snippet: string }> }>(`/admin/intelligence/knowledge/search?q=${encodeURIComponent(query)}`, { requireAdmin: true });
      setResults(response.results);
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Search failed.' }); }
  };

  const addDocument = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/admin/intelligence/knowledge', { method: 'POST', requireAdmin: true, body: JSON.stringify(documentForm) });
      setDocumentForm({ title: '', content: '', sourceUrl: '' });
      setNotice({ ok: true, text: 'Knowledge document saved for internal retrieval.' });
      await load();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Could not save document.' }); }
    finally { setBusy(false); }
  };

  const evaluate = async (skill: Skill) => {
    setBusy(true);
    try {
      const response = await apiFetch<{ evaluation: { status: string } }>(`/admin/intelligence/skills/${skill.id}/evaluate`, { method: 'POST', requireAdmin: true });
      setNotice({ ok: response.evaluation.status === 'passed', text: `Static contract evaluation: ${response.evaluation.status}. Approval still requires an administrator.` });
      await load();
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Evaluation failed.' }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Sparkles className="h-4 w-4" /> Resource Intelligence</div>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">Internal discovery, knowledge retrieval, skill review, and AgentOS orchestration. Canonical identity: <code className="text-xs">{overview?.canonicalIdentity || 'https://api.alolabs.net/v1'}</code></p>
        </div>
        <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"><RefreshCw className="h-4 w-4" /> Refresh</button>
      </div>

      {notice && <div className={`rounded-lg border px-4 py-3 text-sm ${notice.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{notice.text}</div>}
      {loading && <div className="rounded-lg border border-slate-200 p-6 text-sm text-slate-500">Loading intelligence services…</div>}

      {overview && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 p-4"><div className="text-xs text-slate-500">AgentOS</div><div className="mt-1 text-2xl font-semibold">{overview.counts.activeAgents}<span className="text-sm font-normal text-slate-400"> / {overview.counts.agents} agents</span></div><div className="mt-2 text-xs text-slate-500">{overview.counts.runs} runs · {overview.counts.pendingApprovals} pending approvals</div></div>
          <div className="rounded-xl border border-slate-200 p-4"><div className="text-xs text-slate-500">Knowledge & skills</div><div className="mt-1 text-2xl font-semibold">{overview.counts.knowledgeDocuments}<span className="text-sm font-normal text-slate-400"> documents</span></div><div className="mt-2 text-xs text-slate-500">{overview.counts.approvedSkills} approved of {overview.counts.skills} skills</div></div>
          <div className="rounded-xl border border-slate-200 p-4"><div className="text-xs text-slate-500">Discovery registry</div><div className="mt-1 text-2xl font-semibold">{overview.discoverySources ?? overview.discovery.total ?? sources.length}<span className="text-sm font-normal text-slate-400"> sources</span></div><div className="mt-2 text-xs text-slate-500">Candidates remain unapproved</div></div>
          <div className="rounded-xl border border-slate-200 p-4"><div className="text-xs text-slate-500">Messaging verification</div><div className="mt-2 space-y-1 text-xs"><div>SMS: {overview.messaging.sms.configured ? 'configured; live verification pending' : 'not configured'}</div><div>Email: {overview.messaging.email.configured ? 'configured; live verification pending' : 'not configured'}</div></div></div>
        </div>

        <section className="rounded-xl border border-slate-200 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-900">Discovery & license review</h2><p className="mt-1 text-sm text-slate-500">GitHub metadata and SPDX checks are recorded separately. Repository presence is not integration approval.</p></div><button disabled={busy} onClick={() => void sync()} className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50">Sync metadata</button></div>
          <div className="mt-4 max-h-80 overflow-auto">
            <table className="w-full text-left text-xs"><thead className="text-slate-500"><tr><th className="pb-2">Source</th><th className="pb-2">Disposition</th><th className="pb-2">Metadata</th><th className="pb-2">License</th></tr></thead><tbody>{sources.slice(0, 40).map((source) => <tr key={source.id} className="border-t border-slate-100"><td className="py-2"><a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-slate-700 hover:underline">{source.name}<ExternalLink className="h-3 w-3" /></a><div className="mt-0.5 text-slate-400">{source.originalReferences.join(' · ')}</div></td><td className="py-2"><Status tone={source.disposition === 'candidate' ? 'amber' : 'slate'}>{source.disposition}</Status></td><td className="py-2">{source.metadataStatus}</td><td className="py-2"><Status tone={source.licenseStatus === 'verified' ? 'emerald' : 'amber'}>{source.licenseStatus}</Status></td></tr>)}</tbody></table>
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 p-5"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><BookOpen className="h-4 w-4" /> Internal knowledge</h2><form onSubmit={(event) => void addDocument(event)} className="mt-4 space-y-3"><input required value={documentForm.title} onChange={(event) => setDocumentForm({ ...documentForm, title: event.target.value })} placeholder="Document title" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /><textarea required value={documentForm.content} onChange={(event) => setDocumentForm({ ...documentForm, content: event.target.value })} placeholder="Internal knowledge content" className="min-h-24 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /><input value={documentForm.sourceUrl} onChange={(event) => setDocumentForm({ ...documentForm, sourceUrl: event.target.value })} placeholder="HTTPS source URL (optional)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /><button disabled={busy} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 disabled:opacity-50">Save document</button></form><div className="mt-5 flex gap-2"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search knowledge" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" /><button onClick={() => void search()} className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white">Search</button></div>{results.length > 0 && <div className="mt-3 space-y-2">{results.map((result) => <div key={result.id} className="rounded-lg bg-slate-50 p-3 text-xs"><div className="font-medium text-slate-800">{result.title} <span className="text-slate-400">score {result.score}</span></div><p className="mt-1 text-slate-500">{result.snippet}</p></div>)}</div>}</section>

          <section className="rounded-xl border border-slate-200 p-5"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><ShieldCheck className="h-4 w-4" /> Skill review queue</h2><p className="mt-1 text-sm text-slate-500">Register skills through the authenticated API; static checks never execute untrusted repository code.</p><div className="mt-4 space-y-3">{skills.length === 0 && <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">No skills registered in this view. Use the Intelligence API to register a bounded skill manifest.</div>}{skills.map((skill) => <div key={skill.id} className="rounded-lg border border-slate-100 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{skill.name} <span className="text-slate-400">v{skill.version}</span></span><Status tone={skill.status === 'approved' ? 'emerald' : 'amber'}>{skill.status}</Status></div><div className="mt-2 flex items-center justify-between text-xs text-slate-500"><span>{skill.license} · {skill.capabilities.join(', ') || 'capabilities UNKNOWN'}</span><button onClick={() => void evaluate(skill)} className="inline-flex items-center gap-1 text-slate-700"><Check className="h-3 w-3" /> Evaluate</button></div></div>)}</div></section>
        </div>
      </>}
    </div>
  );
}
