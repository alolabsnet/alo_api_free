import React, { useCallback, useEffect, useState } from 'react';
import { Bot, CheckCircle2, ClipboardCheck, FolderGit2, KeyRound, Loader2, Play, ShieldCheck, Wrench, XCircle } from 'lucide-react';
import { apiFetch } from '../api';

interface PlatformViewProps {
  isAdmin: boolean;
  onRequireAdmin: () => void;
}

const ALLOWLISTED = ['node-version', 'git-init', 'git-status', 'git-diff', 'npm-test', 'npm-lint', 'npm-build'];

const inputCls = 'w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm text-slate-900 dark:text-slate-100';
const labelCls = 'block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1';
const primaryBtn = 'inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-3 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-50';
const ghostBtn = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 sm:p-5">
      <div className="flex items-center gap-2 mb-4">
        <span className="text-slate-500 dark:text-slate-400">{icon}</span>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      </div>
      {children}
    </section>
  );
}

function statusBadge(status: string) {
  const styles: Record<string, string> = {
    inspected: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
    integration_verified: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    production_verified: 'bg-emerald-600 text-white',
    pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    queued: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    running: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
    succeeded: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    awaiting_approval: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  };
  const cls = styles[status] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}>{status}</span>;
}

function IntegrationRow({ integration, onChanged, notify }: { integration: Record<string, unknown>; onChanged: () => Promise<void>; notify: (msg: string) => void }) {
  const [endpoint, setEndpoint] = useState(String(integration.endpoint || ''));
  const [busy, setBusy] = useState(false);
  const id = String(integration.id);
  async function save() {
    setBusy(true);
    try {
      await apiFetch(`/admin/platform/integrations/${id}`, { method: 'PATCH', requireAdmin: true, body: JSON.stringify({ endpoint, enabled: Boolean(integration.enabled) }) });
      notify(`${String(integration.name)} endpoint saved (verification status unchanged).`);
      await onChanged();
    } catch (err) {
      notify(`Save failed: ${(err as Error).message}`);
    } finally { setBusy(false); }
  }
  async function probe() {
    setBusy(true);
    try {
      await apiFetch('/admin/platform/jobs', { method: 'POST', requireAdmin: true, body: JSON.stringify({ kind: 'integration-healthcheck', payload: { integrationId: id } }) });
      notify(`Healthcheck queued for ${String(integration.name)}.`);
      await onChanged();
    } catch (err) {
      notify(`Probe queue failed: ${(err as Error).message}`);
    } finally { setBusy(false); }
  }
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{String(integration.name)}</span>
          {statusBadge(String(integration.verificationStatus))}
          <span className="text-[11px] text-slate-500">{String(integration.surface)} · {String(integration.repo)}</span>
        </div>
        <span className="text-[11px] text-slate-500">License: {String(integration.license)}</span>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{String(integration.boundary)}</p>
      <p className="text-xs text-slate-500 dark:text-slate-500 mt-0.5">{String(integration.notes)}</p>
      <div className="flex flex-wrap items-center gap-2 mt-2">
        <input className={`${inputCls} max-w-md`} placeholder="https://worker.example.internal/health" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} />
        <button className={ghostBtn} onClick={save} disabled={busy}>Save endpoint</button>
        <button className={ghostBtn} onClick={probe} disabled={busy}><Play className="h-3.5 w-3.5" /> Probe now</button>
        <span className="text-[11px] text-slate-500">
          last check: {integration.lastCheckedAt ? `${String(integration.lastCheckStatus)} · ${String(integration.lastCheckedAt)}` : 'never'}
        </span>
      </div>
    </div>
  );
}

