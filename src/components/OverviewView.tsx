import React from 'react';
import { ArrowRight, RefreshCw, ShieldAlert, CheckCircle2, XCircle, Clock } from 'lucide-react';
import type { GatewayOverviewPayload, NavSection } from '../types';
import { formatRelativeTime } from '../api';

interface OverviewViewProps {
  data: GatewayOverviewPayload;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

function gateIcon(status: string) {
  if (status === 'PASS') return <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />;
  if (status === 'FAIL') return <XCircle className="h-3.5 w-3.5 text-error shrink-0" />;
  if (status === 'BLOCKED') return <ShieldAlert className="h-3.5 w-3.5 text-warning shrink-0" />;
  return <Clock className="h-3.5 w-3.5 text-muted shrink-0" />;
}

export function OverviewView({ data, onNavigate, onRefresh, refreshing }: OverviewViewProps) {
  const { metrics, providers, circuitBreakers, releaseGates, routingPolicy, envStatus } = data;
  const totalClassified = metrics.freeTierRequests + metrics.localRequests + metrics.paidRequests;
  const freePct = totalClassified > 0 ? Math.round((metrics.freeTierRequests / totalClassified) * 100) : 0;
  const localPct = totalClassified > 0 ? Math.round((metrics.localRequests / totalClassified) * 100) : 0;
  const paidPct = totalClassified > 0 ? Math.round((metrics.paidRequests / totalClassified) * 100) : 0;

  return (
    <div className="space-y-8">
      {/* Intro Heading */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-line pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-muted ">
            ALO Labs Inference Control Plane · {routingPolicy.mode === 'free_first' ? 'Free-first routing' : routingPolicy.mode} · Paid fallback {routingPolicy.allowPaidFallback ? 'enabled' : 'locked off'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground " style={{ textWrap: 'balance' }}>
            ALO AI Gateway Overview
          </h1>
          <p className="text-sm text-foreground leading-relaxed">
            Unified Anthropic and OpenAI-compatible gateway managing free-tier hosted APIs, local engines, capability-aware fallback, and single-key governance for <span className="font-mono text-xs text-foreground ">ai.alolabs.net</span>.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-foreground border border-line bg-surface rounded-lg hover:bg-surface-subtle transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('playground')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-on-primary bg-primary rounded-lg hover:bg-secondary transition-colors whitespace-nowrap shrink-0"
          >
            Open Playground
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Honest Environment Notice */}
      {!envStatus.canonicalRepoMounted && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-warning/40 bg-warning-soft/70 px-4 py-3.5 text-xs text-warning ">
          <div className="space-y-0.5">
            <p className="font-semibold">Standalone Preview Environment</p>
            <p className="text-warning ">
              Canonical <span className="font-mono">/home/user/alolabs</span> repository and Ubuntu host (<span className="font-mono">ai.alolabs.net</span>) are not mounted here. Gate 0 and Gate 6 remain honestly marked BLOCKED. Gemini API credential is {envStatus.geminiConfigured ? 'configured on server' : 'not set'}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="text-xs font-semibold text-warning underline underline-offset-4 hover:opacity-80 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Read Audit Report
          </button>
        </div>
      )}

      {/* Primary KPI Grid (Single-Elevation, Zero Nested Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-line rounded-xl bg-surface divide-y lg:divide-y-0 lg:divide-x divide-line overflow-hidden">
        <div className="p-5">
          <p className="text-xs text-muted ">Recorded Requests</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-foreground ">
            {metrics.totalRequests.toLocaleString()}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            {metrics.successfulRequests} ok · {metrics.failedRequests} failed
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-muted ">Configured Providers</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-foreground ">
            {metrics.activeProviders} / {metrics.totalProviders}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            {metrics.availableModels} enabled · {metrics.validatedModels} validated models
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-muted ">Token Volume</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-foreground ">
            {metrics.totalTokens.toLocaleString()}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            {metrics.inputTokens.toLocaleString()} in · {metrics.outputTokens.toLocaleString()} out
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-muted ">Latency (p50 / p95)</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-foreground ">
            {metrics.p50LatencyMs != null ? `${metrics.p50LatencyMs} ms` : '—'}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            p95: {metrics.p95LatencyMs != null ? `${metrics.p95LatencyMs} ms` : '—'} · Fallbacks: {metrics.fallbackEvents}
          </p>
        </div>
      </div>

      {/* Routing Tier Distribution + Provider Health */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl border border-line bg-surface overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-line ">
            <div>
              <h2 className="text-sm font-semibold text-foreground ">Provider Health & Circuit Breakers</h2>
              <p className="text-xs text-muted ">Live runtime status derived from real probes and requests</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('providers')}
              className="text-xs font-medium text-brand hover:underline whitespace-nowrap shrink-0"
            >
              Manage Providers
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Health</th>
                  <th className="px-4 py-2.5 font-medium">Circuit</th>
                  <th className="px-4 py-2.5 font-medium text-right">Priority</th>
                  <th className="px-5 py-2.5 font-medium text-right">Last Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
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
                  const healthColor =
                    p.healthStatus === 'healthy'
                      ? 'text-success '
                      : p.healthStatus === 'degraded'
                        ? 'text-warning '
                        : p.healthStatus === 'offline'
                          ? 'text-error '
                          : 'text-muted ';

                  return (
                    <tr key={p.id} className="hover:bg-surface-subtle/70 transition-colors">
                      <td className="px-5 py-3">
                        <div className="font-medium text-foreground ">{p.name}</div>
                        <div className="text-[11px] text-muted ">
                          {p.isLocal ? 'Local engine' : 'Hosted API'} · {p.hasEnvKey ? 'Env key set' : p.hasStoredCredential ? 'Encrypted key stored' : p.requiresApiKey ? 'No key set' : 'No key required'}
                        </div>
                      </td>
                      <td className={`px-4 py-3 font-medium ${healthColor}`}>{healthLabel}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-foreground ">
                        {cb?.state || 'CLOSED'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground ">
                        P{p.priority}
                      </td>
                      <td className="px-5 py-3 text-right text-muted tabular-nums whitespace-nowrap">
                        {formatRelativeTime(p.lastHealthCheckAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Free / Local / Paid Split & Keys */}
        <div className="lg:col-span-5 rounded-xl border border-line bg-surface p-5 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-foreground ">Inference Tier Distribution</h2>
            <p className="text-xs text-muted ">
              {totalClassified > 0
                ? `${totalClassified} classified inference request${totalClassified === 1 ? '' : 's'} logged`
                : 'No live inference requests logged yet'}
            </p>
          </div>

          <div className="h-2.5 w-full rounded-full bg-surface-subtle overflow-hidden flex">
            {totalClassified > 0 ? (
              <>
                <div className="bg-primary h-full transition-all" style={{ width: `${localPct}%` }} />
                <div className="bg-success h-full transition-all" style={{ width: `${freePct}%` }} />
                <div className="bg-warning h-full transition-all" style={{ width: `${paidPct}%` }} />
              </>
            ) : (
              <div className="w-full h-full bg-surface-subtle/70 " />
            )}
          </div>

          <div className="divide-y divide-line text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-foreground ">Local Engine Requests</span>
              <span className="font-mono tabular-nums text-foreground ">{metrics.localRequests} ({localPct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-foreground ">Free-Tier Hosted Requests</span>
              <span className="font-mono tabular-nums text-foreground ">{metrics.freeTierRequests} ({freePct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-foreground ">Paid Hosted Requests</span>
              <span className="font-mono tabular-nums text-foreground ">{metrics.paidRequests} ({paidPct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-foreground ">Active ALO API Keys</span>
              <span className="font-mono tabular-nums text-foreground ">{metrics.activeApiKeys}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-foreground ">Estimated Recorded Cost</span>
              <span className="font-mono tabular-nums text-foreground ">${metrics.estimatedCostUsd.toFixed(4)}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('routing')}
              className="flex-1 px-3 py-2 text-xs font-medium text-foreground border border-line rounded-lg hover:bg-surface-subtle transition-colors whitespace-nowrap"
            >
              Decisions Router
            </button>
            <button
              type="button"
              onClick={() => onNavigate('keys')}
              className="flex-1 px-3 py-2 text-xs font-medium text-foreground border border-line rounded-lg hover:bg-surface-subtle transition-colors whitespace-nowrap"
            >
              Issue API Key
            </button>
          </div>
        </div>
      </div>

      {/* Release Gates Truth Table */}
      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground ">Release Gate Status</h2>
            <p className="text-xs text-muted ">Strict evidence tracking — blocked gates are never marked passed</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="text-xs font-medium text-brand hover:underline whitespace-nowrap shrink-0"
          >
            View Documentation
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
              <tr>
                <th className="px-5 py-2.5 font-medium whitespace-nowrap">Gate</th>
                <th className="px-4 py-2.5 font-medium">Milestone</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Status</th>
                <th className="px-5 py-2.5 font-medium">Evidence & Current State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line ">
              {releaseGates.map((g) => (
                <tr key={g.id} className="hover:bg-surface-subtle/70 transition-colors">
                  <td className="px-5 py-3 font-mono font-medium text-foreground whitespace-nowrap">
                    {g.gate}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground whitespace-nowrap">
                    {g.title}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground ">
                      {gateIcon(g.status)}
                      {g.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-foreground leading-relaxed max-w-xl">
                    {g.evidence}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
