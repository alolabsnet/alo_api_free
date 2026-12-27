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
      <div className="space-y-1 border-b border-line pb-5">
        <p className="text-xs font-medium text-muted ">
          /dashboard/ai · Restricted User View
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground ">
          ALO AI User Portal
        </h1>
        <p className="text-sm text-foreground ">
          Access approved models and routing aliases using your single ALO API key. Upstream provider credentials and admin routing controls remain hidden from ordinary users.
        </p>
      </div>

      {/* Routing Policy Read-Only Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 border border-line rounded-xl bg-surface divide-y md:divide-y-0 md:divide-x divide-line ">
        <div className="p-5">
          <p className="text-xs text-muted ">Default Routing Alias</p>
          <p className="mt-1.5 text-lg font-mono font-semibold text-brand ">
            {data.routingPolicy.defaultAlias}
          </p>
          <p className="mt-1 text-xs text-muted ">
            Automatic mode: {data.routingPolicy.mode}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-muted ">Paid Fallback Protection</p>
          <p className="mt-1.5 text-lg font-semibold text-foreground ">
            {data.routingPolicy.allowPaidFallback ? 'Allowed by Policy' : 'Blocked by Default'}
          </p>
          <p className="mt-1 text-xs text-muted ">
            Requests never silently switch to paid models
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-muted ">Approved Models</p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-foreground ">
            {approvedModels.length}
          </p>
          <p className="mt-1 text-xs text-muted ">
            Gateway URL: <span className="font-mono">{data.gatewayUrl.replace(/^https?:\/\//, '')}</span>
          </p>
        </div>
      </div>

      {/* Approved Models Table */}
      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-line ">
          <h2 className="text-sm font-semibold text-foreground ">Available Models & Classifications</h2>
          <p className="text-xs text-muted ">
            Use an alias like <span className="font-mono">alo-auto</span> or <span className="font-mono">alo-free</span> for automatic failover across eligible models.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-muted bg-surface-subtle/60 ">
              <tr>
                <th className="px-5 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 font-medium">Classification</th>
                <th className="px-4 py-2.5 font-medium text-right">Context</th>
                <th className="px-4 py-2.5 font-medium">Capabilities</th>
                <th className="px-5 py-2.5 font-medium">Availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line ">
              {approvedModels.map((m) => (
                <tr key={m.id}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-foreground ">{m.displayName}</div>
                    <div className="text-[11px] font-mono text-muted ">{m.providerModelId}</div>
                  </td>
                  <td className="px-4 py-3 text-foreground ">{formatClassification(m.classification)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground ">
                    {formatContextWindow(m.contextWindow)}
                  </td>
                  <td className="px-4 py-3 text-foreground ">
                    {[
                      m.capabilities.toolCalling ? 'Tools' : null,
                      m.capabilities.vision ? 'Vision' : null,
                      m.capabilities.streaming ? 'Stream' : null,
                      m.capabilities.reasoning ? 'Reasoning' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Text'}
                  </td>
                  <td className="px-5 py-3 capitalize text-foreground ">{m.availability}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Keys Summary (masked prefixes only) */}
      <div className="rounded-xl border border-line bg-surface p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground ">Active Key Quotas</h2>
        {data.apiKeys.length === 0 ? (
          <p className="text-xs text-muted ">
            No ALO AI Gateway keys have been issued to this workspace yet. Contact your ALO Labs administrator or issue one from the Admin Console.
          </p>
        ) : (
          <div className="divide-y divide-line text-xs">
            {data.apiKeys.map((k) => (
              <div key={k.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-foreground ">{k.name}</span>
                  <span className="text-muted mx-1.5">·</span>
                  <span className="font-mono text-foreground ">{k.prefix}</span>
                </div>
                <div className="font-mono tabular-nums text-foreground ">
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
