import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  RefreshCw,
  Terminal,
  Cpu,
  Globe,
  Mic,
  Film,
  ShieldCheck,
  Bot,
  ChevronRight,
} from 'lucide-react';
import type {
  EcosystemCategory,
  GatewayOverviewPayload,
  NavSection,
  RouteAlias,
} from '../types';

interface LiveGatewayHeroProps {
  data: GatewayOverviewPayload;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

type ClientTabId = 'claude_code' | 'codex_cli' | 'cursor_cline' | 'openai_sdk' | 'curl';

const HERO_ALIASES: { id: RouteAlias; label: string; desc: string }[] = [
  { id: 'alo-auto', label: 'alo-auto', desc: 'Balanced free-first auto routing' },
  { id: 'alo-free', label: 'alo-free', desc: 'Free-tier hosted endpoints only' },
  { id: 'alo-free-coding', label: 'alo-free-coding', desc: 'Free code & tool-calling pool' },
  { id: 'alo-coding', label: 'alo-coding', desc: 'Best coding models with fallback' },
  { id: 'alo-fast', label: 'alo-fast', desc: 'Low-latency interactive replies' },
  { id: 'alo-reasoning', label: 'alo-reasoning', desc: 'Deep multi-step reasoning pool' },
  { id: 'alo-local', label: 'alo-local', desc: 'Local Ollama / vLLM / LM Studio' },
];

const CLIENT_TABS: { id: ClientTabId; label: string }[] = [
  { id: 'claude_code', label: 'Claude Code' },
  { id: 'codex_cli', label: 'Codex CLI' },
  { id: 'cursor_cline', label: 'Cursor / Cline' },
  { id: 'openai_sdk', label: 'OpenAI SDK' },
  { id: 'curl', label: 'cURL' },
];

function normalizeEndpoints(rawUrl: string): { rootBase: string; v1Base: string } {
  const cleaned = (rawUrl || 'https://api.alolabs.net/v1').trim().replace(/\/+$/, '');
  if (/\/v1$/i.test(cleaned)) {
    return { rootBase: cleaned.slice(0, -3), v1Base: cleaned };
  }
  return { rootBase: cleaned, v1Base: `${cleaned}/v1` };
}

function buildSnippet(
  tab: ClientTabId,
  rootBase: string,
  v1Base: string,
  alias: RouteAlias,
): { hint: string; code: string } {
  switch (tab) {
    case 'claude_code':
      return {
        hint: 'Routes Anthropic-compatible Claude Code traffic through your ALO gateway key.',
        code: `export ANTHROPIC_BASE_URL="${rootBase}"
export ANTHROPIC_AUTH_TOKEN="$ALO_API_KEY"
export ANTHROPIC_MODEL="${alias}"
claude`,
      };
    case 'codex_cli':
      return {
        hint: 'Points Codex CLI at the OpenAI-compatible ALO gateway endpoint.',
        code: `export OPENAI_BASE_URL="${v1Base}"
export OPENAI_API_KEY="$ALO_API_KEY"
codex --model "${alias}"`,
      };
    case 'cursor_cline':
      return {
        hint: 'Paste into Cursor (OpenAI API override) or Cline (OpenAI Compatible provider).',
        code: `Base URL: ${v1Base}
API Key:  $ALO_API_KEY
Model:    ${alias}`,
      };
    case 'openai_sdk':
      return {
        hint: 'Drop-in replacement for the official TypeScript / JavaScript OpenAI client.',
        code: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${v1Base}",
  apiKey: process.env.ALO_API_KEY,
});

const res = await client.chat.completions.create({
  model: "${alias}",
  messages: [{ role: "user", content: "Summarize this repository." }],
});`,
      };
    case 'curl':
      return {
        hint: 'Direct verification call against /v1/chat/completions with your ALO key.',
        code: `curl -sS "${v1Base}/chat/completions" \\
  -H "Authorization: Bearer $ALO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${alias}",
    "messages": [{"role": "user", "content": "Hello from ALO AI Gateway"}]
  }'`,
      };
  }
}

interface PathItem {
  id: string;
  label: string;
  description: string;
  count: number;
  icon: React.ComponentType<{ className?: string }>;
}

