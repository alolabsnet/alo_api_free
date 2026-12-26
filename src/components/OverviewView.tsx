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
  if (status === 'PASS') return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  if (status === 'FAIL') return <XCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400 shrink-0" />;
  if (status === 'BLOCKED') return <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
  return <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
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
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            ALO Labs Inference Control Plane · {routingPolicy.mode === 'free_first' ? 'Free-first routing' : routingPolicy.mode} · Paid fallback {routingPolicy.allowPaidFallback ? 'enabled' : 'locked off'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100" style={{ textWrap: 'balance' }}>
            ALO AI Gateway Overview
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Unified Anthropic and OpenAI-compatible gateway managing free-tier hosted APIs, local engines, capability-aware fallback, and single-key governance for <span className="font-mono text-xs text-slate-800 dark:text-slate-200">ai.alolabs.net</span>.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('playground')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors whitespace-nowrap shrink-0"
          >
            Open Playground
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Honest Environment Notice */}
      {!envStatus.canonicalRepoMounted && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3.5 text-xs text-amber-900 dark:text-amber-200">
          <div className="space-y-0.5">
            <p className="font-semibold">Standalone Preview Environment</p>
            <p className="text-amber-800 dark:text-amber-300/90">
              Canonical <span className="font-mono">/home/user/alolabs</span> repository and Ubuntu host (<span className="font-mono">ai.alolabs.net</span>) are not mounted here. Gate 0 and Gate 6 remain honestly marked BLOCKED. Gemini API credential is {envStatus.geminiConfigured ? 'configured on server' : 'not set'}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="text-xs font-semibold text-amber-900 dark:text-amber-200 underline underline-offset-4 hover:opacity-80 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Read Audit Report
          </button>
        </div>
      )}

      {/* Primary KPI Grid (Single-Elevation, Zero Nested Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Recorded Requests</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.totalRequests.toLocaleString()}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.successfulRequests} ok · {metrics.failedRequests} failed
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Configured Providers</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.activeProviders} / {metrics.totalProviders}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.availableModels} enabled · {metrics.validatedModels} validated models
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Token Volume</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.totalTokens.toLocaleString()}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {metrics.inputTokens.toLocaleString()} in · {metrics.outputTokens.toLocaleString()} out
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Latency (p50 / p95)</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.p50LatencyMs != null ? `${metrics.p50LatencyMs} ms` : '—'}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            p95: {metrics.p95LatencyMs != null ? `${metrics.p95LatencyMs} ms` : '—'} · Fallbacks: {metrics.fallbackEvents}
          </p>
        </div>
      </div>

      {/* Routing Tier Distribution + Provider Health */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Provider Health & Circuit Breakers</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Live runtime status derived from real probes and requests</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('providers')}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0"
            >
              Manage Providers
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Health</th>
                  <th className="px-4 py-2.5 font-medium">Circuit</th>
                  <th className="px-4 py-2.5 font-medium text-right">Priority</th>
                  <th className="px-5 py-2.5 font-medium text-right">Last Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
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
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : p.healthStatus === 'degraded'
                        ? 'text-amber-700 dark:text-amber-400'
                        : p.healthStatus === 'offline'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400';

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{p.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {p.isLocal ? 'Local engine' : 'Hosted API'} · {p.hasEnvKey ? 'Env key set' : p.hasStoredCredential ? 'Encrypted key stored' : p.requiresApiKey ? 'No key set' : 'No key required'}
                        </div>
                      </td>
                      <td className={`px-4 py-3 font-medium ${healthColor}`}>{healthLabel}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {cb?.state || 'CLOSED'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        P{p.priority}
                      </td>
                      <td className="px-5 py-3 text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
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
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Inference Tier Distribution</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {totalClassified > 0
                ? `${totalClassified} classified inference request${totalClassified === 1 ? '' : 's'} logged`
                : 'No live inference requests logged yet'}
            </p>
          </div>

          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
            {totalClassified > 0 ? (
              <>
                <div className="bg-teal-600 h-full transition-all" style={{ width: `${localPct}%` }} />
                <div className="bg-emerald-500 h-full transition-all" style={{ width: `${freePct}%` }} />
                <div className="bg-amber-500 h-full transition-all" style={{ width: `${paidPct}%` }} />
              </>
            ) : (
              <div className="w-full h-full bg-slate-200/70 dark:bg-slate-800" />
            )}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-600 dark:text-slate-300">Local Engine Requests</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{metrics.localRequests} ({localPct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-600 dark:text-slate-300">Free-Tier Hosted Requests</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{metrics.freeTierRequests} ({freePct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-600 dark:text-slate-300">Paid Hosted Requests</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{metrics.paidRequests} ({paidPct}%)</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-600 dark:text-slate-300">Active ALO API Keys</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{metrics.activeApiKeys}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-600 dark:text-slate-300">Estimated Recorded Cost</span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">${metrics.estimatedCostUsd.toFixed(4)}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('routing')}
              className="flex-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Decisions Router
            </button>
            <button
              type="button"
              onClick={() => onNavigate('keys')}
              className="flex-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Issue API Key
            </button>
          </div>
        </div>
      </div>

      {/* Release Gates Truth Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Release Gate Status</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Strict evidence tracking — blocked gates are never marked passed</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0"
          >
            View Documentation
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
              <tr>
                <th className="px-5 py-2.5 font-medium whitespace-nowrap">Gate</th>
                <th className="px-4 py-2.5 font-medium">Milestone</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Status</th>
                <th className="px-5 py-2.5 font-medium">Evidence & Current State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {releaseGates.map((g) => (
                <tr key={g.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="px-5 py-3 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {g.gate}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {g.title}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                      {gateIcon(g.status)}
                      {g.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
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
