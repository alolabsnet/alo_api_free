import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, BookOpen, CheckCircle2, ClipboardCheck, Clapperboard, FileSignature,
  Globe, Image as ImageIcon, Loader2, Mic, Play, Radio, Settings, ShieldCheck, XCircle,
} from 'lucide-react';
import { apiFetch } from '../api';
import { AlertsPanel } from './AlertsPanel';

/**
 * Control Center completion views (Directive §14). Every view renders data
 * from live gateway endpoints — no placeholder statistics. Admin-gated
 * views show an authentication prompt instead of fabricating data.
 */
type AnyRec = Record<string, any>;

interface ViewProps {
  isAdmin: boolean;
  onRequireAdmin: () => void;
}

const ghostBtn = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';
const primaryBtn = 'inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-3 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-50';

function LockPanel({ onRequireAdmin, what }: { onRequireAdmin: () => void; what: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
      <ShieldCheck className="h-6 w-6 mx-auto text-slate-400" />
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{what} requires administrator authentication.</p>
      <button className={`${primaryBtn} mt-3`} onClick={onRequireAdmin}>Authenticate as admin</button>
    </div>
  );
}

function useAdminFetch<T>(url: string | null, enabled: boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!url || !enabled) return;
    setLoading(true);
    try {
      const result = await apiFetch<T>(url, { requireAdmin: true });
      setData(result);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [url, enabled]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

function PageHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="text-lg font-semibold text-slate-900 dark:text-slate-100">{value}</div>
      {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

const CAPABILITY_ENDPOINTS: [string, string, string][] = [
  ['POST', '/v1/chat/completions', 'Chat (streaming + non-streaming) — models of kind "chat"'],
  ['POST', '/v1/messages', 'Anthropic-shaped messages — protocol conversion'],
  ['GET', '/v1/models', 'Model discovery'],
  ['POST', '/v1/embeddings', 'Embeddings — requires a registered model of kind "embeddings"'],
  ['POST', '/v1/images/generations', 'Image generation — kind "image-generation" / "image-editing"'],
  ['POST', '/v1/video/generations', 'Video generation — kind "video-generation" / "video-understanding"'],
  ['POST', '/v1/audio/speech', 'Speech synthesis — kind "tts" / "stt" / "dictation"'],
  ['POST', '/v1/audio/transcriptions', 'Transcription (multipart) — needs a registered stt model; 503 otherwise'],
  ['GET', '/v1/usage', 'Usage reporting for the authenticated key'],
];

export function GatewayView({ isAdmin, onRequireAdmin }: ViewProps) {
  const { data, error, loading } = useAdminFetch<AnyRec>('/admin/overview', isAdmin);
  if (!isAdmin) return <LockPanel onRequireAdmin={onRequireAdmin} what="AI Gateway configuration" />;
  const policy: AnyRec = data?.routingPolicy || {};
  const bindings: Record<string, string[]> = policy.aliasBindings || {};
  const models: AnyRec[] = data?.models || [];
  const byClassification: Record<string, number> = {};
  for (const m of models) byClassification[String(m.classification)] = (byClassification[String(m.classification)] || 0) + 1;
  return (
    <div>
      <PageHeader title="AI Gateway" subtitle="OpenAI-compatible surface, route aliases, and free/paid model distribution (live admin data)." />
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <StatCard label="Models registered" value={String(models.length)} />
        <StatCard label="Free hosted" value={String(byClassification.free_hosted || 0)} />
        <StatCard label="Free restricted" value={String(byClassification.free_restricted || 0)} />
        <StatCard label="Paid hosted" value={String(byClassification.paid_hosted || 0)} hint="Never silently used" />
      </div>
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 mb-5">
        <div className="flex items-center gap-2 mb-3"><Globe className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Route aliases &amp; bindings</h3></div>
        <p className="text-xs text-slate-500 mb-2">Default alias: <span className="font-mono font-medium text-slate-700 dark:text-slate-200">{String(policy.defaultAlias || 'alo-auto')}</span>. Capability aliases (alo-image/alo-video/alo-audio) are served by their capability endpoints, not chat completions.</p>
        <table className="w-full text-xs text-slate-700 dark:text-slate-300">
          <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Alias</th><th className="pr-2">Bound models</th><th>Model ids</th></tr></thead>
          <tbody>
            {Object.entries(bindings).map(([alias, targets]) => (
              <tr key={alias} className="border-t border-slate-100 dark:border-slate-800/80">
                <td className="py-1.5 pr-2 font-mono">{alias}</td>
                <td className="pr-2 tabular-nums">{targets.length}</td>
                <td className="font-mono text-slate-500">{targets.length ? targets.join(', ') : '— (capability endpoint returns 503 until a matching-kind model is registered)'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">Gateway endpoints</h3>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
          {CAPABILITY_ENDPOINTS.map(([method, path, desc]) => (
            <li key={path} className="flex flex-wrap gap-2 py-1.5 text-slate-600 dark:text-slate-400">
              <span className="font-mono font-medium text-slate-800 dark:text-slate-200 w-12">{method}</span>
              <span className="font-mono">{path}</span>
              <span className="text-slate-500">{desc}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function StreamingMonitorView({ isAdmin, onRequireAdmin }: ViewProps) {
  const { data, error, loading } = useAdminFetch<AnyRec>('/admin/overview', isAdmin);
  if (!isAdmin) return <LockPanel onRequireAdmin={onRequireAdmin} what="Streaming monitor" />;
  const logs: AnyRec[] = (data?.recentLogs || []).filter((l: AnyRec) => l.streamed);
  return (
    <div>
      <PageHeader title="Streaming Monitor" subtitle="Streamed inference requests from the live request-log window (admin data)." />
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
        <StatCard label="Streamed requests (window)" value={String(logs.length)} />
        <StatCard label="Avg latency" value={logs.length ? `${Math.round(logs.reduce((s, l) => s + (Number(l.latencyMs) || 0), 0) / logs.length)} ms` : '—'} />
        <StatCard label="Non-2xx streamed" value={String(logs.filter((l) => Number(l.httpStatus) >= 400).length)} />
      </div>
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">No streamed requests recorded in the current window. Stream a chat completion from the Playground to see live entries here.</p>
        ) : (
          <table className="w-full text-xs text-slate-700 dark:text-slate-300">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Time</th><th className="pr-2">Model</th><th className="pr-2">Provider</th><th className="pr-2">Status</th><th>Latency</th></tr></thead>
            <tbody>
              {logs.slice(0, 25).map((l) => (
                <tr key={String(l.id)} className="border-t border-slate-100 dark:border-slate-800/80">
                  <td className="py-1.5 pr-2 text-slate-500">{String(l.timestamp || '').slice(11, 19)}</td>
                  <td className="pr-2 font-mono">{String(l.selectedModelId || l.requestedModel || '—')}</td>
                  <td className="pr-2 font-mono">{String(l.selectedProviderId || '—')}</td>
                  <td className="pr-2 tabular-nums">{String(l.httpStatus)}</td>
                  <td className="tabular-nums">{String(l.latencyMs)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function ApprovalsQueueView({ isAdmin, onRequireAdmin }: ViewProps) {
  const { data, error, loading, reload } = useAdminFetch<AnyRec>('/admin/platform/approvals', isAdmin);
  const [msg, setMsg] = useState<string | null>(null);
  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      await apiFetch(`/admin/platform/approvals/${id}/decide`, { method: 'POST', requireAdmin: true, body: JSON.stringify({ decision }) });
      setMsg(`Approval ${decision}.`);
      await reload();
    } catch (err) {
      setMsg(`Decision failed: ${(err as Error).message}`);
    }
  };
  if (!isAdmin) return <LockPanel onRequireAdmin={onRequireAdmin} what="Approval queue" />;
  const approvals: AnyRec[] = data?.approvals || [];
  const pending = approvals.filter((a) => a.status === 'pending');
  const decided = approvals.filter((a) => a.status !== 'pending').slice(0, 10);
  return (
    <div>
      <PageHeader title="Approval Queue" subtitle="Pending admin approvals for gated AgentOS runs and platform actions." />
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>}
      {msg && <p className="text-xs text-slate-600 dark:text-slate-300 mb-2">{msg}</p>}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 mb-4">
        <div className="flex items-center gap-2 mb-2"><ClipboardCheck className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pending ({pending.length})</h3></div>
        {pending.length === 0 ? <p className="text-xs text-slate-500">Nothing awaiting a decision.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            {pending.map((a) => (
              <li key={String(a.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-700 dark:text-slate-300">{String(a.summary)} <span className="text-slate-500">· {String(a.requestedBy)} · {String(a.createdAt)}</span></span>
                <span className="flex gap-2">
                  <button className={ghostBtn} onClick={() => void decide(String(a.id), 'approved')}><CheckCircle2 className="h-3.5 w-3.5" /> Approve</button>
                  <button className={ghostBtn} onClick={() => void decide(String(a.id), 'rejected')}><XCircle className="h-3.5 w-3.5" /> Reject</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">Recently decided</h3>
        {decided.length === 0 ? <p className="text-xs text-slate-500">No decisions recorded yet.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            {decided.map((a) => (
              <li key={String(a.id)} className="flex justify-between py-1.5 text-slate-600 dark:text-slate-400">
                <span>{String(a.summary)}</span><span>{String(a.status)} by {String(a.decidedBy || '—')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const SURFACE_ICONS: Record<string, React.ReactNode> = {
  'pocket-tts': <Mic className="h-4 w-4" />,
  'v2-video': <Clapperboard className="h-4 w-4" />,
  photocraft: <ImageIcon className="h-4 w-4" />,
  affine: <BookOpen className="h-4 w-4" />,
  signudoc: <FileSignature className="h-4 w-4" />,
};

export function MediaSurfaceView({ integrationId, title, isAdmin, onRequireAdmin }: ViewProps & { integrationId: string; title: string }) {
  const { data, error, loading, reload } = useAdminFetch<AnyRec>('/admin/platform/integrations', isAdmin);
  const [msg, setMsg] = useState<string | null>(null);
  const record: AnyRec | undefined = (data?.integrations || []).find((i: AnyRec) => i.id === integrationId);
  const probe = async () => {
    try {
      await apiFetch('/admin/platform/jobs', { method: 'POST', requireAdmin: true, body: JSON.stringify({ kind: 'integration-healthcheck', payload: { integrationId } }) });
      setMsg('Healthcheck job queued — watch Background Jobs in Platform & Agents.');
      await reload();
    } catch (err) {
      setMsg(`Probe failed to queue: ${(err as Error).message}`);
    }
  };
  if (!isAdmin) return <LockPanel onRequireAdmin={onRequireAdmin} what={title} />;
  return (
    <div>
      <PageHeader title={title} subtitle="Upstream integration contract and live verification state from the integration registry." />
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>}
      {msg && <p className="text-xs text-slate-600 dark:text-slate-300 mb-2">{msg}</p>}
      {!record ? (
        <p className="text-xs text-slate-500">No registry record loaded.</p>
      ) : (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-2 text-slate-500">
            {SURFACE_ICONS[integrationId]}<span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</span>
          </div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
            <div><dt className="text-slate-500">Upstream</dt><dd className="font-mono text-slate-800 dark:text-slate-200">{String(record.repo)}</dd></div>
            <div><dt className="text-slate-500">License</dt><dd className="text-slate-800 dark:text-slate-200">{String(record.license)}</dd></div>
            <div><dt className="text-slate-500">Verification status</dt><dd className="text-slate-800 dark:text-slate-200">{String(record.verificationStatus)}</dd></div>
            <div><dt className="text-slate-500">Endpoint</dt><dd className="font-mono text-slate-800 dark:text-slate-200">{String(record.endpoint || '— not configured')}</dd></div>
            <div><dt className="text-slate-500">Last probe</dt><dd className="text-slate-800 dark:text-slate-200">{record.lastCheckedAt ? `${String(record.lastCheckStatus)} · ${String(record.lastCheckedAt)}` : 'never'}</dd></div>
          </dl>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-3"><span className="font-medium text-slate-700 dark:text-slate-300">Boundary:</span> {String(record.boundary)}</p>
          <p className="text-xs text-slate-500 mt-1">{String(record.notes)}</p>
          <button className={`${primaryBtn} mt-4`} onClick={() => void probe()}><Play className="h-3.5 w-3.5" /> Probe endpoint now</button>
          <p className="text-[11px] text-slate-500 mt-2">Status promotes to integration_verified only after a successful live probe. Configure the endpoint in Platform &amp; Agents → Integrations.</p>
        </section>
      )}
    </div>
  );
}

export function SecurityCenterView({ isAdmin, onRequireAdmin }: ViewProps) {
  const { data: authStatus } = useAdminFetch<AnyRec>('/api/auth/status', true);
  const { data: platform } = useAdminFetch<AnyRec>('/admin/platform/overview', isAdmin);
  return (
    <div>
      <PageHeader title="Security Center" subtitle="Live authentication posture and platform security counters." />
      <div className="grid sm:grid-cols-2 gap-4">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
          <div className="flex items-center gap-2 mb-2"><ShieldCheck className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Authentication status</h3></div>
          <dl className="text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
            <div className="flex justify-between"><dt className="text-slate-500">Admin session</dt><dd>{isAdmin ? 'Active' : 'Not authenticated'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Pending approvals</dt><dd>{platform ? String(platform.pendingApprovals ?? '—') : '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Failed jobs</dt><dd>{platform ? String((platform.jobs as AnyRec)?.failed ?? '—') : '—'}</dd></div>
          </dl>
          {!isAdmin && <button className={`${primaryBtn} mt-3`} onClick={onRequireAdmin}>Authenticate as admin</button>}
          {authStatus && (
            <pre className="mt-3 max-h-40 overflow-auto rounded-md bg-slate-950 text-slate-100 p-3 text-[11px] leading-relaxed">{JSON.stringify(authStatus, null, 2).slice(0, 2000)}</pre>
          )}
        </section>
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">Hardening posture (implemented)</h3>
          <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-disc pl-4">
            <li>Scrypt admin passwords; timing-safe comparisons; dummy-verify against account-enumeration timing oracles</li>
            <li>Login throttling (10/min/IP), console endpoint limits, production claim lockout</li>
            <li>AES-256-GCM credential encryption; production boot fails fast without the encryption key</li>
            <li>SSRF: DNS-rebinding checks, redirect revalidation, private/metadata IP blocking (IPv4 + IPv6)</li>
            <li>CSP (frame-ancestors none), HSTS in production, nosniff, exact-match CORS</li>
            <li>Public overview redacted; sensitive collections admin-only</li>
            <li>Code Agent: path containment, fixed-argv allowlist (no shell), approval-gated execution</li>
          </ul>
          <p className="text-[11px] text-slate-500 mt-3">Full control inventory and residual risks: docs/security/.</p>
        </section>
        <AlertsPanel isAdmin={isAdmin} onRequireAdmin={onRequireAdmin} />
      </div>
    </div>
  );
}

export function SystemHealthView({ isAdmin, onRequireAdmin }: ViewProps) {
  const [health, setHealth] = useState<AnyRec | null>(null);
  const [ready, setReady] = useState<AnyRec | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { data: metrics, reload } = useAdminFetch<AnyRec>('/admin/platform/metrics', isAdmin);
  const loadPublic = useCallback(async () => {
    try {
      const [h, r] = await Promise.all([
        apiFetch<AnyRec>('/health'),
        apiFetch<AnyRec>('/ready').catch(() => null),
      ]);
      setHealth(h);
      setReady(r);
    } catch (err) {
      setNote(`Health probe failed: ${(err as Error).message}`);
    }
  }, []);
  useEffect(() => { void loadPublic(); }, [loadPublic]);
  return (
    <div>
      <PageHeader title="System Health" subtitle="Liveness, readiness, and bounded observability aggregates." />
      {note && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{note}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <StatCard label="Liveness" value={health ? String(health.status || 'ok') : '…'} hint={health ? String(health.service || '') : undefined} />
        <StatCard label="Ready" value={ready ? String(ready.ready) : 'unknown'} hint={ready ? `${String(ready.providersConfigured ?? 0)} providers configured` : '503 expected when unconfigured'} />
        <StatCard label="Requests (window)" value={metrics ? String((metrics.window as AnyRec)?.total ?? 0) : (isAdmin ? '…' : 'admin')} />
        <StatCard label="Error rate" value={metrics ? String(metrics.errorRate ?? 0) : (isAdmin ? '…' : 'admin')} />
      </div>
      {isAdmin ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Metrics</h3></div>
            <button className={ghostBtn} onClick={() => { void loadPublic(); void reload(); }}>Refresh</button>
          </div>
          {metrics && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-slate-700 dark:text-slate-300">
              <div><dt className="text-slate-500">Avg latency</dt><dd className="tabular-nums">{String(metrics.avgLatencyMs)} ms</dd></div>
              <div><dt className="text-slate-500">p95 latency</dt><dd className="tabular-nums">{String(metrics.p95LatencyMs)} ms</dd></div>
              <div><dt className="text-slate-500">Streamed</dt><dd className="tabular-nums">{String(metrics.streamed)}</dd></div>
              <div><dt className="text-slate-500">Tokens in/out</dt><dd className="tabular-nums">{String((metrics.tokens as AnyRec)?.input ?? 0)} / {String((metrics.tokens as AnyRec)?.output ?? 0)}</dd></div>
            </dl>
          )}
        </section>
      ) : (
        <LockPanel onRequireAdmin={onRequireAdmin} what="Detailed metrics" />
      )}
    </div>
  );
}

export function ConfigurationView({ isAdmin, onRequireAdmin, onOpenRouting }: ViewProps & { onOpenRouting?: () => void }) {
  const { data, error, loading } = useAdminFetch<AnyRec>('/admin/overview', isAdmin);
  if (!isAdmin) return <LockPanel onRequireAdmin={onRequireAdmin} what="Configuration" />;
  const policy: AnyRec = data?.routingPolicy || {};
  const toggles: [string, unknown][] = [
    ['Free models enabled', policy.enableFreeModels],
    ['Local models enabled', policy.enableLocalModels],
    ['Paid models enabled', policy.enablePaidModels],
    ['Paid fallback allowed', policy.allowPaidFallback],
  ];
  return (
    <div>
      <PageHeader title="Configuration" subtitle="Effective routing policy and gateway settings (live admin data; edit in Routing & Decisions)." />
      {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
        <div className="flex items-center gap-2 mb-3"><Settings className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Routing policy</h3></div>
        <dl className="text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
          <div className="flex justify-between"><dt className="text-slate-500">Default alias</dt><dd className="font-mono">{String(policy.defaultAlias || 'alo-auto')}</dd></div>
          {toggles.map(([label, value]) => (
            <div key={label} className="flex justify-between"><dt className="text-slate-500">{label}</dt><dd>{value === undefined ? '—' : String(value)}</dd></div>
          ))}
          <div className="flex justify-between"><dt className="text-slate-500">Gateway URL</dt><dd className="font-mono">{String(data?.gatewayUrl || '—')}</dd></div>
        </dl>
        {onOpenRouting && <button className={`${primaryBtn} mt-4`} onClick={onOpenRouting}>Open Routing &amp; Decisions</button>}
        <p className="text-[11px] text-slate-500 mt-3">Environment contract: docs/operations/ENVIRONMENT_CONTRACT.md</p>
      </section>
    </div>
  );
}
