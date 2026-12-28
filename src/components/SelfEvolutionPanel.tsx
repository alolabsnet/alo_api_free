import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../api';

interface ResearchPatternEntry {
  id: string;
  name: string;
  year: string;
  url: string;
  category: string;
  status: 'ACTIVE' | 'FOUNDATION' | 'PLANNED';
  takeaway: string;
  aloMapping: string;
}

interface EvolutionProposal {
  id: string;
  title: string;
  patternId: string;
  workspaceId: string;
  targetRelPath: string;
  proposedCode: string;
  rationale: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  requestedAdminAction: 'none' | 'verify_catalog' | 'probe_free_endpoints' | 'audit_security_posture';
  modelUsed: string;
  status:
    | 'draft'
    | 'verification_failed'
    | 'awaiting_admin_approval'
    | 'approved_applied'
    | 'rejected'
    | 'rolled_back';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  verification: {
    checkedAt: string;
    passed: boolean;
    syntaxChecked: boolean;
    exitCode: number | null;
    staticFindings: string[];
    stdoutExcerpt: string;
    stderrExcerpt: string;
    summary: string;
  } | null;
  decision: {
    decidedBy: string;
    decidedAt: string;
    action: 'approve' | 'reject' | 'rollback';
    note: string;
    executedActionResult: string | null;
  } | null;
}

interface ReflexionLesson {
  id: string;
  proposalId: string | null;
  patternId: string;
  outcome: 'passed' | 'failed' | 'rejected' | 'approved' | 'rolled_back';
  lesson: string;
  evidence: string;
  createdAt: string;
}

interface VerifiedSkillEntry {
  id: string;
  name: string;
  patternId: string;
  workspaceId: string;
  relPath: string;
  description: string;
  verifiedAt: string;
  approvedBy: string;
  proposalId: string;
}

interface EvolutionStatusPayload {
  patterns: ResearchPatternEntry[];
  safetyBoundaries: string[];
  proposals: EvolutionProposal[];
  reflexionLessons: ReflexionLesson[];
  verifiedSkills: VerifiedSkillEntry[];
  counts: {
    totalPatterns: number;
    activePatterns: number;
    awaitingApproval: number;
    approvedSkills: number;
    reflexionLessons: number;
  };
}

function safeHref(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // invalid
  }
  return '#';
}

function statusPill(status: EvolutionProposal['status']): string {
  if (status === 'approved_applied') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60';
  if (status === 'awaiting_admin_approval') return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60';
  if (status === 'verification_failed' || status === 'rejected') return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300 border border-red-200 dark:border-red-800/60';
  if (status === 'rolled_back') return 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300 border border-[#CBD5E1] dark:border-[#33446D]';
  return 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD] border border-[#1454B8]/20 dark:border-[#1454B8]/40';
}

function patternBadge(status: ResearchPatternEntry['status']): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (status === 'FOUNDATION') return 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]';
  return 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300';
}

