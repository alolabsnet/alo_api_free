import React, { useState } from 'react';
import { Save, Send, Lock } from 'lucide-react';
import type { RoutingPolicy, ModelItem, DecisionClassificationResult, RouteAlias } from '../types';
import { apiFetch } from '../api';

interface RoutingViewProps {
  policy: RoutingPolicy;
  models: ModelItem[];
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => Promise<void>;
}

export function RoutingView({
  policy,
  models,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: RoutingViewProps) {
  const [draft, setDraft] = useState<RoutingPolicy>(policy);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  // Live Gemini Decision 2 classifier state
  const [prompt, setPrompt] = useState(
    'Design a zero-downtime migration strategy from SQLite to PostgreSQL for our multi-tenant API gateway while preserving SHA-256 API key hashes and rate-limit windows.'
  );
  const [hasTools, setHasTools] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [decisionResult, setDecisionResult] = useState<DecisionClassificationResult | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  async function handleSavePolicy() {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    setSaving(true);
    setSaveMsg(null);
    try {
      await apiFetch('/admin/routing', {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify(draft),
      });
      setSaveMsg('Routing policy saved and applied to active gateway pipeline.');
      await onUpdated();
    } catch (err) {
      setSaveMsg((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleClassify(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setClassifying(true);
    setDecisionError(null);
    setDecisionResult(null);
    try {
      const res = await apiFetch<DecisionClassificationResult>('/api/decisions/classify', {
        method: 'POST',
        requireAdmin: true,
        timeoutMs: 120_000,
        body: JSON.stringify({
          prompt: prompt.trim(),
          hasTools,
          allowPaidFallback: draft.allowPaidFallback,
        }),
      });
      setDecisionResult(res);
      await onUpdated();
    } catch (err) {
      setDecisionError((err as Error).message);
    } finally {
      setClassifying(false);
    }
  }

  const aliases: RouteAlias[] = ['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-local', 'alo-fast', 'alo-reasoning'];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Routing & Policy Gate
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Free-first routing governance paired with calibrated yes/no, alias choice, and complexity rubric scoring via Gemini Decision 2.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSavePolicy}
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#101D50] dark:bg-[#3B82F6] rounded-lg hover:bg-[#17286A] dark:hover:bg-[#2563EB] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {isAdmin ? <Save className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {saving ? 'Saving...' : 'Save Policy'}
        </button>
      </div>

      {saveMsg && (
        <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-slate-100/80 dark:bg-[#111830] px-4 py-3 text-xs text-slate-800 dark:text-slate-200">
          {saveMsg}
        </div>
      )}

      {/* Live Gemini Decision 2 Intelligent Router & Rubric Scorer */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#23304F] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Decisions API Request Classifier & Policy Gate
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Model: <span className="font-mono">gemini-decision-2</span> · Zero generated output tokens · Calibrated noul / choice / score checks
            </p>
          </div>
        </div>

        <form onSubmit={handleClassify} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Incoming Request Prompt to Evaluate
            </label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Paste any user query or Claude Code task to score routing tier, tool necessity, reasoning depth, and policy risk..."
              className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2.5 text-sm text-[#101D50] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1454B8]/25 focus:border-[#1454B8]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={hasTools}
                onChange={(e) => setHasTools(e.target.checked)}
                className="rounded border-slate-300 dark:border-[#33446D] text-[#1454B8] focus:ring-[#1454B8]/30"
              />
              Caller supplied tool definitions
            </label>

            <button
              type="submit"
              disabled={classifying}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1454B8] hover:bg-[#0F459A] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              {classifying ? 'Scoring...' : 'Evaluate Routing Decision'}
            </button>
          </div>

          {decisionError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
              {decisionError}
            </div>
          )}

          {decisionResult && (
            <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#23304F] space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Recommended Route Alias</p>
                  <p className="text-xl font-semibold font-mono text-[#1454B8] dark:text-[#60A5FA]">
                    {decisionResult.recommendedAlias}
                  </p>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Confidence {(decisionResult.aliasConfidence * 100).toFixed(1)}% · {decisionResult.totalInputTokens} in / {decisionResult.totalOutputTokens} out tokens · {decisionResult.latencyMs} ms
                </p>
              </div>

              {/* Choice Probabilities */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2.5">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Alias Probabilities (choice)</p>
                  {Object.entries(decisionResult.aliasProbabilities)
                    .sort(([, a], [, b]) => b - a)
                    .map(([alias, prob]) => (
                      <div key={alias} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-mono text-slate-800 dark:text-slate-200">{alias}</span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {(prob * 100).toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#17213F] overflow-hidden">
                          <div
                            className="h-full bg-[#1454B8] rounded-full transition-all"
                            style={{ width: `${Math.max(1, prob * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                </div>

                {/* Calibrated Yes/No Policy Gates */}
                <div className="space-y-2.5">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Policy & Capability Gates (noul)</p>
                  <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845] text-xs">
                    {[
                      { label: 'Requires tool calling', data: decisionResult.needsTools },
                      { label: 'Warrants high reasoning', data: decisionResult.needsHighReasoning },
                      { label: 'Paid flagship tier justified', data: decisionResult.paidTierJustified },
                      { label: 'Quota-evasion / policy risk', data: decisionResult.isPolicyRisk, warn: true },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between py-2">
                        <span className="text-slate-700 dark:text-slate-300">{row.label}</span>
                        <span
                          className={`font-mono tabular-nums font-medium ${
                            row.warn && row.data.decision
                              ? 'text-red-600 dark:text-red-400'
                              : row.data.decision
                                ? 'text-[#1454B8] dark:text-[#60A5FA]'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {row.data.decision ? 'YES' : 'NO'} · P={(row.data.probability * 100).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Complexity Rubric Score */}
              <div className="pt-3 border-t border-slate-100 dark:border-[#1D2845] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Complexity Rubric (score): </span>
                  <span className="font-mono font-semibold text-[#101D50] dark:text-slate-100 tabular-nums">
                    {decisionResult.complexity.score.toFixed(2)} / {decisionResult.complexity.maxLevel}
                  </span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-700 dark:text-slate-300">{decisionResult.complexity.topLabel}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Cluster confidence: {(decisionResult.complexity.confidence * 100).toFixed(1)}%
                </span>
              </div>
            </div>
          )}
        </form>
      </div>

      {/* Policy Settings Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Core Routing Policy</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Mode</label>
              <select
                value={draft.mode}
                onChange={(e) => setDraft({ ...draft, mode: e.target.value as RoutingPolicy['mode'] })}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs text-[#101D50] dark:text-slate-100"
              >
                <option value="free_first">Free-first (default)</option>
                <option value="local_first">Local-first</option>
                <option value="lowest_latency">Lowest latency</option>
                <option value="manual">Manual bindings</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Default Alias</label>
              <select
                value={draft.defaultAlias}
                onChange={(e) => setDraft({ ...draft, defaultAlias: e.target.value as RouteAlias })}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono text-[#101D50] dark:text-slate-100"
              >
                {aliases.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Max Retries</label>
              <input
                type="number"
                min={0}
                max={5}
                value={draft.maxRetries}
                onChange={(e) => setDraft({ ...draft, maxRetries: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono tabular-nums text-[#101D50] dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Timeout (ms)</label>
              <input
                type="number"
                min={5000}
                max={300000}
                step={1000}
                value={draft.requestTimeoutMs}
                onChange={(e) => setDraft({ ...draft, requestTimeoutMs: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono tabular-nums text-[#101D50] dark:text-slate-100"
              />
            </div>
          </div>

          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845] pt-2">
            {[
              { key: 'enableLocalModels' as const, label: 'Enable Local Engines (Ollama / vLLM)' },
              { key: 'enableFreeModels' as const, label: 'Enable Free-Tier Hosted Models' },
              { key: 'enablePaidModels' as const, label: 'Allow Explicit Paid Model Selection' },
              { key: 'allowPaidFallback' as const, label: 'Allow Silent Fallback to Paid Models' },
            ].map((item) => (
              <label key={item.key} className="flex items-center justify-between py-2.5 text-xs cursor-pointer">
                <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                <input
                  type="checkbox"
                  checked={draft[item.key]}
                  onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 dark:border-[#33446D] text-[#1454B8] focus:ring-[#1454B8]/30"
                />
              </label>
            ))}
          </div>
        </div>

        {/* Alias Target Chains */}
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Alias Fallback Chains</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Clients request an alias; the router filters by capability, circuit health, and paid-fallback locks.
            </p>
          </div>
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845] text-xs">
            {aliases.map((alias) => {
              const targetIds = draft.aliasBindings[alias] || [];
              const labels = targetIds.map(
                (id) => models.find((m) => m.id === id)?.providerModelId || id
              );
              return (
                <div key={alias} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <span className="font-mono font-semibold text-[#101D50] dark:text-slate-100">{alias}</span>
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {labels.length > 0 ? labels.join(' → ') : 'No local targets discovered'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
