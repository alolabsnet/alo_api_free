import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  Code2,
  ExternalLink,
  Globe2,
  KeyRound,
  Laptop,
  Menu,
  Moon,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { AloLogoLockup } from '@alolabs/design-system';
import { apiFetch, formatClassification, formatContextWindow } from '../api';
import type {
  GatewayOverviewPayload,
  NavSection,
  ProviderCatalogItem,
  ProviderPresetItem,
} from '../types';

interface PublicCatalogProps {
  data: GatewayOverviewPayload | null;
  loading: boolean;
  error: string | null;
  dark: boolean;
  onToggleDark: () => void;
  onNavigate: (section: NavSection) => void;
  onRetry: () => void;
}

type AccessFilter = 'all' | 'free' | 'local';
type CatalogTab = 'providers' | 'models';

interface DirectoryEntry {
  id: string;
  name: string;
  category: string;
  summary: string;
  tier: ProviderPresetItem['tier'] | 'other';
  requiresApiKey: boolean;
  isLocal: boolean;
  connected: boolean;
  configured: boolean;
  docsUrl: string;
  keysUrl: string;
}

function safeHref(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function presetToEntry(preset: ProviderPresetItem): DirectoryEntry {
  return {
    id: preset.presetId,
    name: preset.name,
    category: preset.category,
    summary: preset.freeTierSummary,
    tier: preset.tier,
    requiresApiKey: preset.requiresApiKey,
    isLocal: preset.isLocal,
    connected: preset.alreadyAdded || preset.configured,
    configured: preset.configured,
    docsUrl: preset.docsUrl,
    keysUrl: preset.keysUrl,
  };
}

function catalogToEntry(item: ProviderCatalogItem): DirectoryEntry {
  const isLocal = item.providerType === 'ollama' || item.providerType === 'vllm';
  const isPaid = item.category.toLowerCase().includes('paid') || item.category.toLowerCase().includes('frontier');
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    summary: item.freeTierSummary,
    tier: isLocal ? 'local' : isPaid ? 'paid' : 'free_and_paid',
    requiresApiKey: item.authMethods.includes('api_key') || item.authMethods.includes('oauth'),
    isLocal,
    connected: false,
    configured: false,
    docsUrl: item.officialDocsUrl,
    keysUrl: item.registrationUrl,
  };
}

function tierLabel(tier: DirectoryEntry['tier']): string {
  if (tier === 'free_tier') return 'Free tier';
  if (tier === 'free_and_paid') return 'Free + paid';
  if (tier === 'local') return 'Local / no key';
  if (tier === 'paid') return 'Paid API';
  return 'Provider access';
}

function healthLabel(status: string): string {
  if (status === 'healthy') return 'Healthy';
  if (status === 'degraded') return 'Degraded';
  if (status === 'offline') return 'Offline';
  if (status === 'unconfigured') return 'Key needed';
  return 'Not probed';
}

function CatalogSkeleton() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-16 sm:px-8" role="status" aria-live="polite">
      <span className="sr-only">Loading the ALO provider catalog</span>
      <div className="h-4 w-40 animate-pulse rounded bg-[#EDF1F8] dark:bg-[#17213F]" />
      <div className="mt-5 h-14 w-full max-w-2xl animate-pulse rounded-lg bg-[#EDF1F8] dark:bg-[#17213F]" />
      <div className="mt-4 h-5 w-full max-w-xl animate-pulse rounded bg-[#EDF1F8] dark:bg-[#17213F]" />
      <div className="mt-12 grid gap-5 md:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((item) => (
          <div key={item} className="h-52 animate-pulse rounded-xl border border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#111830]" />
        ))}
      </div>
    </div>
  );
}