export function LiveGatewayHero({
  data,
  onNavigate,
  onRefresh,
  refreshing,
}: LiveGatewayHeroProps) {
  const { metrics, providers, models, routingPolicy, ecosystemResources = [] } = data;
  const { rootBase, v1Base } = useMemo(
    () => normalizeEndpoints(data.gatewayUrl),
    [data.gatewayUrl],
  );

  const [selectedAlias, setSelectedAlias] = useState<RouteAlias>(
    HERO_ALIASES.some((a) => a.id === routingPolicy.defaultAlias)
      ? routingPolicy.defaultAlias
      : 'alo-auto',
  );
  const [activeClient, setActiveClient] = useState<ClientTabId>('claude_code');
  const [copiedKey, setCopiedKey] = useState<'endpoint' | 'snippet' | null>(null);
  const [logoError, setLogoError] = useState(false);

  const copyText = (text: string, target: 'endpoint' | 'snippet') => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(target);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === target ? null : prev));
    }, 1800);
  };

  const healthyProviders = useMemo(
    () => providers.filter((p) => p.healthStatus === 'healthy').length,
    [providers],
  );

  const freeAndLocalModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.enabled &&
          (m.classification === 'free_hosted' ||
            m.classification === 'free_restricted' ||
            m.classification === 'local'),
      ).length,
    [models],
  );

  const aliasModelCounts = useMemo(() => {
    const counts = {} as Record<RouteAlias, number>;
    for (const alias of HERO_ALIASES) {
      const bound = routingPolicy.aliasBindings?.[alias.id] ?? [];
      const boundSet = new Set(bound);
      const liveMatches = models.filter(
        (m) => m.enabled && (boundSet.has(m.id) || m.aliases.includes(alias.id)),
      ).length;
      counts[alias.id] = liveMatches > 0 ? liveMatches : bound.length;
    }
    return counts;
  }, [models, routingPolicy.aliasBindings]);

  const activeAliasMeta =
    HERO_ALIASES.find((a) => a.id === selectedAlias) ?? HERO_ALIASES[0];
  const snippet = useMemo(
    () => buildSnippet(activeClient, rootBase, v1Base, selectedAlias),
    [activeClient, rootBase, v1Base, selectedAlias],
  );

  const pathCards: PathItem[] = useMemo(() => {
    const countByCategory = (cats: EcosystemCategory[]) =>
      ecosystemResources.filter((r) => cats.includes(r.category)).length;
    const localSelfHostCount = ecosystemResources.filter(
      (r) =>
        r.category === 'dev_infra' ||
        r.tags?.includes('local-llm') ||
        r.tags?.includes('self-hosting'),
    ).length;

    return [
      {
        id: 'free_apis',
        label: 'Free APIs & Models',
        description: 'Open endpoints, router references & free tiers',
        count: countByCategory(['free_apis']),
        icon: Globe,
      },
      {
        id: 'ai_agents',
        label: 'AI Agents & Coding',
        description: 'Agent runtimes, MCP tools & coding workflows',
        count: countByCategory(['ai_agents']),
        icon: Bot,
      },
      {
        id: 'local_host',
        label: 'Local & Self-Hosting',
        description: 'Ollama, vLLM, Docker & deployment stacks',
        count: localSelfHostCount,
        icon: Cpu,
      },
      {
        id: 'voice_audio',
        label: 'Voice & Audio',
        description: 'Open TTS, STT & real-time speech engines',
        count: countByCategory(['voice_audio']),
        icon: Mic,
      },
      {
        id: 'video_music',
        label: 'Video & Music',
        description: 'Media synthesis, editing & generation tools',
        count: countByCategory(['video_music']),
        icon: Film,
      },
      {
        id: 'security_oss',
        label: 'Auth, TLS & Security',
        description: 'OAuth, key hygiene & audit tooling',
        count: countByCategory(['security_oss']),
        icon: ShieldCheck,
      },
    ];
  }, [ecosystemResources]);

  const routingModeLabel =
    routingPolicy.mode === 'free_first'
      ? 'Free-first routing'
      : routingPolicy.mode === 'local_first'
        ? 'Local-first routing'
        : routingPolicy.mode === 'lowest_latency'
          ? 'Lowest-latency routing'
          : 'Manual routing';

  return (
    <section
      aria-label="ALO AI Gateway Live Launcher"
      className="space-y-6"
    >
      {/* Primary Branded Hero Split — Single-Elevation Surface */}
      <div className="rounded-xl border border-[#1E3168] bg-gradient-to-br from-[#101D50] via-[#102664] to-[#1454B8] text-white overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Left: Brand Identity, Endpoint & Live Counts */}
          <div className="lg:col-span-6 p-6 lg:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3.5">
                {!logoError ? (
                  <img
                    src="/assets/aistudio/ChatGPT_Image_Jun_25__2026__11_52_31_AM_5314eee7.png"
                    alt="ALO Labs AgentOS Emblem"
                    referrerPolicy="no-referrer"
                    onError={() => setLogoError(true)}
                    className="h-12 w-12 rounded-full bg-white object-cover ring-2 ring-white/25 shrink-0"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-full bg-white/15 ring-2 ring-white/25 flex items-center justify-center font-bold text-sm tracking-tight shrink-0">
                    ALO
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs text-slate-200 tracking-wide">
                    ALO Labs · {routingModeLabel} · Paid fallback{' '}
                    {routingPolicy.allowPaidFallback ? 'enabled' : 'locked off'}
                  </div>
                  <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                    One Unified AI Gateway
                  </h1>
                </div>
              </div>

              <p className="text-sm text-slate-200 leading-relaxed max-w-xl">
                Connect Claude Code, Codex CLI, Cursor, Cline, or any OpenAI and Anthropic SDK
                to one governed endpoint. Automatic failover routes across your healthy local
                engines and free-tier providers with zero client rewrites.
              </p>

              {/* Copyable Live Endpoint Row */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 max-w-xl pt-1">
                <div className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-[#0B1020]/55 border border-white/15">
                  <span className="font-mono text-xs sm:text-sm text-white truncate">
                    {v1Base}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(v1Base, 'endpoint')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-white bg-white/10 hover:bg-white/20 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    {copiedKey === 'endpoint' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Primary CTA + Secondary Actions */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('playground')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#F4510B] hover:bg-[#D94507] text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Open Playground
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('keys')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Issue API Key
                </button>
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-slate-100 hover:bg-white/10 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {/* Real Live Gateway Summary Strip (Hairline Divider, Zero Nested Boxes) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-white/15">
              <div>
                <div className="text-lg font-bold font-mono tabular-nums text-white">
                  {healthyProviders} / {metrics.totalProviders}
                </div>
                <div className="text-[11px] text-slate-200">Healthy Providers</div>
              </div>
              <div>
                <div className="text-lg font-bold font-mono tabular-nums text-white">
                  {freeAndLocalModels}
                </div>
                <div className="text-[11px] text-slate-200">Free & Local Models</div>
              </div>
              <div>
                <div className="text-lg font-bold font-mono tabular-nums text-white">
                  {ecosystemResources.length.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-200">Catalog Resources</div>
              </div>
              <div>
                <div className="text-lg font-bold font-mono tabular-nums text-white">
                  {routingPolicy.allowPaidFallback ? 'Unlocked' : 'Locked Off'}
                </div>
                <div className="text-[11px] text-slate-200">Paid Fallback</div>
              </div>
            </div>
          </div>

          {/* Right: Interactive Alias Selector + Plug-and-Play Client Quick-Connect */}
          <div className="lg:col-span-6 bg-[#0B1020]/55 border-t lg:border-t-0 lg:border-l border-white/15 p-6 lg:p-8 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Terminal className="h-4 w-4 text-[#F4510B] shrink-0" />
                  <span>Quick-Connect Coding Agents & SDKs</span>
                </div>
                <span className="text-[11px] text-slate-300 font-mono tabular-nums whitespace-nowrap shrink-0">
                  {aliasModelCounts[selectedAlias]} model{aliasModelCounts[selectedAlias] === 1 ? '' : 's'} mapped
                </span>
              </div>

              {/* Client Tabs (Interactive Segmented Buttons) */}
              <div
                className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B1020]/70"
                role="tablist"
                aria-label="Client quick-connect format"
              >
                {CLIENT_TABS.map((tab) => {
                  const active = activeClient === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveClient(tab.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white ${
                        active
                          ? 'bg-[#1454B8] text-white'
                          : 'text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Routing Alias Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>Routing alias</span>
                  <span className="truncate ml-3">{activeAliasMeta.desc}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HERO_ALIASES.map((alias) => {
                    const active = selectedAlias === alias.id;
                    return (
                      <button
                        key={alias.id}
                        type="button"
                        onClick={() => setSelectedAlias(alias.id)}
                        className={`px-2.5 py-1 rounded-md font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white ${
                          active
                            ? 'bg-[#F4510B] text-white font-semibold'
                            : 'bg-white/10 text-slate-200 hover:bg-white/20'
                        }`}
                      >
                        {alias.label}
                        <span className={`ml-1.5 tabular-nums ${active ? 'text-white/90' : 'text-slate-400'}`}>
                          {aliasModelCounts[alias.id]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Code Snippet Output */}
              <div className="rounded-lg bg-[#070B16] border border-white/10 overflow-hidden">
                <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/10">
                  <span className="text-[11px] text-slate-300 truncate">
                    {snippet.hint}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(snippet.code, 'snippet')}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium text-slate-100 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 ml-2"
                  >
                    {copiedKey === 'snippet' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-300" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy Snippet
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
                  <code>{snippet.code}</code>
                </pre>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-300 pt-1">
              <span>Placeholder key only — replace $ALO_API_KEY with an issued key.</span>
              <button
                type="button"
                onClick={() => onNavigate('docs')}
                className="text-white font-medium hover:underline whitespace-nowrap shrink-0 ml-3"
              >
                Full Integration Docs
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Free Alternatives by Path — Inspired by open-fable-alternatives */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Free Alternatives by Path
            </h2>
            <p className="text-xs text-[#526074] dark:text-slate-400">
              Live counts from your curated ALO ecosystem catalog — pick a stack to explore verified tools and guides
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('ecosystem')}
            className="text-xs font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
          >
            Browse Full Catalog ({ecosystemResources.length.toLocaleString()})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[#E2E8F0] dark:bg-[#23304F] border border-[#E2E8F0] dark:border-[#23304F] rounded-xl overflow-hidden">
          {pathCards.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate('ecosystem')}
                className="group flex items-start justify-between gap-3 p-4 text-left bg-white dark:bg-[#111830] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1454B8]"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-lg bg-[#EDF2FB] dark:bg-[#19284C] text-[#1454B8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#101D50] dark:text-slate-100 truncate">
                      {item.label}
                    </div>
                    <div className="text-xs text-[#526074] dark:text-slate-400 mt-0.5 leading-snug">
                      {item.description}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#526074] dark:text-slate-400 mt-1.5">
                      {item.count.toLocaleString()} entries · Ecosystem Catalog
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[#94A3B8] group-hover:text-[#F4510B] group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
