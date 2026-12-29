import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  GitBranch,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { formatRelativeTime } from '../api';
import type { GatewayOverviewPayload, NavSection, ProviderSummary } from '../types';

interface GatewayDashboardProps {
  data: GatewayOverviewPayload;
  isAdmin: boolean;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

function providerHealthLabel(provider: ProviderSummary): string {
  if (provider.healthStatus === 'healthy') return 'Healthy';
  if (provider.healthStatus === 'degraded') return 'Degraded';
  if (provider.healthStatus === 'offline') return 'Offline';
  if (provider.healthStatus === 'unconfigured') return 'Key needed';
  return 'Not probed';
}

function providerHealthClass(provider: ProviderSummary): string {
  if (provider.healthStatus === 'healthy') return 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#4ADE80]/10 dark:text-[#4ADE80]';
  if (provider.healthStatus === 'degraded') return 'bg-[#FFFBEB] text-[#B45309] dark:bg-[#FBBF24]/10 dark:text-[#FBBF24]';
  if (provider.healthStatus === 'offline') return 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#F87171]/10 dark:text-[#F87171]';
  return 'bg-[#F6F8FC] text-[#526074] dark:bg-[#17213F] dark:text-slate-400';
}

function MetricCard({
  label,
  value,
  meta,
  icon: Icon,
  accent = false,
}: {
  label: string;
  value: string | number;
  meta: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#23304F] dark:bg-[#111830]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#526074] dark:text-slate-400">{label}</p>
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${accent ? 'bg-[#FFF3ED] text-[#C23E06] dark:bg-[#F4510B]/15 dark:text-[#FB923C]' : 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#60A5FA]'}`}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className="mt-3 font-mono text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
      <p className="mt-2 text-[11px] leading-4 text-[#526074] dark:text-slate-400">{meta}</p>
    </div>
  );
}

function PanelHeader({ id, title, description, action }: { id?: string; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4 dark:border-[#23304F]">
      <div>
        <h2 id={id} className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-1 text-[11px] leading-4 text-[#526074] dark:text-slate-400">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function GatewayDashboard({ data, isAdmin, onNavigate, onRefresh, refreshing }: GatewayDashboardProps) {
  const [copied, setCopied] = useState(false);
  const { metrics, providers, routingPolicy } = data;
  const enabledModels = data.models.filter((model) => model.enabled && model.classification !== 'disabled');
  const freeModels = enabledModels.filter((model) => model.classification === 'free_hosted' || model.classification === 'free_restricted');
  const aliases = Object.keys(routingPolicy.aliasBindings || {});
  const unconfigured = providers.filter((provider) => provider.healthStatus === 'unconfigured').length;
  const classifiedRequests = metrics.freeTierRequests + metrics.localRequests + metrics.paidRequests;
  const gatewayBase = typeof window === 'undefined'
    ? `${data.gatewayUrl.replace(/\/$/, '')}/v1`
    : `${window.location.origin}/v1`;
  const quickstart = [
    `curl ${gatewayBase}/chat/completions \\`,
    "  -H \"Content-Type: application/json\" \\",
    "  -H \"Authorization: Bearer YOUR_ALO_API_KEY\" \\",
    "  -d '{",
    "    \"model\": \"alo-auto\",",
    "    \"messages\": [{\"role\": \"user\", \"content\": \"Hello ALO\"}]",
    "  }'",
  ].join("\n");

  const distribution = [
    { label: 'Free tier', value: metrics.freeTierRequests, color: 'bg-[#1454B8] dark:bg-[#60A5FA]' },
    { label: 'Local', value: metrics.localRequests, color: 'bg-[#C23E06] dark:bg-[#FB923C]' },
    { label: 'Paid', value: metrics.paidRequests, color: 'bg-[#101D50] dark:bg-slate-400' },
  ];
  const maxDistribution = Math.max(...distribution.map((item) => item.value), 1);

  async function copyQuickstart() {
    try {
      await navigator.clipboard.writeText(quickstart);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#C23E06] dark:text-[#FB923C]">
            <Sparkles className="h-3.5 w-3.5" /> ALO Labs · Control plane
          </div>
          <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Gateway overview</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#526074] dark:text-slate-400">
            Traffic, provider health, and free-first routing—one clear view of your ALO inference service.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#283556] hover:bg-[#F6F8FC] disabled:opacity-50 dark:border-[#23304F] dark:bg-[#111830] dark:text-slate-200 dark:hover:bg-[#17213F]">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button type="button" onClick={() => onNavigate('playground')} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-[#1454B8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F459A] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB]">
            Open playground <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white p-1 dark:border-[#23304F] dark:bg-[#111830]">
        {[
          { label: 'Overview', section: 'gateway' as NavSection, active: true },
          { label: 'Providers', section: 'providers' as NavSection, active: false },
          { label: 'Models', section: 'models' as NavSection, active: false },
          { label: 'Routing', section: 'routing' as NavSection, active: false },
          { label: 'API keys', section: 'keys' as NavSection, active: false },
        ].map((tab) => (
          <button
            key={tab.label}
            type="button"
            onClick={() => onNavigate(tab.section)}
            className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${tab.active ? 'bg-[#101D50] text-white dark:bg-[#1454B8]' : 'text-[#526074] hover:bg-[#F6F8FC] dark:text-slate-400 dark:hover:bg-[#17213F]'}`}
          >
            {tab.label}
          </button>
        ))}
        <button type="button" onClick={() => onNavigate('catalog')} className="ml-auto shrink-0 rounded-lg px-3.5 py-2 text-xs font-medium text-[#1454B8] hover:bg-[#EEF4FD] dark:text-[#60A5FA] dark:hover:bg-[#1454B8]/20">
          Free AI catalog <ArrowUpRight className="ml-1 inline h-3 w-3" />
        </button>
      </div>

      {unconfigured > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-[#FCD5C3] bg-[#FFF3ED] px-4 py-3 text-xs text-[#7C2D12] sm:flex-row sm:items-center sm:justify-between dark:border-[#F4510B]/35 dark:bg-[#F4510B]/10 dark:text-[#FB923C]" role="status">
          <div className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>{unconfigured} provider{unconfigured === 1 ? '' : 's'} need attention.</strong> Add credentials or enable a local engine before inference requests can succeed.</span></div>
          <button type="button" onClick={() => onNavigate('providers')} className="shrink-0 text-left font-semibold underline underline-offset-4 sm:text-right">Review providers</button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard label="Total requests" value={metrics.totalRequests.toLocaleString()} meta={`${metrics.successfulRequests.toLocaleString()} successful · ${metrics.failedRequests.toLocaleString()} failed`} icon={Activity} />
        <MetricCard label="Enabled providers" value={`${metrics.activeProviders} / ${metrics.totalProviders}`} meta={`${providers.filter((provider) => provider.enabled).length} enabled in the registry`} icon={Server} />
        <MetricCard label="Available models" value={metrics.availableModels.toLocaleString()} meta={`${freeModels.length} free / quota · ${metrics.validatedModels} validated`} icon={Layers} />
        <MetricCard label="Free-first routing" value={routingPolicy.mode === 'free_first' ? 'ON' : 'OFF'} meta={`Paid fallback ${routingPolicy.allowPaidFallback ? 'allowed' : 'locked off'}`} icon={ShieldCheck} accent />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white xl:col-span-2 dark:border-[#23304F] dark:bg-[#111830]" aria-labelledby="usage-analytics-title">
          <PanelHeader
            id="usage-analytics-title"
            title="Usage analytics"
            description="Recorded gateway traffic, not provider billing."
            action={<span className="rounded-md bg-[#F6F8FC] px-2.5 py-1 font-mono text-[10px] text-[#526074] dark:bg-[#17213F] dark:text-slate-400">All time</span>}
          />
          <div className="p-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#526074] dark:text-slate-400">Tokens processed</p>
                <p className="mt-2 font-mono text-3xl font-semibold tabular-nums">{metrics.totalTokens.toLocaleString()}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-[#526074] dark:text-slate-400">Estimated cost</p>
                <p className="mt-2 font-mono text-lg font-semibold text-[#C23E06] dark:text-[#FB923C]">${metrics.estimatedCostUsd.toFixed(4)}</p>
              </div>
            </div>

            {metrics.totalRequests === 0 ? (
              <div className="mt-6 flex min-h-44 flex-col items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-[#F6F8FC] px-5 text-center dark:border-[#33446D] dark:bg-[#0B1020]">
                <Activity className="h-6 w-6 text-[#94A3B8]" />
                <p className="mt-3 text-sm font-semibold">No requests recorded yet</p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-[#526074] dark:text-slate-400">Send a request through the playground or your client. Real usage will appear here automatically.</p>
                <button type="button" onClick={() => onNavigate('playground')} className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Try the playground <ChevronRight className="h-3 w-3" /></button>
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                {distribution.map((item) => (
                  <div key={item.label} className="grid grid-cols-[80px_1fr_60px] items-center gap-3 text-xs">
                    <span className="text-[#526074] dark:text-slate-400">{item.label}</span>
                    <div className="h-2 overflow-hidden rounded-full bg-[#EDF1F8] dark:bg-[#17213F]">
                      <div className={`h-full rounded-full ${item.color}`} style={{ width: `${(item.value / maxDistribution) * 100}%` }} />
                    </div>
                    <span className="text-right font-mono tabular-nums">{item.value.toLocaleString()}</span>
                  </div>
                ))}
                <p className="text-[11px] text-[#526074] dark:text-slate-400">{classifiedRequests.toLocaleString()} classified requests · {metrics.fallbackEvents.toLocaleString()} fallback events</p>
              </div>
            )}

            <div className="mt-6 grid grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-4 sm:grid-cols-4 dark:border-[#23304F]">
              <div><p className="text-[10px] uppercase tracking-wide text-[#64748B]">Input tokens</p><p className="mt-1 font-mono text-sm font-semibold">{metrics.inputTokens.toLocaleString()}</p></div>
              <div><p className="text-[10px] uppercase tracking-wide text-[#64748B]">Output tokens</p><p className="mt-1 font-mono text-sm font-semibold">{metrics.outputTokens.toLocaleString()}</p></div>
              <div><p className="text-[10px] uppercase tracking-wide text-[#64748B]">p50 latency</p><p className="mt-1 font-mono text-sm font-semibold">{metrics.p50LatencyMs == null ? '—' : `${metrics.p50LatencyMs} ms`}</p></div>
              <div><p className="text-[10px] uppercase tracking-wide text-[#64748B]">Active keys</p><p className="mt-1 font-mono text-sm font-semibold">{metrics.activeApiKeys}</p></div>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#111830]" aria-labelledby="routing-policy-title">
          <PanelHeader id="routing-policy-title" title="Routing policy" description="The rules ALO applies to every request." action={<GitBranch className="h-4 w-4 text-[#1454B8] dark:text-[#60A5FA]" />} />
          <div className="p-5">
            <div className="flex items-center justify-between rounded-lg bg-[#EEF4FD] p-3 dark:bg-[#1454B8]/20">
              <div><p className="text-xs font-semibold text-[#1454B8] dark:text-[#60A5FA]">{routingPolicy.mode.replaceAll('_', ' ')}</p><p className="mt-1 text-[10px] text-[#526074] dark:text-slate-400">Default route: <code>{routingPolicy.defaultAlias}</code></p></div>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#15803D] dark:bg-[#17213F] dark:text-[#4ADE80]"><Check className="h-4 w-4" /></span>
            </div>
            <dl className="mt-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3"><dt className="text-[#526074] dark:text-slate-400">Paid fallback</dt><dd className="inline-flex items-center gap-1 font-medium">{routingPolicy.allowPaidFallback ? <Zap className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{routingPolicy.allowPaidFallback ? 'Allowed' : 'Locked off'}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-[#526074] dark:text-slate-400">Max retries</dt><dd className="font-mono">{routingPolicy.maxRetries}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-[#526074] dark:text-slate-400">Request timeout</dt><dd className="font-mono">{Math.round(routingPolicy.requestTimeoutMs / 1000)}s</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-[#526074] dark:text-slate-400">Priority order</dt><dd className="text-right font-mono text-[10px]">{routingPolicy.priorityOrder.join(' → ')}</dd></div>
            </dl>
            <div className="mt-5 border-t border-[#E2E8F0] pt-4 dark:border-[#23304F]">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">Route aliases</p>
              <div className="mt-2 flex flex-wrap gap-1.5">{aliases.slice(0, 6).map((alias) => <code key={alias} className="rounded bg-[#F6F8FC] px-2 py-1 font-mono text-[10px] text-[#1454B8] dark:bg-[#17213F] dark:text-[#60A5FA]">{alias}</code>)}{aliases.length > 6 && <span className="px-1 py-1 text-[10px] text-[#526074]">+{aliases.length - 6} more</span>}</div>
            </div>
            <button type="button" onClick={() => onNavigate('routing')} className="mt-5 inline-flex items-center gap-1 text-xs font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Edit routing policy <ArrowUpRight className="h-3 w-3" /></button>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white xl:col-span-2 dark:border-[#23304F] dark:bg-[#111830]" aria-labelledby="provider-health-title">
          <PanelHeader id="provider-health-title" title="Provider health" description="Live registry status and circuit state." action={<button type="button" onClick={() => onNavigate('providers')} className="text-[11px] font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Manage</button>} />
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
            {providers.map((provider) => {
              const circuit = data.circuitBreakers.find((item) => item.providerId === provider.id);
              return (
                <div key={provider.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#60A5FA]">{provider.isLocal ? <Terminal className="h-4 w-4" /> : <Server className="h-4 w-4" />}</span>
                    <div className="min-w-0"><p className="truncate text-xs font-semibold">{provider.name}</p><p className="mt-1 text-[10px] text-[#64748B] dark:text-slate-500">{provider.type} · priority {provider.priority} {provider.isLocal ? '· local' : ''}</p></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-12 sm:pl-0">
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${providerHealthClass(provider)}`}>{providerHealthLabel(provider)}</span>
                    <span className="rounded-full bg-[#F6F8FC] px-2.5 py-1 font-mono text-[10px] text-[#526074] dark:bg-[#17213F] dark:text-slate-400">{circuit?.state || 'UNKNOWN'}</span>
                    <span className="text-[10px] text-[#64748B] dark:text-slate-500">{provider.enabled ? 'Enabled' : 'Disabled'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#111830]" aria-labelledby="quickstart-title">
          <PanelHeader id="quickstart-title" title="Quick start" description="Your first request in one command." action={<Code2 className="h-4 w-4 text-[#1454B8] dark:text-[#60A5FA]" />} />
          <div className="p-5">
            <div className="rounded-lg bg-[#0B1020] p-4 text-[#F1F5F9]">
              <div className="flex items-center justify-between gap-2"><span className="font-mono text-[10px] uppercase tracking-wide text-slate-400">OpenAI compatible</span><button type="button" onClick={copyQuickstart} className="inline-flex items-center gap-1 text-[10px] text-slate-300 hover:text-white" aria-label="Copy quick start command">{copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{copied ? 'Copied' : 'Copy'}</button></div>
              <pre className="mt-3 max-h-44 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-5 text-slate-200">{quickstart}</pre>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 text-[11px] text-[#526074] dark:text-slate-400"><span className="flex items-center gap-1.5"><KeyRound className="h-3.5 w-3.5" /> API key required</span><button type="button" onClick={() => onNavigate('docs')} className="inline-flex items-center gap-1 font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Full guide <ExternalLink className="h-3 w-3" /></button></div>
          </div>
        </section>
      </div>

      <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#111830]" aria-labelledby="recent-activity-title">
        <PanelHeader id="recent-activity-title" title="Recent activity" description={isAdmin ? 'Admin request logs and routing decisions.' : 'Public activity is limited to aggregate metrics.'} action={<span className="inline-flex items-center gap-1 text-[10px] text-[#526074] dark:text-slate-400"><Clock className="h-3 w-3" /> Live registry</span>} />
        {data.recentLogs.length === 0 ? (
          <div className="flex flex-col items-center px-5 py-10 text-center"><Activity className="h-5 w-5 text-[#94A3B8]" /><p className="mt-3 text-xs font-semibold">No request logs to show</p><p className="mt-1 text-[11px] text-[#526074] dark:text-slate-400">Run the playground or connect a client to start seeing routing decisions.</p></div>
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-[#F6F8FC] text-[10px] uppercase tracking-wide text-[#64748B] dark:bg-[#0B1020] dark:text-slate-500"><tr><th className="px-5 py-3 font-medium">Time</th><th className="px-4 py-3 font-medium">Model</th><th className="px-4 py-3 font-medium">Provider</th><th className="px-4 py-3 font-medium">Status</th><th className="px-5 py-3 text-right font-medium">Latency</th></tr></thead><tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">{data.recentLogs.slice(0, 8).map((log) => <tr key={log.id}><td className="px-5 py-3 text-[#526074] dark:text-slate-400">{formatRelativeTime(log.timestamp)}</td><td className="px-4 py-3 font-mono text-[11px]">{log.requestedModel}</td><td className="px-4 py-3 text-[11px]">{log.selectedProviderId || '—'}</td><td className="px-4 py-3"><span className={log.httpStatus < 400 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}>{log.httpStatus}</span></td><td className="px-5 py-3 text-right font-mono text-[11px]">{log.latencyMs} ms</td></tr>)}</tbody></table></div>
        )}
      </section>

      <section className="flex flex-col justify-between gap-4 rounded-xl bg-[#101D50] p-5 text-white sm:flex-row sm:items-center dark:bg-[#17213F]">
        <div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-[#FB923C]"><Sparkles className="h-4 w-4" /></span><div><h2 className="text-sm font-semibold">Looking for a free provider?</h2><p className="mt-1 text-xs leading-5 text-slate-300">Browse the ALO directory and compare provider terms, setup requirements, and local options.</p></div></div>
        <button type="button" onClick={() => onNavigate('catalog')} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-[#101D50] hover:bg-[#EEF4FD]">Explore free AI <ArrowRight className="h-3.5 w-3.5" /></button>
      </section>
    </div>
  );
}
