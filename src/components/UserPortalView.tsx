import React from 'react';
import type { GatewayOverviewPayload } from '../types';
import { formatClassification, formatContextWindow } from '../api';

interface UserPortalViewProps {
  data: GatewayOverviewPayload;
}

export function UserPortalView({ data }: UserPortalViewProps) {
  const approvedModels = data.models.filter(
    (m) => m.enabled && m.classification !== 'disabled' && m.providerModelId !== 'gemini-decision-2'
  );

  return (
    <div className="space-y-8">
      <div className="space-y-1 border-b border-slate-200 dark:border-slate-800 pb-5">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
          /dashboard/ai · Restricted User View
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          ALO AI User Portal
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Access approved models and routing aliases using your single ALO API key. Upstream provider credentials and admin routing controls remain hidden from ordinary users.
        </p>
      </div>

      {/* Routing Policy Read-Only Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Default Routing Alias</p>
          <p className="mt-1.5 text-lg font-mono font-semibold text-teal-700 dark:text-teal-400">
            {data.routingPolicy.defaultAlias}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Automatic mode: {data.routingPolicy.mode}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Paid Fallback Protection</p>
          <p className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-slate-100">
            {data.routingPolicy.allowPaidFallback ? 'Allowed by Policy' : 'Blocked by Default'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Requests never silently switch to paid models
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Approved Models</p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {approvedModels.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Gateway URL: <span className="font-mono">{data.gatewayUrl.replace(/^https?:\/\//, '')}</span>
          </p>
        </div>
      </div>

      {/* Approved Models Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Available Models & Classifications</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Use an alias like <span className="font-mono">alo-auto</span> or <span className="font-mono">alo-free</span> for automatic failover across eligible models.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
              <tr>
                <th className="px-5 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 font-medium">Classification</th>
                <th className="px-4 py-2.5 font-medium text-right">Context</th>
                <th className="px-4 py-2.5 font-medium">Capabilities</th>
                <th className="px-5 py-2.5 font-medium">Availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {approvedModels.map((m) => (
                <tr key={m.id}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{m.providerModelId}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{formatClassification(m.classification)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatContextWindow(m.contextWindow)}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                    {[
                      m.capabilities.toolCalling ? 'Tools' : null,
                      m.capabilities.vision ? 'Vision' : null,
                      m.capabilities.streaming ? 'Stream' : null,
                      m.capabilities.reasoning ? 'Reasoning' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Text'}
                  </td>
                  <td className="px-5 py-3 capitalize text-slate-700 dark:text-slate-300">{m.availability}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Keys Summary (masked prefixes only) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Active Key Quotas</h2>
        {data.apiKeys.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No ALO AI Gateway keys have been issued to this workspace yet. Contact your ALO Labs administrator or issue one from the Admin Console.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            {data.apiKeys.map((k) => (
              <div key={k.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{k.name}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="font-mono text-slate-600 dark:text-slate-400">{k.prefix}</span>
                </div>
                <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {k.status} · {k.totalRequests} req · {k.totalTokens.toLocaleString()} / {k.dailyTokenLimit.toLocaleString()} daily tok
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