export function PlatformView({ isAdmin, onRequireAdmin }: PlatformViewProps) {
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [orgs, setOrgs] = useState<Record<string, unknown>[]>([]);
  const [projects, setProjects] = useState<Record<string, unknown>[]>([]);
  const [quota, setQuota] = useState<Record<string, unknown> | null>(null);
  const [jobs, setJobs] = useState<Record<string, unknown>[]>([]);
  const [approvals, setApprovals] = useState<Record<string, unknown>[]>([]);
  const [tools, setTools] = useState<Record<string, unknown>[]>([]);
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [runs, setRuns] = useState<Record<string, unknown>[]>([]);
  const [integrations, setIntegrations] = useState<Record<string, unknown>[]>([]);
  const [codeWs, setCodeWs] = useState<Record<string, unknown>[]>([]);

  // form state
  const [orgName, setOrgName] = useState('');
  const [projName, setProjName] = useState('');
  const [projOrg, setProjOrg] = useState('');
  const [adjKey, setAdjKey] = useState('');
  const [adjDelta, setAdjDelta] = useState('1000');
  const [adjReason, setAdjReason] = useState('');
  const [toolName, setToolName] = useState('');
  const [toolKind, setToolKind] = useState('http');
  const [toolEndpoint, setToolEndpoint] = useState('');
  const [toolApproval, setToolApproval] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentApproval, setAgentApproval] = useState(false);
  const [runTask, setRunTask] = useState('');
  const [runTool, setRunTool] = useState('workspace.verify');
  const [runArgsJson, setRunArgsJson] = useState('{}');
  const [runAgent, setRunAgent] = useState('');
  const [wsName, setWsName] = useState('');
  const [selWs, setSelWs] = useState('');
  const [wsFiles, setWsFiles] = useState<string[]>([]);
  const [filePath, setFilePath] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [runCommand, setRunCommand] = useState('node-version');
  const [evidence, setEvidence] = useState<string | null>(null);

  const notify = useCallback((m: string) => setMsg(m), []);

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const urls = [
        '/admin/platform/overview', '/admin/platform/organizations', '/admin/platform/projects',
        '/admin/platform/quota', '/admin/platform/jobs', '/admin/platform/approvals',
        '/admin/platform/tools', '/admin/platform/agents', '/admin/platform/runs',
        '/admin/platform/integrations', '/admin/code-agent/workspaces',
      ];
      const results = await Promise.all(urls.map((u) => apiFetch<Record<string, unknown>>(u, { requireAdmin: true }).catch(() => null)));
      const [ov, og, pr, q, j, ap, t, ag, r, it, cw] = results;
      setOverview(ov);
      setOrgs(((og?.organizations as Record<string, unknown>[]) || []));
      setProjects(((pr?.projects as Record<string, unknown>[]) || []));
      setQuota(q);
      setJobs(((j?.jobs as Record<string, unknown>[]) || []).slice(0, 15));
      setApprovals(((ap?.approvals as Record<string, unknown>[]) || []).slice(0, 15));
      setTools(((t?.tools as Record<string, unknown>[]) || []));
      setAgents(((ag?.agents as Record<string, unknown>[]) || []));
      setRuns(((r?.runs as Record<string, unknown>[]) || []).slice(0, 10));
      setIntegrations(((it?.integrations as Record<string, unknown>[]) || []));
      setCodeWs(((cw?.workspaces as Record<string, unknown>[]) || []));
    } catch (err) {
      notify(`Load failed: ${(err as Error).message}`);
    } finally { setLoading(false); }
  }, [isAdmin, notify]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const loadWsFiles = useCallback(async (wsId: string) => {
    if (!wsId) { setWsFiles([]); return; }
    try {
      const resp = await apiFetch<{ files: string[] }>(`/admin/code-agent/workspaces/${wsId}/files`, { requireAdmin: true });
      setWsFiles(resp.files || []);
    } catch (err) {
      notify(`Could not list files: ${(err as Error).message}`);
    }
  }, [notify]);

  useEffect(() => { void loadWsFiles(selWs); }, [selWs, loadWsFiles]);

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
        <ShieldCheck className="h-6 w-6 mx-auto text-slate-400" />
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Platform &amp; Agents is an administrator area (organizations, quota ledger, jobs, approvals, integrations, Code Agent).</p>
        <button className={`${primaryBtn} mt-3`} onClick={onRequireAdmin}>Authenticate as admin</button>
      </div>
    );
  }

  const act = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      notify(`${label} done.`);
      await loadAll();
    } catch (err) {
      notify(`${label} failed: ${(err as Error).message}`);
    }
  };

  const decideApproval = (id: string, decision: 'approved' | 'rejected') =>
    act('Decision recorded', () => apiFetch(`/admin/platform/approvals/${id}/decide`, { method: 'POST', requireAdmin: true, body: JSON.stringify({ decision }) }));

  const createRun = async () => {
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(runArgsJson || '{}'); } catch {
      notify('Step args must be valid JSON.');
      return;
    }
    await act('Run created', () => apiFetch('/admin/platform/runs', {
      method: 'POST', requireAdmin: true,
      body: JSON.stringify({ agentId: runAgent || null, task: runTask, steps: [{ tool: runTool, args }] }),
    }));
  };

  const wsRunOrVerify = async (kind: 'run' | 'verify') => {
    if (!selWs) { notify('Select a workspace first.'); return; }
    setEvidence(null);
    try {
      const resp = kind === 'run'
        ? await apiFetch(`/admin/code-agent/workspaces/${selWs}/run`, { method: 'POST', requireAdmin: true, body: JSON.stringify({ command: runCommand }) })
        : await apiFetch(`/admin/code-agent/workspaces/${selWs}/verify`, { method: 'POST', requireAdmin: true, body: JSON.stringify({}) });
      setEvidence(JSON.stringify(resp, null, 2).slice(0, 6000));
      notify(kind === 'run' ? 'Command executed.' : 'Verification complete.');
      await loadAll();
    } catch (err) {
      setEvidence((err as Error).message);
    }
  };

  const balances = ((quota?.balances as Record<string, unknown>[]) || []);
  const quotaEntries = ((quota?.entries as Record<string, unknown>[]) || []).slice(0, 10);
  const builtinTools = tools.filter((t) => t.kind === 'builtin');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">Platform &amp; Agents</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Organizations, quota ledger, jobs, approvals, AgentOS, Code Agent, and integration verification — backed by live gateway endpoints.</p>
        </div>
        <button className={ghostBtn} onClick={() => void loadAll()} disabled={loading}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Refresh
        </button>
      </div>
      {msg && <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">{msg}</div>}

      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            ['Organizations', String(overview.organizations ?? 0)],
            ['Projects', String(overview.projects ?? 0)],
            ['Pending approvals', String(overview.pendingApprovals ?? 0)],
            ['Quota entries', String((overview.quota as Record<string, unknown>)?.entries ?? 0)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3">
              <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
              <div className="text-lg font-semibold text-slate-900 dark:text-slate-100">{value}</div>
            </div>
          ))}
        </div>
      )}

      <Section title="Organizations & Projects" icon={<FolderGit2 className="h-4 w-4" />}>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <div className="flex gap-2">
              <input className={inputCls} placeholder="Organization name" value={orgName} onChange={(e) => setOrgName(e.target.value)} />
              <button className={primaryBtn} onClick={() => act('Organization created', () => apiFetch('/admin/platform/organizations', { method: 'POST', requireAdmin: true, body: JSON.stringify({ name: orgName }) }))}>Create</button>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 pt-2 text-xs">
              {orgs.map((o) => (
                <li key={String(o.id)} className="flex justify-between py-2 text-slate-700 dark:text-slate-300">
                  <span>{String(o.name)}</span><span className="font-mono text-slate-500">{String(o.slug)}</span>
                </li>
              ))}
              {orgs.length === 0 && <li className="py-2 text-slate-500">No organizations yet.</li>}
            </ul>
          </div>
          <div>
            <div className="flex gap-2">
              <input className={inputCls} placeholder="Project name" value={projName} onChange={(e) => setProjName(e.target.value)} />
              <select className={inputCls} value={projOrg} onChange={(e) => setProjOrg(e.target.value)}>
                <option value="">No organization</option>
                {orgs.map((o) => <option key={String(o.id)} value={String(o.id)}>{String(o.name)}</option>)}
              </select>
              <button className={primaryBtn} onClick={() => act('Project created', () => apiFetch('/admin/platform/projects', { method: 'POST', requireAdmin: true, body: JSON.stringify({ name: projName, organizationId: projOrg || null }) }))}>Create</button>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 pt-2 text-xs">
              {projects.map((p) => (
                <li key={String(p.id)} className="flex justify-between py-2 text-slate-700 dark:text-slate-300">
                  <span>{String(p.name)}</span><span className="text-slate-500">{String(p.status)}</span>
                </li>
              ))}
              {projects.length === 0 && <li className="py-2 text-slate-500">No projects yet.</li>}
            </ul>
          </div>
        </div>
      </Section>

      <Section title="Quota Ledger" icon={<KeyRound className="h-4 w-4" />}>
        <div className="grid sm:grid-cols-4 gap-2 mb-3">
          <div><label className={labelCls}>API key ID</label><input className={inputCls} placeholder="key_…" value={adjKey} onChange={(e) => setAdjKey(e.target.value)} /></div>
          <div><label className={labelCls}>Delta tokens (±)</label><input className={inputCls} value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} /></div>
          <div><label className={labelCls}>Reason</label><input className={inputCls} placeholder="e.g.Goodwill grant" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} /></div>
          <div className="flex items-end"><button className={primaryBtn} onClick={() => act('Quota adjustment recorded', () => apiFetch('/admin/platform/quota/adjust', { method: 'POST', requireAdmin: true, body: JSON.stringify({ apiKeyId: adjKey, deltaTokens: Number(adjDelta), reason: adjReason }) }))}>Record adjustment</button></div>
        </div>
        {balances.length > 0 && (
          <table className="w-full text-xs text-slate-700 dark:text-slate-300 mb-3">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Key</th><th className="pr-2">Granted</th><th className="pr-2">Consumed</th><th className="pr-2">Adjustments</th><th>Net balance</th></tr></thead>
            <tbody>
              {balances.slice(0, 10).map((b) => (
                <tr key={String(b.apiKeyId)} className="border-t border-slate-100 dark:border-slate-800/80">
                  <td className="py-1.5 pr-2 font-mono">{String(b.apiKeyId)}</td>
                  <td className="pr-2 tabular-nums">{String(b.grantedTokens)}</td>
                  <td className="pr-2 tabular-nums">{String(b.consumedTokens)}</td>
                  <td className="pr-2 tabular-nums">{String(b.adjustmentTokens)}</td>
                  <td className="tabular-nums font-medium">{String(b.netTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="text-xs text-slate-500">Latest entries</div>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
          {quotaEntries.map((e) => (
            <li key={String(e.id)} className="flex justify-between py-1.5 text-slate-600 dark:text-slate-400">
              <span className="font-mono">{String(e.apiKeyId)}</span>
              <span>{String(e.kind)} · {String(e.deltaTokens)} tok</span>
              <span className="hidden sm:block max-w-[40%] truncate">{String(e.reason)}</span>
            </li>
          ))}
          {quotaEntries.length === 0 && <li className="py-1.5 text-slate-500">Ledger is empty. Inference consumption and admin adjustments will appear here.</li>}
        </ul>
      </Section>

      <Section title="Approvals" icon={<ClipboardCheck className="h-4 w-4" />}>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
          {approvals.map((a) => (
            <li key={String(a.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-slate-700 dark:text-slate-300">{String(a.summary)} <span className="text-slate-500">({String(a.actionType)} · by {String(a.requestedBy)})</span></span>
              <span className="flex items-center gap-2">
                {statusBadge(String(a.status))}
                {a.status === 'pending' && (
                  <>
                    <button className={ghostBtn} onClick={() => void decideApproval(String(a.id), 'approved')}><CheckCircle2 className="h-3.5 w-3.5" /> Approve</button>
                    <button className={ghostBtn} onClick={() => void decideApproval(String(a.id), 'rejected')}><XCircle className="h-3.5 w-3.5" /> Reject</button>
                  </>
                )}
              </span>
            </li>
          ))}
          {approvals.length === 0 && <li className="py-2 text-slate-500">No approval requests. Gated AgentOS runs appear here before executing.</li>}
        </ul>
      </Section>

      <Section title="Agents & AgentOS Runs" icon={<Bot className="h-4 w-4" />}>
        <div className="grid sm:grid-cols-2 gap-4 mb-4">
          <div>
            <label className={labelCls}>New agent (name)</label>
            <div className="flex gap-2 items-center">
              <input className={inputCls} placeholder="e.g. Release operator" value={agentName} onChange={(e) => setAgentName(e.target.value)} />
              <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                <input type="checkbox" checked={agentApproval} onChange={(e) => setAgentApproval(e.target.checked)} /> requires approval
              </label>
              <button className={primaryBtn} onClick={() => act('Agent created', () => apiFetch('/admin/platform/agents', { method: 'POST', requireAdmin: true, body: JSON.stringify({ name: agentName, requiresApproval: agentApproval }) }))}>Create</button>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 pt-2 text-xs">
              {agents.map((a) => (
                <li key={String(a.id)} className="flex justify-between py-2 text-slate-700 dark:text-slate-300">
                  <span>{String(a.name)} <span className="text-slate-500">· {String(a.modelAlias)}{a.requiresApproval ? ' · approval-gated' : ''}</span></span>
                  <span className="text-slate-500">{String(a.status)}</span>
                </li>
              ))}
              {agents.length === 0 && <li className="py-2 text-slate-500">No agents defined yet. Runs can also be created without an agent profile.</li>}
            </ul>
          </div>
          <div>
            <label className={labelCls}>New run — task</label>
            <input className={inputCls} placeholder="Describe the task" value={runTask} onChange={(e) => setRunTask(e.target.value)} />
            <div className="grid grid-cols-2 gap-2 mt-2">
              <div>
                <label className={labelCls}>Tool</label>
                <select className={inputCls} value={runTool} onChange={(e) => setRunTool(e.target.value)}>
                  {builtinTools.map((t) => <option key={String(t.id)} value={String(t.name)}>{String(t.name)}{t.requiresApproval ? ' (approval-gated)' : ''}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Agent (optional)</label>
                <select className={inputCls} value={runAgent} onChange={(e) => setRunAgent(e.target.value)}>
                  <option value="">None</option>
                  {agents.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.name)}</option>)}
                </select>
              </div>
            </div>
            <label className={`${labelCls} mt-2`}>Step args (JSON)</label>
            <textarea className={`${inputCls} font-mono`} rows={3} value={runArgsJson} onChange={(e) => setRunArgsJson(e.target.value)} />
            <button className={`${primaryBtn} mt-2`} onClick={() => void createRun()}><Play className="h-3.5 w-3.5" /> Create run</button>
          </div>
        </div>
        <div className="text-xs text-slate-500 mb-1">Recent runs</div>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
          {runs.map((r) => (
            <li key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-slate-700 dark:text-slate-300">{String(r.task)}</span>
              <span className="flex items-center gap-2">
                <span className="text-slate-500">{((r.steps as Record<string, unknown>[]) || []).map((s) => String(s.tool)).join(' → ')}</span>
                {statusBadge(String(r.status))}
              </span>
            </li>
          ))}
          {runs.length === 0 && <li className="py-2 text-slate-500">No runs yet.</li>}
        </ul>
      </Section>

      <Section title="Code Agent Workspaces" icon={<FolderGit2 className="h-4 w-4" />}>
        <div className="flex flex-wrap gap-2 items-end mb-3">
          <div className="flex-1 min-w-[200px]"><label className={labelCls}>New workspace name</label><input className={inputCls} placeholder="e.g. Video project v2" value={wsName} onChange={(e) => setWsName(e.target.value)} /></div>
          <button className={primaryBtn} onClick={() => act('Workspace created', () => apiFetch('/admin/code-agent/workspaces', { method: 'POST', requireAdmin: true, body: JSON.stringify({ name: wsName }) }))}>Create workspace</button>
          <div className="flex-1 min-w-[200px]">
            <label className={labelCls}>Active workspace</label>
            <select className={inputCls} value={selWs} onChange={(e) => setSelWs(e.target.value)}>
              <option value="">Select…</option>
              {codeWs.map((w) => <option key={String(w.id)} value={String(w.id)}>{String(w.name)} ({String(w.id)}){w.lastVerifyPassed === true ? ' · verified ✓' : w.lastVerifyPassed === false ? ' · verify failed' : ''}</option>)}
            </select>
          </div>
        </div>
        {selWs && (
          <>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Write file (workspace-relative path)</label>
                <input className={inputCls} placeholder="src/index.ts" value={filePath} onChange={(e) => setFilePath(e.target.value)} />
                <textarea className={`${inputCls} font-mono mt-2`} rows={5} placeholder="file content…" value={fileContent} onChange={(e) => setFileContent(e.target.value)} />
                <button className={`${primaryBtn} mt-2`} onClick={() => act('File written', async () => {
                  await apiFetch(`/admin/code-agent/workspaces/${selWs}/files`, { method: 'POST', requireAdmin: true, body: JSON.stringify({ path: filePath, content: fileContent }) });
                  await loadWsFiles(selWs);
                })}>Write file</button>
                <div className="text-xs text-slate-500 mt-3 mb-1">Files in workspace</div>
                <ul className="text-xs font-mono text-slate-600 dark:text-slate-400 max-h-32 overflow-auto">
                  {wsFiles.map((f) => <li key={f} className="py-0.5">{f}</li>)}
                  {wsFiles.length === 0 && <li className="text-slate-500">Empty workspace.</li>}
                </ul>
              </div>
              <div>
                <label className={labelCls}>Allowlisted command (fixed argv, no shell)</label>
                <div className="flex gap-2">
                  <select className={inputCls} value={runCommand} onChange={(e) => setRunCommand(e.target.value)}>
                    {ALLOWLISTED.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button className={ghostBtn} onClick={() => void wsRunOrVerify('run')}><Play className="h-3.5 w-3.5" /> Run</button>
                </div>
                <button className={`${primaryBtn} mt-2`} onClick={() => void wsRunOrVerify('verify')}><ClipboardCheck className="h-3.5 w-3.5" /> Verify workspace (npm test + lint)</button>
                <p className="text-[11px] text-slate-500 mt-2">For approval-gated execution use an AgentOS run with the <span className="font-mono">codeagent.run</span> tool.</p>
                {evidence && <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-slate-950 text-slate-100 p-3 text-[11px] leading-relaxed">{evidence}</pre>}
              </div>
            </div>
          </>
        )}
      </Section>

      <Section title="Tool Registry" icon={<Wrench className="h-4 w-4" />}>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs mb-3">
          {tools.map((t) => (
            <li key={String(t.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-slate-700 dark:text-slate-300">
                <span className="font-mono">{String(t.name)}</span> <span className="text-slate-500">· {String(t.kind)}{t.endpoint ? ` · ${String(t.endpoint)}` : ''}{t.requiresApproval ? ' · approval-gated' : ''}</span>
              </span>
              <button className={ghostBtn} onClick={() => act('Tool test complete', async () => {
                const resp = await apiFetch<{ reachable: boolean; detail: string }>(`/admin/platform/tools/${String(t.id)}/test`, { method: 'POST', requireAdmin: true, body: JSON.stringify({}) });
                notify(`Tool test: reachable=${String(resp.reachable)} — ${resp.detail}`);
              })}>Test</button>
            </li>
          ))}
        </ul>
        <div className="grid sm:grid-cols-4 gap-2 items-end">
          <div><label className={labelCls}>Name</label><input className={inputCls} placeholder="my-mcp-tool" value={toolName} onChange={(e) => setToolName(e.target.value)} /></div>
          <div><label className={labelCls}>Kind</label>
            <select className={inputCls} value={toolKind} onChange={(e) => setToolKind(e.target.value)}>
              <option value="http">http</option><option value="mcp">mcp (HTTP endpoint)</option>
            </select>
          </div>
          <div><label className={labelCls}>Endpoint</label><input className={inputCls} placeholder="https://…" value={toolEndpoint} onChange={(e) => setToolEndpoint(e.target.value)} /></div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"><input type="checkbox" checked={toolApproval} onChange={(e) => setToolApproval(e.target.checked)} /> approval-gated</label>
            <button className={primaryBtn} onClick={() => act('Tool registered', () => apiFetch('/admin/platform/tools', { method: 'POST', requireAdmin: true, body: JSON.stringify({ name: toolName, kind: toolKind, endpoint: toolEndpoint, requiresApproval: toolApproval }) }))}>Register</button>
          </div>
        </div>
      </Section>

      <Section title="Background Jobs" icon={<Play className="h-4 w-4" />}>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
          {jobs.map((j) => (
            <li key={String(j.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-slate-700 dark:text-slate-300"><span className="font-mono">{String(j.kind)}</span> <span className="text-slate-500">· {String(j.createdAt)}</span></span>
              {statusBadge(String(j.status))}
            </li>
          ))}
          {jobs.length === 0 && <li className="py-2 text-slate-500">No jobs yet. Healthchecks, verifications, and AgentOS runs execute here.</li>}
        </ul>
      </Section>

      <Section title="Integrations (verification is evidence-based)" icon={<ShieldCheck className="h-4 w-4" />}>
        <p className="text-xs text-slate-500 mb-2">A registry entry is never proof of a working connection. Status promotes to <span className="font-medium">integration_verified</span> only after a live endpoint probe succeeds; configure an endpoint, then probe.</p>
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {integrations.map((i) => <IntegrationRow key={String(i.id)} integration={i} onChanged={loadAll} notify={notify} />)}
          {integrations.length === 0 && <p className="py-2 text-xs text-slate-500">No integrations registered.</p>}
        </div>
      </Section>
    </div>
  );
}