export function PublicCatalog({
  data,
  loading,
  error,
  dark,
  onToggleDark,
  onNavigate,
  onRetry,
}: PublicCatalogProps) {
  const [presets, setPresets] = useState<ProviderPresetItem[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(true);
  const [presetsError, setPresetsError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [access, setAccess] = useState<AccessFilter>('all');
  const [tab, setTab] = useState<CatalogTab>('providers');
  const [showAll, setShowAll] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ presets: ProviderPresetItem[] }>('/api/providers/presets')
      .then((response) => {
        if (!cancelled) setPresets(response.presets || []);
      })
      .catch((err) => {
        if (!cancelled) setPresetsError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setPresetsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const directory = useMemo<DirectoryEntry[]>(() => {
    if (presets.length > 0) return presets.map(presetToEntry);
    return (data?.providerCatalog || []).map(catalogToEntry);
  }, [data?.providerCatalog, presets]);

  const categories = useMemo(() => {
    const values = Array.from(new Set(directory.map((entry) => entry.category)));
    return ['All', ...values.sort()];
  }, [directory]);

  const filteredProviders = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return directory.filter((entry) => {
      if (category !== 'All' && entry.category !== category) return false;
      if (access === 'free' && entry.tier !== 'free_tier' && entry.tier !== 'free_and_paid') return false;
      if (access === 'local' && !entry.isLocal) return false;
      if (!needle) return true;
      return [entry.name, entry.category, entry.summary, entry.tier].some((value) =>
        value.toLowerCase().includes(needle)
      );
    });
  }, [access, category, directory, query]);

  const models = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (data?.models || []).filter((model) => {
      if (access === 'free' && model.classification !== 'free_hosted' && model.classification !== 'free_restricted') {
        return false;
      }
      if (access === 'local' && model.classification !== 'local') return false;
      if (!needle) return true;
      return [model.displayName, model.providerModelId, model.id, model.notes].some((value) =>
        value.toLowerCase().includes(needle)
      );
    });
  }, [access, data?.models, query]);

  const visibleProviders = showAll ? filteredProviders : filteredProviders.slice(0, 12);
  const providerCount = presets.length || data?.providerCatalog.length || 0;
  const freeModelCount = (data?.models || []).filter(
    (model) => model.classification === 'free_hosted' || model.classification === 'free_restricted'
  ).length;
  const aliasCount = Object.keys(data?.routingPolicy.aliasBindings || {}).length;
  const gatewayOrigin = typeof window === 'undefined' ? '' : window.location.origin;
  const endpoint = `${gatewayOrigin}/v1`;

  function scrollToCatalog() {
    document.getElementById('provider-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setMobileMenuOpen(false);
  }

  function changeTab(next: CatalogTab) {
    setTab(next);
    setCategory('All');
    setShowAll(false);
  }

  return (
    <div className="min-h-screen bg-[#F6F8FC] text-[#101D50] dark:bg-[#0B1020] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur dark:border-[#23304F] dark:bg-[#111830]/95">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-4 px-5 sm:px-8">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="rounded-md focus-visible:outline-2 focus-visible:outline-[#1454B8]"
            aria-label="ALO AI home"
          >
            <AloLogoLockup variant="product" productName="AI" size="md" showTagline />
          </button>

          <nav aria-label="Public navigation" className="hidden items-center gap-7 md:flex">
            <button type="button" onClick={scrollToCatalog} className="text-xs font-medium text-[#526074] transition-colors hover:text-[#1454B8] dark:text-slate-400 dark:hover:text-slate-100">
              Explore
            </button>
            <button type="button" onClick={() => onNavigate('gateway')} className="text-xs font-medium text-[#526074] transition-colors hover:text-[#1454B8] dark:text-slate-400 dark:hover:text-slate-100">
              Dashboard
            </button>
            <button type="button" onClick={() => onNavigate('docs')} className="text-xs font-medium text-[#526074] transition-colors hover:text-[#1454B8] dark:text-slate-400 dark:hover:text-slate-100">
              Docs
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleDark}
              className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#526074] transition-colors hover:bg-[#EDF1F8] sm:flex dark:text-slate-400 dark:hover:bg-[#17213F]"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('overview')}
              className="hidden text-xs font-medium text-[#526074] hover:text-[#1454B8] sm:block dark:text-slate-400 dark:hover:text-slate-100"
            >
              Admin
            </button>
            <button
              type="button"
              onClick={() => onNavigate('gateway')}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-[#101D50] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1454B8] dark:bg-[#1454B8] dark:hover:bg-[#3B82F6]"
            >
              Open gateway
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#526074] hover:bg-[#EDF1F8] md:hidden dark:text-slate-400 dark:hover:bg-[#17213F]"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-label="Toggle public navigation"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav aria-label="Mobile public navigation" className="border-t border-[#E2E8F0] px-5 py-3 md:hidden dark:border-[#23304F]">
            <div className="flex flex-col gap-1">
              <button type="button" onClick={scrollToCatalog} className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]">Explore catalog</button>
              <button type="button" onClick={() => { onNavigate('gateway'); setMobileMenuOpen(false); }} className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]">Gateway dashboard</button>
              <button type="button" onClick={() => { onNavigate('docs'); setMobileMenuOpen(false); }} className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]">Documentation</button>
              <button type="button" onClick={() => { onNavigate('overview'); setMobileMenuOpen(false); }} className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]">Admin console</button>
            </div>
          </nav>
        )}
      </header>

      {(loading || !data) && !error ? (
        <CatalogSkeleton />
      ) : error && !data ? (
        <div className="mx-auto max-w-[1240px] px-5 py-20 sm:px-8" role="alert">
          <div className="max-w-xl rounded-xl border border-[#E2E8F0] bg-white p-8 dark:border-[#23304F] dark:bg-[#111830]">
            <h1 className="text-2xl font-semibold">ALO is taking a moment</h1>
            <p className="mt-3 text-sm leading-relaxed text-[#526074] dark:text-slate-400">
              The gateway could not be reached. {error}
            </p>
            <button type="button" onClick={onRetry} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#1454B8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F459A]">
              Try again <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : data ? (
        <main>
          <section className="relative overflow-hidden border-b border-[#E2E8F0] dark:border-[#23304F]">
            <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-[#EEF4FD] dark:bg-[#17213F]/50" />
            <div aria-hidden="true" className="pointer-events-none absolute -left-24 bottom-0 h-64 w-64 rounded-full bg-[#FFF3ED] dark:bg-[#F4510B]/10" />
            <div className="relative mx-auto grid max-w-[1240px] items-center gap-12 px-5 py-14 sm:px-8 lg:grid-cols-[1.08fr_.92fr] lg:py-20">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-[#C6DAF7] bg-[#EEF4FD] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#1454B8] dark:border-[#33446D] dark:bg-[#1454B8]/20 dark:text-[#60A5FA]">
                  <Sparkles className="h-3.5 w-3.5" />
                  ALO Labs · Free-first intelligence
                </div>
                <h1 className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.08] tracking-[-0.04em] sm:text-5xl lg:text-6xl">
                  Every model.<br />
                  <span className="text-[#1454B8] dark:text-[#60A5FA]">One gateway.</span>
                </h1>
                <p className="mt-6 max-w-xl text-base leading-7 text-[#526074] sm:text-lg dark:text-slate-400">
                  Discover free and local AI providers, compare real model capabilities, and route your next request through one ALO endpoint.
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={scrollToCatalog} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#1454B8] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0F459A] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB]">
                    Explore the catalog <ArrowRight className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => onNavigate('gateway')} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-5 py-3 text-sm font-semibold text-[#101D50] transition-colors hover:bg-[#EDF1F8] dark:border-[#33446D] dark:bg-[#111830] dark:text-slate-100 dark:hover:bg-[#17213F]">
                    View live dashboard <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#526074] dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#15803D] dark:text-[#4ADE80]" /> OpenAI compatible</span>
                  <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#15803D] dark:text-[#4ADE80]" /> Anthropic compatible</span>
                  <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#15803D] dark:text-[#4ADE80]" /> No paid fallback by default</span>
                </div>
              </div>

              <div className="relative">
                <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_18px_50px_-24px_rgba(16,29,80,0.25)] sm:p-6 dark:border-[#33446D] dark:bg-[#111830]">
                  <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#23304F]">
                    <div className="flex items-center gap-2">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#15803D] opacity-40 dark:bg-[#4ADE80]" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#15803D] dark:bg-[#4ADE80]" />
                      </span>
                      <span className="text-xs font-semibold">ALO gateway registry</span>
                    </div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#526074] dark:text-slate-500">Live data</span>
                  </div>
                  <div className="mt-5 rounded-lg bg-[#F6F8FC] p-4 dark:bg-[#0B1020]">
                    <div className="flex items-center gap-2 text-[11px] font-medium text-[#526074] dark:text-slate-400">
                      <Code2 className="h-3.5 w-3.5" /> One endpoint. Two protocols.
                    </div>
                    <code className="mt-2 block break-all font-mono text-xs text-[#101D50] dark:text-slate-200">POST {endpoint}/chat/completions</code>
                  </div>
                  <div className="mt-5 flex items-center justify-between gap-2 text-[11px] font-medium">
                    <span className="rounded-md border border-[#E2E8F0] px-2.5 py-2 text-[#526074] dark:border-[#33446D] dark:text-slate-300">Your app</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-[#1454B8] dark:text-[#60A5FA]" />
                    <span className="rounded-md bg-[#101D50] px-2.5 py-2 text-white dark:bg-[#1454B8]">ALO router</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-[#1454B8] dark:text-[#60A5FA]" />
                    <span className="rounded-md border border-[#E2E8F0] px-2.5 py-2 text-[#526074] dark:border-[#33446D] dark:text-slate-300">Provider</span>
                  </div>
                  <div className="mt-6 grid grid-cols-3 divide-x divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] py-4 dark:divide-[#23304F] dark:border-[#23304F]">
                    <div className="px-3 text-center">
                      <p className="font-mono text-xl font-semibold">{data.providers.length}</p>
                      <p className="mt-1 text-[10px] uppercase tracking-wide text-[#526074] dark:text-slate-500">Providers</p>
                    </div>
                    <div className="px-3 text-center">
                      <p className="font-mono text-xl font-semibold">{data.models.length}</p>
                      <p className="mt-1 text-[10px] uppercase tracking-wide text-[#526074] dark:text-slate-500">Models</p>
                    </div>
                    <div className="px-3 text-center">
                      <p className="font-mono text-xl font-semibold">{aliasCount}</p>
                      <p className="mt-1 text-[10px] uppercase tracking-wide text-[#526074] dark:text-slate-500">Aliases</p>
                    </div>
                  </div>
                  <div className="mt-5 flex items-start gap-2 text-[11px] leading-5 text-[#526074] dark:text-slate-400">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1454B8] dark:text-[#60A5FA]" />
                    <span>Routing policy: {data.routingPolicy.mode.replaceAll('_', ' ')}. Paid fallback is {data.routingPolicy.allowPaidFallback ? 'allowed' : 'locked off'}.</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="border-b border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#111830]">
            <div className="mx-auto grid max-w-[1240px] grid-cols-2 gap-6 px-5 py-6 sm:px-8 lg:grid-cols-4">
              <div><p className="font-mono text-2xl font-semibold">{freeModelCount}</p><p className="mt-1 text-xs text-[#526074] dark:text-slate-400">Free / quota models in ALO</p></div>
              <div><p className="font-mono text-2xl font-semibold">{providerCount || '—'}</p><p className="mt-1 text-xs text-[#526074] dark:text-slate-400">Provider options to explore</p></div>
              <div><p className="font-mono text-2xl font-semibold">{data.metrics.totalRequests.toLocaleString()}</p><p className="mt-1 text-xs text-[#526074] dark:text-slate-400">Requests recorded</p></div>
              <div><p className="font-mono text-2xl font-semibold">2</p><p className="mt-1 text-xs text-[#526074] dark:text-slate-400">Open API protocols</p></div>
            </div>
          </section>

          <section id="provider-catalog" className="mx-auto max-w-[1240px] scroll-mt-24 px-5 py-14 sm:px-8 lg:py-16">
            <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C23E06] dark:text-[#FB923C]">The ALO directory</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Find your next free AI.</h2>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-[#526074] dark:text-slate-400">
                  A ranked-by-category view of the providers already known to ALO. Check the current terms, connect your own account, and keep full control of your keys.
                </p>
              </div>
              <div className="inline-flex w-fit rounded-lg border border-[#E2E8F0] bg-white p-1 dark:border-[#23304F] dark:bg-[#111830]">
                <button type="button" onClick={() => changeTab('providers')} className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors ${tab === 'providers' ? 'bg-[#101D50] text-white dark:bg-[#1454B8]' : 'text-[#526074] hover:bg-[#F6F8FC] dark:text-slate-400 dark:hover:bg-[#17213F]'}`}>Providers <span className="ml-1 opacity-70">{providerCount || directory.length}</span></button>
                <button type="button" onClick={() => changeTab('models')} className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors ${tab === 'models' ? 'bg-[#101D50] text-white dark:bg-[#1454B8]' : 'text-[#526074] hover:bg-[#F6F8FC] dark:text-slate-400 dark:hover:bg-[#17213F]'}`}>Models <span className="ml-1 opacity-70">{data.models.length}</span></button>
              </div>
            </div>

            <div className="mt-8 flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3 lg:flex-row lg:items-center dark:border-[#23304F] dark:bg-[#111830]">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setShowAll(false); }}
                  placeholder={tab === 'providers' ? 'Search providers or free tiers…' : 'Search models…'}
                  className="w-full rounded-lg border border-transparent bg-[#F6F8FC] py-2.5 pl-10 pr-3 text-sm text-[#101D50] outline-none placeholder:text-[#64748B] focus:border-[#C6DAF7] focus:bg-white dark:bg-[#0B1020] dark:text-slate-100 dark:focus:border-[#33446D] dark:focus:bg-[#111830]"
                  aria-label={tab === 'providers' ? 'Search providers' : 'Search models'}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['all', 'free', 'local'] as AccessFilter[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => { setAccess(option); setShowAll(false); }}
                    className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${access === option ? 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#60A5FA]' : 'text-[#526074] hover:bg-[#F6F8FC] dark:text-slate-400 dark:hover:bg-[#17213F]'}`}
                  >
                    {option === 'all' ? 'All access' : option === 'free' ? 'Free & quota' : 'Local only'}
                  </button>
                ))}
                {tab === 'providers' && (
                  <select
                    value={category}
                    onChange={(event) => { setCategory(event.target.value); setShowAll(false); }}
                    className="min-h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs text-[#526074] outline-none focus:border-[#1454B8] dark:border-[#23304F] dark:bg-[#0B1020] dark:text-slate-300"
                    aria-label="Filter by provider category"
                  >
                    {categories.map((item) => <option key={item} value={item}>{item === 'All' ? 'All categories' : item}</option>)}
                  </select>
                )}
              </div>
            </div>

            {presetsError && (
              <p className="mt-4 text-xs text-[#B45309] dark:text-[#FBBF24]" role="status">
                The expanded provider directory could not be refreshed. Showing the ALO integration catalog instead. {presetsError}
              </p>
            )}

            {tab === 'providers' ? (
              <>
                <div className="mt-5 flex items-center justify-between text-xs text-[#526074] dark:text-slate-400">
                  <span>Showing {visibleProviders.length} of {filteredProviders.length} providers</span>
                  {presetsLoading && <span className="inline-flex items-center gap-2"><span className="h-3 w-3 animate-spin rounded-full border-2 border-[#1454B8] border-t-transparent" /> Refreshing directory</span>}
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {visibleProviders.map((entry, index) => {
                    const docs = safeHref(entry.docsUrl);
                    const keys = safeHref(entry.keysUrl);
                    return (
                      <article key={entry.id} className="group flex min-h-[260px] flex-col rounded-xl border border-[#E2E8F0] bg-white p-5 transition-all hover:-translate-y-0.5 hover:border-[#C6DAF7] hover:shadow-[0_12px_30px_-20px_rgba(16,29,80,0.35)] dark:border-[#23304F] dark:bg-[#111830] dark:hover:border-[#33446D]">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-semibold ${entry.isLocal ? 'bg-[#FFF3ED] text-[#C23E06] dark:bg-[#F4510B]/15 dark:text-[#FB923C]' : 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#60A5FA]'}`}>
                              {entry.isLocal ? <Laptop className="h-4 w-4" /> : <Cloud className="h-4 w-4" />}
                            </div>
                            <div>
                              <h3 className="text-sm font-semibold leading-5">{entry.name}</h3>
                              <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-500">{entry.category}</p>
                            </div>
                          </div>
                          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium ${entry.connected ? 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#4ADE80]/10 dark:text-[#4ADE80]' : 'bg-[#F6F8FC] text-[#526074] dark:bg-[#17213F] dark:text-slate-400'}`}>
                            {entry.connected && <Check className="h-3 w-3" />}{entry.connected ? (entry.configured ? 'Connected' : 'In ALO') : 'Not connected'}
                          </span>
                        </div>
                        <p className="mt-5 line-clamp-3 text-xs leading-5 text-[#526074] dark:text-slate-400">{entry.summary}</p>
                        <div className="mt-4 flex flex-wrap gap-1.5">
                          <span className="rounded-md bg-[#F6F8FC] px-2 py-1 text-[10px] font-medium text-[#526074] dark:bg-[#17213F] dark:text-slate-300">{tierLabel(entry.tier)}</span>
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#F6F8FC] px-2 py-1 text-[10px] font-medium text-[#526074] dark:bg-[#17213F] dark:text-slate-300">
                            {entry.requiresApiKey ? <KeyRound className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
                            {entry.requiresApiKey ? 'API key' : 'No key required'}
                          </span>
                        </div>
                        <div className="mt-auto flex items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#23304F]">
                          <div className="flex items-center gap-3">
                            {docs && <a href={docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Setup guide <ExternalLink className="h-3 w-3" /></a>}
                            {keys && <a href={keys} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-medium text-[#526074] hover:text-[#1454B8] dark:text-slate-400 dark:hover:text-slate-100">Get access <ArrowUpRight className="h-3 w-3" /></a>}
                          </div>
                          <span className="font-mono text-[10px] text-[#94A3B8]">{String(index + 1).padStart(2, '0')}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {filteredProviders.length === 0 && (
                  <div className="mt-6 rounded-xl border border-dashed border-[#CBD5E1] py-16 text-center dark:border-[#33446D]">
                    <Search className="mx-auto h-6 w-6 text-[#94A3B8]" />
                    <h3 className="mt-3 text-sm font-semibold">No providers match those filters</h3>
                    <p className="mt-1 text-xs text-[#526074] dark:text-slate-400">Try a broader search or choose All access.</p>
                    <button type="button" onClick={() => { setQuery(''); setCategory('All'); setAccess('all'); }} className="mt-4 text-xs font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Clear filters</button>
                  </div>
                )}
                {filteredProviders.length > 12 && (
                  <div className="mt-8 text-center">
                    <button type="button" onClick={() => setShowAll((value) => !value)} className="inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-xs font-semibold text-[#101D50] hover:bg-[#EDF1F8] dark:border-[#33446D] dark:bg-[#111830] dark:text-slate-100 dark:hover:bg-[#17213F]">
                      {showAll ? 'Show fewer providers' : `Show all ${filteredProviders.length} providers`}
                      {showAll ? <ChevronRight className="h-3.5 w-3.5 rotate-90" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="mt-5 flex items-center justify-between text-xs text-[#526074] dark:text-slate-400">
                  <span>Showing {models.length} registered models</span>
                  <button type="button" onClick={() => onNavigate('models')} className="inline-flex items-center gap-1 font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Open model registry <ArrowUpRight className="h-3 w-3" /></button>
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {models.map((model) => {
                    const provider = data.providers.find((item) => item.id === model.providerId);
                    const capabilities = [
                      model.capabilities.vision ? 'Vision' : null,
                      model.capabilities.toolCalling ? 'Tools' : null,
                      model.capabilities.streaming ? 'Streaming' : null,
                      model.capabilities.reasoning ? 'Reasoning' : null,
                    ].filter(Boolean).join(' · ');
                    return (
                      <article key={model.id} className="flex min-h-[230px] flex-col rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#23304F] dark:bg-[#111830]">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-medium text-[#1454B8] dark:text-[#60A5FA]">{provider?.name || model.providerId}</p>
                            <h3 className="mt-1 text-sm font-semibold">{model.displayName}</h3>
                          </div>
                          <span className={`rounded-full px-2 py-1 text-[10px] font-medium ${model.classification === 'paid_hosted' ? 'bg-[#FFF3ED] text-[#C23E06] dark:bg-[#F4510B]/15 dark:text-[#FB923C]' : 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#4ADE80]/10 dark:text-[#4ADE80]'}`}>
                            {formatClassification(model.classification)}
                          </span>
                        </div>
                        <p className="mt-4 line-clamp-2 text-xs leading-5 text-[#526074] dark:text-slate-400">{model.notes || model.pricing.note}</p>
                        <div className="mt-4 flex flex-wrap gap-1.5">
                          <span className="rounded-md bg-[#F6F8FC] px-2 py-1 font-mono text-[10px] text-[#526074] dark:bg-[#17213F] dark:text-slate-300">{formatContextWindow(model.contextWindow)} context</span>
                          <span className="rounded-md bg-[#F6F8FC] px-2 py-1 text-[10px] capitalize text-[#526074] dark:bg-[#17213F] dark:text-slate-300">{model.availability}</span>
                        </div>
                        <div className="mt-auto flex items-end justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#23304F]">
                          <p className="text-[11px] text-[#526074] dark:text-slate-400">{capabilities || 'Text input'}</p>
                          <code className="max-w-[130px] truncate font-mono text-[10px] text-[#64748B] dark:text-slate-500">{model.aliases[0] || model.id}</code>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {models.length === 0 && (
                  <div className="mt-6 rounded-xl border border-dashed border-[#CBD5E1] py-16 text-center dark:border-[#33446D]">
                    <Server className="mx-auto h-6 w-6 text-[#94A3B8]" />
                    <h3 className="mt-3 text-sm font-semibold">No models match those filters</h3>
                    <button type="button" onClick={() => { setQuery(''); setAccess('all'); }} className="mt-4 text-xs font-semibold text-[#1454B8] hover:underline dark:text-[#60A5FA]">Clear filters</button>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="border-t border-[#E2E8F0] bg-[#101D50] text-white dark:border-[#23304F] dark:bg-[#111830]">
            <div className="mx-auto flex max-w-[1240px] flex-col justify-between gap-6 px-5 py-10 sm:px-8 md:flex-row md:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#FB923C]">Build with ALO</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">One key. Every compatible client.</h2>
                <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">Use the ALO gateway with OpenAI and Anthropic SDKs, then let the routing policy handle provider fallback.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => onNavigate('docs')} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-[#101D50] hover:bg-[#EEF4FD]"><BookOpen className="h-4 w-4" /> Read the docs</button>
                <button type="button" onClick={() => onNavigate('gateway')} className="inline-flex items-center gap-2 rounded-lg border border-[#33446D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#17213F]">Open dashboard <ArrowRight className="h-4 w-4" /></button>
              </div>
            </div>
          </section>
        </main>
      ) : null}

      <footer className="border-t border-[#E2E8F0] bg-white dark:border-[#23304F] dark:bg-[#0B1020]">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-5 py-6 text-xs text-[#526074] sm:flex-row sm:items-center sm:justify-between sm:px-8 dark:text-slate-400">
          <div className="flex items-center gap-2"><Globe2 className="h-3.5 w-3.5" /><span>ALO Labs · Intelligence. Engineered.</span></div>
          <div className="flex flex-wrap gap-4">
            <a href="/health" target="_blank" rel="noreferrer" className="hover:text-[#1454B8] dark:hover:text-slate-100">API health</a>
            <button type="button" onClick={() => onNavigate('docs')} className="hover:text-[#1454B8] dark:hover:text-slate-100">Documentation</button>
            <button type="button" onClick={() => onNavigate('overview')} className="hover:text-[#1454B8] dark:hover:text-slate-100">Admin console</button>
          </div>
          <p className="text-[11px]">Provider terms and quotas are set by each provider.</p>
        </div>
      </footer>
    </div>
  );
}