export function SelfEvolutionPanel() {
  const [data, setData] = useState<EvolutionStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '',
    patternId: 'codeact',
    workspaceId: 'alo-evolution-sandbox',
    targetRelPath: 'skills/helper.mjs',
    proposedCode: '// Pure sandboxed helper module (no shell or secret access)\nexport function summarizeHealth(okCount, total) {\n  return `${okCount}/${total} healthy`;\n}\n',
    rationale: '',
    riskLevel: 'low' as EvolutionProposal['riskLevel'],
    requestedAdminAction: 'none' as EvolutionProposal['requestedAdminAction'],
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiFetch<EvolutionStatusPayload>('/admin/evolution/status', {
        requireAdmin: true,
      });
      setData(payload);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('create');
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ proposal: EvolutionProposal; status: EvolutionStatusPayload }>(
        '/admin/evolution/proposals',
        {
          method: 'POST',
          requireAdmin: true,
          body: JSON.stringify({ ...form, modelUsed: 'alo-free-coding' }),
        }
      );
      setData(res.status);
      setNotice(`Drafted proposal "${res.proposal.title}" inside isolated sandbox ${res.proposal.workspaceId}.`);
      setForm((prev) => ({ ...prev, title: '', rationale: '' }));
      setShowForm(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleVerify(id: string) {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ proposal: EvolutionProposal; status: EvolutionStatusPayload }>(
        `/admin/evolution/proposals/${encodeURIComponent(id)}/verify`,
        { method: 'POST', requireAdmin: true }
      );
      setData(res.status);
      setNotice(res.proposal.verification?.summary || 'Verification completed.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDecide(id: string, action: 'approve' | 'reject' | 'rollback') {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ proposal: EvolutionProposal; status: EvolutionStatusPayload }>(
        `/admin/evolution/proposals/${encodeURIComponent(id)}/decide`,
        {
          method: 'POST',
          requireAdmin: true,
          body: JSON.stringify({ action }),
        }
      );
      setData(res.status);
      setNotice(
        res.proposal.decision?.executedActionResult ||
          `Proposal "${res.proposal.title}" marked ${res.proposal.status.replace(/_/g, ' ')}.`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-xl border border-[#1454B8]/25 bg-gradient-to-r from-[#101D50] via-[#122668] to-[#1454B8] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <FlaskConical className="h-5 w-5 text-[#F4510B]" />
              <h2 className="font-display text-lg font-semibold tracking-tight">
                Bounded Self-Evolution Lab (Free-Tier · Human-Gated)
              </h2>
            </div>
            <p className="text-xs text-slate-200">
              Grounded in your 15 research papers: code changes stay inside isolated sandboxes, external verification must pass before approval unlocks (per Huang et al. 2023), and only a signed-in human super-admin can approve or trigger allowlisted actions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#F4510B] text-white hover:bg-[#D94507]"
            >
              <Plus className="h-3.5 w-3.5" />
              New Sandbox Proposal
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
        {data && (
          <div className="mt-4 pt-3 border-t border-white/15 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Research Papers</div>
              <div className="font-mono font-semibold">{data.counts.totalPatterns} verified</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Active Patterns</div>
              <div className="font-mono font-semibold">{data.counts.activePatterns} live</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Awaiting Admin</div>
              <div className="font-mono font-semibold text-[#FDBA74]">{data.counts.awaitingApproval}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Skill Library</div>
              <div className="font-mono font-semibold">{data.counts.approvedSkills} skills</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Reflexion Log</div>
              <div className="font-mono font-semibold">{data.counts.reflexionLessons} lessons</div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Safety Boundaries */}
      {data && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
          <h3 className="text-xs font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-1.5 mb-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Enforced Super-Admin & Sandbox Boundaries
          </h3>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px] text-[#526074] dark:text-slate-300">
            {data.safetyBoundaries.map((rule) => (
              <li key={rule} className="flex items-start gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1454B8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Create Proposal Form */}
      {showForm && data && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-[#1454B8]/30 bg-white dark:bg-[#111830] p-4 space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Proposal Title</span>
              <input
                required
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="e.g. Health summary formatter skill"
                className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Research Pattern</span>
              <select
                value={form.patternId}
                onChange={(e) => setForm((p) => ({ ...p, patternId: e.target.value }))}
                className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                {data.patterns.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name} ({pt.year})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Allowlisted Admin Action</span>
              <select
                value={form.requestedAdminAction}
                onChange={(e) =>
                  setForm((p) => ({ ...p, requestedAdminAction: e.target.value as EvolutionProposal['requestedAdminAction'] }))
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="none">None (sandbox skill only)</option>
                <option value="verify_catalog">Run catalog health sweep (on approval)</option>
                <option value="probe_free_endpoints">Check free endpoint readiness (on approval)</option>
                <option value="audit_security_posture">Snapshot security posture (on approval)</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Sandbox Workspace ID</span>
              <input
                required
                value={form.workspaceId}
                onChange={(e) => setForm((p) => ({ ...p, workspaceId: e.target.value }))}
                className="w-full px-3 py-1.5 font-mono rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Sandbox File Path</span>
              <input
                required
                value={form.targetRelPath}
                onChange={(e) => setForm((p) => ({ ...p, targetRelPath: e.target.value }))}
                className="w-full px-3 py-1.5 font-mono rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#101D50] dark:text-slate-200">Risk Level</span>
              <select
                value={form.riskLevel}
                onChange={(e) => setForm((p) => ({ ...p, riskLevel: e.target.value as EvolutionProposal['riskLevel'] }))}
                className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-[#101D50] dark:text-slate-200">Rationale</span>
            <input
              value={form.rationale}
              onChange={(e) => setForm((p) => ({ ...p, rationale: e.target.value }))}
              placeholder="What problem does this verified skill solve?"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-[#101D50] dark:text-slate-200">Proposed Code (isolated sandbox only)</span>
            <textarea
              required
              rows={6}
              value={form.proposedCode}
              onChange={(e) => setForm((p) => ({ ...p, proposedCode: e.target.value }))}
              className="w-full px-3 py-2 font-mono text-[11px] rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-[#526074] dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === 'create'}
              className="px-3.5 py-1.5 rounded-lg bg-[#1454B8] text-white font-medium hover:bg-[#104396] disabled:opacity-50"
            >
              {busyId === 'create' ? 'Saving…' : 'Create Draft Proposal'}
            </button>
          </div>
        </form>
      )}

      {/* Proposals Queue */}
      {data && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Sandbox Code Evolution Queue ({data.proposals.length})
            </h3>
          </div>
          {data.proposals.length === 0 ? (
            <div className="p-6 text-xs text-[#526074] dark:text-slate-400 text-center">
              No proposals yet. Click <strong>New Sandbox Proposal</strong> to draft a skill, run external syntax/safety verification, and approve or reject as super-admin.
            </div>
          ) : (
            <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
              {data.proposals.map((p) => (
                <div key={p.id} className="p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#101D50] dark:text-slate-100">{p.title}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-medium ${statusPill(p.status)}`}>
                          {p.status.replace(/_/g, ' ')}
                        </span>
                        <span className="font-mono text-[10px] text-[#F4510B] uppercase">{p.riskLevel}</span>
                      </div>
                      <div className="font-mono text-[10px] text-[#526074] dark:text-slate-400">
                        {p.workspaceId}/{p.targetRelPath} · pattern: {p.patternId} · action: {p.requestedAdminAction}
                      </div>
                      {p.rationale && <p className="text-[11px] text-[#526074] dark:text-slate-300">{p.rationale}</p>}
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {(p.status === 'draft' || p.status === 'verification_failed') && (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleVerify(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1454B8] text-white text-[11px] font-medium hover:bg-[#104396] disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          Verify Sandbox
                        </button>
                      )}
                      {p.status === 'awaiting_admin_approval' && (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleDecide(p.id, 'approve')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Approve & Promote
                        </button>
                      )}
                      {(p.status === 'draft' || p.status === 'verification_failed' || p.status === 'awaiting_admin_approval') && (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleDecide(p.id, 'reject')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <XCircle className="h-3 w-3" />
                          Reject
                        </button>
                      )}
                      {(p.status === 'approved_applied' || p.status === 'awaiting_admin_approval') && (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => void handleDecide(p.id, 'rollback')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] dark:border-[#33446D] text-[#526074] dark:text-slate-300 text-[11px] font-medium hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Rollback
                        </button>
                      )}
                    </div>
                  </div>
                  {p.verification && (
                    <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#0B1020]/70 border border-[#EDF1F8] dark:border-[#23304F] px-3 py-2 text-[11px] font-mono text-[#101D50] dark:text-slate-200">
                      <div>{p.verification.summary}</div>
                      {p.verification.stderrExcerpt && (
                        <div className="text-red-600 dark:text-red-400 mt-1">{p.verification.stderrExcerpt}</div>
                      )}
                    </div>
                  )}
                  {p.decision?.executedActionResult && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                      Executed allowlisted action: {p.decision.executedActionResult}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Skill Library (Voyager) & Reflexion Lessons */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#F4510B]" />
              Verified Skill Library (Voyager)
            </h3>
            {data.verifiedSkills.length === 0 ? (
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Externally verified, human-approved skills accumulate here automatically.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1 text-xs">
                {data.verifiedSkills.map((sk) => (
                  <div key={sk.id} className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-2.5">
                    <div className="font-semibold text-[#101D50] dark:text-slate-100">{sk.name}</div>
                    <div className="font-mono text-[10px] text-[#1454B8] dark:text-[#93C5FD]">
                      {sk.workspaceId}/{sk.relPath} · pattern: {sk.patternId}
                    </div>
                    <p className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5">{sk.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Reflexion Lesson Memory
            </h3>
            {data.reflexionLessons.length === 0 ? (
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Real pass/fail verification outcomes and admin decisions are recorded here for grounded learning.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1 text-xs">
                {data.reflexionLessons.map((l) => (
                  <div key={l.id} className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-semibold text-[#F4510B] uppercase">{l.outcome}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {new Date(l.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-[11px] font-medium text-[#101D50] dark:text-slate-100 mt-0.5">{l.lesson}</div>
                    {l.evidence && <div className="font-mono text-[10px] text-[#526074] dark:text-slate-400 truncate mt-0.5">{l.evidence}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 15 Research Foundations */}
      {data && (
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
            15 Agent Architecture & Self-Evolution Research Foundations
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {data.patterns.map((pt) => (
              <div
                key={pt.id}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono text-[#F4510B] font-semibold">
                      {pt.category} · {pt.year}
                    </div>
                    <a
                      href={safeHref(pt.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-[#101D50] dark:text-slate-100 hover:text-[#1454B8] dark:hover:text-[#93C5FD] inline-flex items-center gap-1 mt-0.5"
                    >
                      <span>{pt.name}</span>
                      <ExternalLink className="h-3 w-3 opacity-60 shrink-0" />
                    </a>
                  </div>
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${patternBadge(pt.status)}`}>
                    {pt.status}
                  </span>
                </div>
                <p className="text-[11px] text-[#526074] dark:text-slate-400">{pt.takeaway}</p>
                <div className="pt-2 border-t border-[#EDF1F8] dark:border-[#23304F] text-[11px] text-[#101D50] dark:text-slate-200">
                  <span className="font-medium text-[#1454B8] dark:text-[#60A5FA]">ALO mapping: </span>
                  {pt.aloMapping}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default SelfEvolutionPanel;
