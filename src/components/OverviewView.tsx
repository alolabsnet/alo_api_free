import React from 'react';
import { ArrowRight, RefreshCw, ShieldAlert, CheckCircle2, XCircle, Clock } from 'lucide-react';
import type { GatewayOverviewPayload, NavSection } from '../types';
import { formatRelativeTime } from '../api';
import {
  AloAlert,
  AloButton,
  AloCard,
  AloDataTable,
  AloMetricCard,
  AloSectionHeader,
  AloStatusLabel,
} from '@alolabs/design-system';

interface OverviewViewProps {
  data: GatewayOverviewPayload;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

function gateIcon(status: string) {
  if (status === 'PASS') return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />;
  if (status === 'FAIL') return <XCircle className="h-3.5 w-3.5 shrink-0" />;
  if (status === 'BLOCKED') return <ShieldAlert className="h-3.5 w-3.5 shrink-0" />;
  return <Clock className="h-3.5 w-3.5 shrink-0" />;
}

function gateTone(status: string): 'success' | 'error' | 'warning' | 'neutral' {
  if (status === 'PASS') return 'success';
  if (status === 'FAIL') return 'error';
  if (status === 'BLOCKED') return 'warning';
  return 'neutral';
}

export function OverviewView({ data, onNavigate, onRefresh, refreshing }: OverviewViewProps) {
  const { metrics, providers, circuitBreakers, releaseGates, routingPolicy, envStatus } = data;
  const totalClassified = metrics.freeTierRequests + metrics.localRequests + metrics.paidRequests;
  const freePct = totalClassified > 0 ? Math.round((metrics.freeTierRequests / totalClassified) * 100) : 0;
  const localPct = totalClassified > 0 ? Math.round((metrics.localRequests / totalClassified) * 100) : 0;
  const paidPct = totalClassified > 0 ? Math.round((metrics.paidRequests / totalClassified) * 100) : 0;

  return (
    <div className="space-y-8">
      <AloSectionHeader
        eyebrow={`ALO Labs · Intelligence. Engineered. · ${routingPolicy.mode === 'free_first' ? 'Free-first routing' : routingPolicy.mode} · Paid fallback ${routingPolicy.allowPaidFallback ? 'enabled' : 'locked off'}`}
        title="ALO AI Gateway Overview"
        description={
          <>
            Unified Anthropic and OpenAI-compatible gateway managing free-tier hosted APIs, local engines, capability-aware fallback, and single-key governance for{' '}
            <span className="font-mono text-xs text-[#101D50] dark:text-slate-200">api.alolabs.net</span>.
          </>
        }
        actions={
          <>
            <AloButton variant="outline" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </AloButton>
            <AloButton variant="accent" onClick={() => onNavigate('playground')}>
              Open Playground
              <ArrowRight className="h-3.5 w-3.5" />
            </AloButton>
          </>
        }
      />

      {!envStatus.canonicalRepoMounted && (
        <AloAlert
          tone="warning"
          title="Standalone Preview Environment"
          action={
            <button
              type="button"
              onClick={() => onNavigate('docs')}
              className="text-xs font-semibold underline underline-offset-4 hover:opacity-80 whitespace-nowrap"
            >
              Read Audit Report
            </button>
          }
        >
          Canonical <span className="font-mono">/home/user/alolabs</span> repository and Ubuntu host (<span className="font-mono">api.alolabs.net</span>) are not mounted here. Gate 0 and Gate 6 remain honestly marked BLOCKED. Gemini API credential is {envStatus.geminiConfigured ? 'configured on server' : 'not set'}.
        </AloAlert>
      )}

      {/* Primary KPI Strip (Single-Elevation, Zero Nested Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#E2E8F0] dark:border-[#23304F] rounded-xl bg-white dark:bg-[#111830] divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] dark:divide-[#23304F] overflow-hidden">
        <AloMetricCard
          label="Recorded Requests"
          value={metrics.totalRequests.toLocaleString()}
          meta={`${metrics.successfulRequests} ok · ${metrics.failedRequests} failed`}
        />
        <AloMetricCard
          label="Configured Providers"
          value={`${metrics.activeProviders} / ${metrics.totalProviders}`}
          meta={`${metrics.availableModels} enabled · ${metrics.validatedModels} validated models`}
        />
        <AloMetricCard
          label="Token Volume"
          value={metrics.totalTokens.toLocaleString()}
          meta={`${metrics.inputTokens.toLocaleString()} in · ${metrics.outputTokens.toLocaleString()} out`}
        />
        <AloMetricCard
          label="Latency (p50 / p95)"
          value={metrics.p50LatencyMs != null ? `${metrics.p50LatencyMs} ms` : '—'}
          meta={`p95: ${metrics.p95LatencyMs != null ? `${metrics.p95LatencyMs} ms` : '—'} · Fallbacks: ${metrics.fallbackEvents}`}
        />
      </div>

      {/* 12-Column Grid: Provider Health (7) + Distribution (5) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <AloCard padding="none" className="lg:col-span-7 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <div>
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Provider Health & Circuit Breakers
              </h2>
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Live runtime status derived from real probes and requests
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('providers')}
              className="text-xs font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
            >
              Manage Providers
            </button>
          </div>
          <AloDataTable
            caption="Provider health and circuit breaker state"
            headers={[
              { label: 'Provider' },
              { label: 'Health' },
              { label: 'Circuit' },
              { label: 'Priority', align: 'right' },
              { label: 'Last Check', align: 'right' },
            ]}
          >
            {providers.map((p) => {
              const cb = circuitBreakers.find((c) => c.providerId === p.id);
              const healthLabel =
                p.healthStatus === 'healthy'
                  ? 'Healthy'
                  : p.healthStatus === 'degraded'
                    ? 'Degraded'
                    : p.healthStatus === 'offline'
                      ? 'Offline'
                      : p.healthStatus === 'unconfigured'
                        ? 'Unconfigured'
                        : 'Not Probed';
              const tone =
                p.healthStatus === 'healthy'
                  ? 'success'
                  : p.healthStatus === 'degraded'
                    ? 'warning'
                    : p.healthStatus === 'offline'
                      ? 'error'
                      : 'neutral';

              return (
                <tr key={p.id} className="hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/70 transition-colors">
                  <td className="pl-5 pr-4 py-3">
                    <div className="font-medium text-[#101D50] dark:text-slate-100">{p.name}</div>
                    <div className="text-[11px] text-[#526074] dark:text-slate-400">
                      {p.isLocal ? 'Local engine' : 'Hosted API'} ·{' '}
                      {p.hasEnvKey
                        ? 'Env key set'
                        : p.hasStoredCredential
                          ? 'Encrypted key stored'
                          : p.requiresApiKey
                            ? 'No key set'
                            : 'No key required'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <AloStatusLabel tone={tone} label={healthLabel} />
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#283556] dark:text-slate-300">
                    {cb?.state || 'CLOSED'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#283556] dark:text-slate-300">
                    P{p.priority}
                  </td>
                  <td className="pl-4 pr-5 py-3 text-right text-[#526074] dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatRelativeTime(p.lastHealthCheckAt)}
                  </td>
                </tr>
              );
            })}
          </AloDataTable>
        </AloCard>

        <AloCard className="lg:col-span-5 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Inference Tier Distribution
            </h2>
            <p className="text-xs text-[#526074] dark:text-slate-400">
              {totalClassified > 0
                ? `${totalClassified} classified inference request${totalClassified === 1 ? '' : 's'} logged`
                : 'No live inference requests logged yet'}
            </p>
          </div>

          <div
            className="h-2.5 w-full rounded-full bg-[#EDF1F8] dark:bg-[#1E2A4A] overflow-hidden flex"
            role="img"
            aria-label={`Local ${localPct}%, Free-tier ${freePct}%, Paid ${paidPct}%`}
          >
            {totalClassified > 0 ? (
              <>
                <div className="bg-[#101D50] dark:bg-[#94A3B8] h-full transition-all" style={{ width: `${localPct}%` }} />
                <div className="bg-[#1454B8] dark:bg-[#3B82F6] h-full transition-all" style={{ width: `${freePct}%` }} />
                <div className="bg-[#F4510B] h-full transition-all" style={{ width: `${paidPct}%` }} />
              </>
            ) : (
              <div className="w-full h-full bg-[#E2E8F0] dark:bg-[#1E2A4A]" />
            )}
          </div>

          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845] text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#283556] dark:text-slate-300">Local Engine Requests</span>
              <span className="font-mono tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.localRequests} ({localPct}%)
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#283556] dark:text-slate-300">Free-Tier Hosted Requests</span>
              <span className="font-mono tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.freeTierRequests} ({freePct}%)
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#283556] dark:text-slate-300">Paid Hosted Requests</span>
              <span className="font-mono tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.paidRequests} ({paidPct}%)
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#283556] dark:text-slate-300">Active ALO API Keys</span>
              <span className="font-mono tabular-nums text-[#101D50] dark:text-slate-100">
                {metrics.activeApiKeys}
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#283556] dark:text-slate-300">Estimated Recorded Cost</span>
              <span className="font-mono tabular-nums text-[#101D50] dark:text-slate-100">
                ${metrics.estimatedCostUsd.toFixed(4)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <AloButton variant="outline" onClick={() => onNavigate('routing')} className="flex-1">
              Decisions Router
            </AloButton>
            <AloButton variant="primary" onClick={() => onNavigate('keys')} className="flex-1">
              Issue API Key
            </AloButton>
          </div>
        </AloCard>
      </div>

      {/* Release Gates Truth Table */}
      <AloCard padding="none" className="overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Release Gate Status
            </h2>
            <p className="text-xs text-[#526074] dark:text-slate-400">
              Strict evidence tracking — blocked gates are never marked passed
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="text-xs font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
          >
            View Documentation
          </button>
        </div>
        <AloDataTable
          caption="Release gate verification table"
          headers={[
            { label: 'Gate' },
            { label: 'Milestone' },
            { label: 'Status' },
            { label: 'Evidence & Current State' },
          ]}
        >
          {releaseGates.map((g) => (
            <tr key={g.id} className="hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/70 transition-colors">
              <td className="pl-5 pr-4 py-3 font-mono font-medium text-[#101D50] dark:text-slate-100 whitespace-nowrap">
                {g.gate}
              </td>
              <td className="px-4 py-3 font-medium text-[#283556] dark:text-slate-200 whitespace-nowrap">
                {g.title}
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                <AloStatusLabel
                  tone={gateTone(g.status)}
                  label={g.status}
                  icon={gateIcon(g.status)}
                />
              </td>
              <td className="pl-4 pr-5 py-3 text-[#526074] dark:text-slate-400 leading-relaxed max-w-xl">
                {g.evidence}
              </td>
            </tr>
          ))}
        </AloDataTable>
      </AloCard>
    </div>
  );
}
