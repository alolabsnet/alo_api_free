import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Laptop,
  Mail,
  Monitor,
  Plug,
  Search,
  ShieldAlert,
  Smartphone,
  Terminal,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import type { NavSection } from '../types';
import {
  BROWSE_BY_TYPE,
  COMPANION_REPOS,
  DEVICE_META,
  FREE_ALTERNATIVES_DIRECTORY,
  GUIDE_SOURCE_URL,
  PICK_YOUR_PATH,
  RESEARCH_GUIDES,
  SIGNUP_META,
  TWO_COMMAND_AGENT_SNIPPET,
  type DevicePlatform,
  type DirectoryCategoryId,
  type FreeAlternativeEntry,
  type SignupTier,
} from '../data/freeAlternativesDirectory';

interface FreeAlternativesDirectoryProps {
  onNavigate?: (section: NavSection) => void;
  initialCategory?: DirectoryCategoryId | 'all';
}

function safeHref(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // ignore malformed url
  }
  return GUIDE_SOURCE_URL;
}

function DeviceIcon({ device }: { device: DevicePlatform }) {
  switch (device) {
    case 'phone':
      return <Smartphone className="h-3.5 w-3.5 shrink-0" />;
    case 'browser':
      return <Globe className="h-3.5 w-3.5 shrink-0" />;
    case 'laptop':
      return <Laptop className="h-3.5 w-3.5 shrink-0" />;
    case 'workstation':
      return <Monitor className="h-3.5 w-3.5 shrink-0" />;
    case 'cloud_gpu':
      return <Cloud className="h-3.5 w-3.5 shrink-0" />;
  }
}

function SignupIcon({ tier }: { tier: SignupTier }) {
  switch (tier) {
    case 'none':
      return <Unlock className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />;
    case 'free_account':
      return <Mail className="h-3.5 w-3.5 shrink-0 text-[#1454B8] dark:text-[#60A5FA]" />;
    case 'free_key':
      return <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#1454B8] dark:text-[#60A5FA]" />;
    case 'phone_check':
      return <Smartphone className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />;
    case 'paid_now':
      return <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-400" />;
  }
}

export function FreeAlternativesDirectory({
  onNavigate,
  initialCategory = 'all',
}: FreeAlternativesDirectoryProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | DirectoryCategoryId>(initialCategory);
  const [selectedDevice, setSelectedDevice] = useState<'all' | DevicePlatform>('all');
  const [selectedSignup, setSelectedSignup] = useState<'all' | SignupTier>('all');
  const [hideEnded, setHideEnded] = useState(false);
  const [showUnranked, setShowUnranked] = useState(true);
  const [activeEntry, setActiveEntry] = useState<FreeAlternativeEntry | null>(null);
  const [openGuideId, setOpenGuideId] = useState<string>(RESEARCH_GUIDES[0].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const tableTopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    if (!activeEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveEntry(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeEntry]);

  const copyText = (text: string, id: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const categoryCounts = useMemo(() => {
    const counts = {} as Record<DirectoryCategoryId, number>;
    for (const cat of BROWSE_BY_TYPE) {
      counts[cat.id] = FREE_ALTERNATIVES_DIRECTORY.filter((item) =>
        item.categories.includes(cat.id),
      ).length;
    }
    return counts;
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FREE_ALTERNATIVES_DIRECTORY.filter((item) => {
      if (hideEnded && item.discontinued) return false;
      if (selectedCategory !== 'all' && !item.categories.includes(selectedCategory)) return false;
      if (selectedDevice !== 'all' && !item.devices.includes(selectedDevice)) return false;
      if (selectedSignup !== 'all' && item.signup !== selectedSignup) return false;
      if (q) {
        const hay = `${item.name} ${item.summary} ${item.signupLabel} ${item.fixedNote || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [query, selectedCategory, selectedDevice, selectedSignup, hideEnded]);

  const rankedRows = useMemo(() => filtered.filter((r) => r.section === 'ranked'), [filtered]);
  const unrankedRows = useMemo(() => filtered.filter((r) => r.section === 'unranked'), [filtered]);
  const mcpRows = useMemo(() => filtered.filter((r) => r.section === 'mcp'), [filtered]);

  const hasFilters =
    query.trim() !== '' ||
    selectedCategory !== 'all' ||
    selectedDevice !== 'all' ||
    selectedSignup !== 'all' ||
    hideEnded;

  const resetFilters = () => {
    setQuery('');
    setSelectedCategory('all');
    setSelectedDevice('all');
    setSelectedSignup('all');
    setHideEnded(false);
  };

  const jumpToCategory = (catId: DirectoryCategoryId) => {
    setSelectedCategory(catId);
    tableTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openEntryById = (id: string) => {
    const found = FREE_ALTERNATIVES_DIRECTORY.find((item) => item.id === id);
    if (found) setActiveEntry(found);
  };

  return (
    <div className="space-y-8">
      {/* Honest Attribution & Legend Strip */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#101D50] dark:text-slate-100">
              Free AI Alternatives Ranked Directory ({FREE_ALTERNATIVES_DIRECTORY.length} entries)
            </h2>
            <p className="text-xs text-[#526074] dark:text-slate-400 leading-relaxed max-w-3xl">
              Best first. Click any name to open its simple setup panel. Scores (out of 100) are reproduced from the user-provided research guide covering capability, free-tier generosity, and ease of starting —{' '}
              <span className="font-mono">†</span> denotes unranked entries scored by the same rubric.
            </p>
          </div>
          <a
            href={GUIDE_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-xs font-medium text-[#101D50] dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            Source Guide
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-[#EDF1F8] dark:border-[#1D2845] text-[11px] text-[#526074] dark:text-slate-400">
          <span className="inline-flex items-center gap-1"><Wrench className="h-3 w-3 text-[#1454B8] dark:text-[#60A5FA]" /> Fixed detail from original guide</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1"><ShieldAlert className="h-3 w-3 text-red-700 dark:text-red-400" /> Discontinued / no longer free</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1"><Unlock className="h-3 w-3 text-emerald-700 dark:text-emerald-400" /> No signup</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3 text-[#1454B8] dark:text-[#60A5FA]" /> Free account</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1"><KeyRound className="h-3 w-3 text-[#1454B8] dark:text-[#60A5FA]" /> Free API key</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1"><Smartphone className="h-3 w-3 text-amber-700 dark:text-amber-400" /> Phone verification</span>
        </div>
      </div>

      {/* Pick Your Path + Two-Command Quick Start */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Pick Your Path
            </h3>
            <p className="text-xs text-[#526074] dark:text-slate-400">
              Choose the hardware you have to open the best starting setup
            </p>
          </div>
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845] flex-1">
            {PICK_YOUR_PATH.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => openEntryById(row.targetEntryId)}
                className="w-full px-5 py-3 text-left flex items-center justify-between gap-4 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="h-8 w-8 rounded-lg bg-[#EDF2FB] dark:bg-[#19284C] text-[#1454B8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                    <DeviceIcon device={row.device} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#101D50] dark:text-slate-100">
                      {row.have}
                    </div>
                    <div className="text-[11px] text-[#526074] dark:text-slate-400">
                      {row.startHere} · <span className="text-[#1454B8] dark:text-[#60A5FA] font-medium">{row.bestFirstPick}</span>
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#1E3168] bg-[#101D50] text-white p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Terminal className="h-4 w-4 text-[#F4510B] shrink-0" />
              <span>A Free Coding Agent in Two Commands</span>
            </div>
            <p className="text-xs text-slate-200 leading-relaxed">
              On a 24 GB GPU or 32 GB+ Mac, Ollama can pull a local model and launch OpenCode directly. Use <span className="font-mono text-white">gemma4:12b</span> on 16 GB RAM.
            </p>
            <div className="rounded-lg bg-[#070B16] border border-white/15 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10">
                <span className="text-[11px] text-slate-300 font-mono">shell</span>
                <button
                  type="button"
                  onClick={() => copyText(TWO_COMMAND_AGENT_SNIPPET, 'two_cmd')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-white hover:bg-white/10 transition-colors"
                >
                  {copiedId === 'two_cmd' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-300" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono text-slate-100 overflow-x-auto leading-relaxed">
                <code>{TWO_COMMAND_AGENT_SNIPPET}</code>
              </pre>
            </div>
          </div>

          <div className="text-[11px] text-slate-200 leading-relaxed pt-2 border-t border-white/15 flex items-center justify-between gap-3">
            <span>No GPU? Wire OpenCode or Cline to OpenRouter Free Tier or OVHcloud.</span>
            <button
              type="button"
              onClick={() => openEntryById('alt_openrouter')}
              className="text-white font-semibold hover:underline whitespace-nowrap shrink-0"
            >
              Open Setup
            </button>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div
        ref={tableTopRef}
        className="flex flex-col md:flex-row md:items-center gap-3 scroll-mt-6"
      >
        <div className="relative flex-1 min-w-0">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models, free APIs, coding agents, Spaces, or MCP add-ons..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1454B8]/40"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by type"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value as 'all' | DirectoryCategoryId)}
            className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100"
          >
            <option value="all">All types ({FREE_ALTERNATIVES_DIRECTORY.length})</option>
            {BROWSE_BY_TYPE.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label} ({categoryCounts[cat.id]})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by device"
            value={selectedDevice}
            onChange={(e) => setSelectedDevice(e.target.value as 'all' | DevicePlatform)}
            className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100"
          >
            <option value="all">Any device</option>
            {(Object.keys(DEVICE_META) as DevicePlatform[]).map((d) => (
              <option key={d} value={d}>
                {DEVICE_META[d].label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by sign-up"
            value={selectedSignup}
            onChange={(e) => setSelectedSignup(e.target.value as 'all' | SignupTier)}
            className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100"
          >
            <option value="all">Any sign-up</option>
            {(Object.keys(SIGNUP_META) as SignupTier[]).map((s) => (
              <option key={s} value={s}>
                {SIGNUP_META[s].label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setHideEnded((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              hideEnded
                ? 'border-[#1454B8] bg-[#1454B8] text-white'
                : 'border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#283556] dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
            }`}
          >
            {hideEnded ? 'Showing active only' : 'Hide ended'}
          </button>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-2.5 py-2 text-xs font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Empty Search Result */}
      {filtered.length === 0 && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-8 text-center space-y-2">
          <p className="text-sm font-medium text-[#101D50] dark:text-slate-100">
            No matching alternatives found
          </p>
          <p className="text-xs text-[#526074] dark:text-slate-400">
            Try clearing a filter or searching by provider name, model family, or tool.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-2 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#1454B8] text-white hover:bg-[#104396]"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Ranked Table (Top 38) */}
      {rankedRows.length > 0 && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Ranked Alternatives ({rankedRows.length})
              </h3>
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Click any row for setup steps and copyable commands
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-left text-[11px] font-semibold text-[#526074] dark:text-slate-400 bg-[#F8FAFD] dark:bg-[#0D1428]">
                  <th className="pl-5 pr-3 py-2.5 w-12">#</th>
                  <th className="px-3 py-2.5 w-16">Score</th>
                  <th className="px-3 py-2.5">Alternative</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Works on</th>
                  <th className="pl-3 pr-5 py-2.5 whitespace-nowrap">Sign-up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
                {rankedRows.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setActiveEntry(item)}
                    className={`cursor-pointer hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors ${
                      item.discontinued ? 'opacity-75' : ''
                    }`}
                  >
                    <td className="pl-5 pr-3 py-3 font-mono tabular-nums text-[#526074] dark:text-slate-400 align-top">
                      {item.rank}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums font-semibold text-[#101D50] dark:text-slate-100 align-top">
                      {item.score}
                    </td>
                    <td className="px-3 py-3 align-top min-w-[260px]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-semibold text-[#101D50] dark:text-slate-100 hover:text-[#1454B8] dark:hover:text-[#60A5FA]">
                          {item.name}
                        </span>
                        {item.fixedNote && !item.discontinued && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#1454B8] dark:text-[#60A5FA]">
                            <Wrench className="h-3 w-3" />
                            Fixed
                          </span>
                        )}
                        {item.discontinued && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-red-400">
                            <ShieldAlert className="h-3 w-3" />
                            Ended
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5 leading-relaxed">
                        {item.summary}
                      </p>
                    </td>
                    <td className="px-3 py-3 align-top whitespace-nowrap">
                      {item.devices.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2 text-[#526074] dark:text-slate-300">
                          {item.devices.map((d) => (
                            <span
                              key={d}
                              title={DEVICE_META[d].label}
                              className="inline-flex items-center gap-1 text-[11px]"
                            >
                              <DeviceIcon device={d} />
                              <span className="hidden xl:inline">{DEVICE_META[d].shortLabel}</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="pl-3 pr-5 py-3 align-top">
                      <span
                        className={`inline-flex items-start gap-1.5 text-[11px] ${
                          item.discontinued || item.signup === 'paid_now'
                            ? 'text-red-700 dark:text-red-400 font-medium'
                            : 'text-[#283556] dark:text-slate-300'
                        }`}
                      >
                        <span className="mt-0.5">
                          <SignupIcon tier={item.signup} />
                        </span>
                        <span>{item.signupLabel}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 19 Additional Entries (†) */}
      {unrankedRows.length > 0 && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowUnranked((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFD] dark:hover:bg-[#17213F]/60 transition-colors"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                {unrankedRows.length} More Alternatives (unranked in guide, scored †)
              </h3>
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Mentioned in the research guide without a rank; scored with the same 100-point rubric
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform shrink-0 ${
                showUnranked ? 'rotate-180' : ''
              }`}
            />
          </button>
          {showUnranked && (
            <div className="overflow-x-auto border-t border-[#E2E8F0] dark:border-[#23304F]">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-left text-[11px] font-semibold text-[#526074] dark:text-slate-400 bg-[#F8FAFD] dark:bg-[#0D1428]">
                    <th className="pl-5 pr-3 py-2.5 w-20">Score†</th>
                    <th className="px-3 py-2.5">Alternative</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Works on</th>
                    <th className="pl-3 pr-5 py-2.5 whitespace-nowrap">Sign-up</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
                  {unrankedRows.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setActiveEntry(item)}
                      className={`cursor-pointer hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors ${
                        item.discontinued ? 'opacity-75' : ''
                      }`}
                    >
                      <td className="pl-5 pr-3 py-3 font-mono tabular-nums font-semibold text-[#101D50] dark:text-slate-100 align-top">
                        {item.score}†
                      </td>
                      <td className="px-3 py-3 align-top min-w-[260px]">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-[#101D50] dark:text-slate-100">
                            {item.name}
                          </span>
                          {item.fixedNote && !item.discontinued && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#1454B8] dark:text-[#60A5FA]">
                              <Wrench className="h-3 w-3" />
                              Fixed
                            </span>
                          )}
                          {item.discontinued && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-red-400">
                              <ShieldAlert className="h-3 w-3" />
                              Ended
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5 leading-relaxed">
                          {item.summary}
                        </p>
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap">
                        {item.devices.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-2 text-[#526074] dark:text-slate-300">
                            {item.devices.map((d) => (
                              <span
                                key={d}
                                title={DEVICE_META[d].label}
                                className="inline-flex items-center gap-1 text-[11px]"
                              >
                                <DeviceIcon device={d} />
                                <span className="hidden xl:inline">{DEVICE_META[d].shortLabel}</span>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="pl-3 pr-5 py-3 align-top">
                        <span
                          className={`inline-flex items-start gap-1.5 text-[11px] ${
                            item.discontinued || item.signup === 'paid_now'
                              ? 'text-red-700 dark:text-red-400 font-medium'
                              : 'text-[#283556] dark:text-slate-300'
                          }`}
                        >
                          <span className="mt-0.5">
                            <SignupIcon tier={item.signup} />
                          </span>
                          <span>{item.signupLabel}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5 Free MCP Add-ons */}
      {mcpRows.length > 0 && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center gap-2">
            <Plug className="h-4 w-4 text-[#F4510B] shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Free MCP Add-ons ({mcpRows.length})
              </h3>
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Click any add-on for copy-paste JSON config (live docs, web search, browser testing, GitHub)
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-left text-[11px] font-semibold text-[#526074] dark:text-slate-400 bg-[#F8FAFD] dark:bg-[#0D1428]">
                  <th className="pl-5 pr-3 py-2.5">Add-on</th>
                  <th className="px-3 py-2.5">What it gives your agent</th>
                  <th className="pl-3 pr-5 py-2.5">Free tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
                {mcpRows.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setActiveEntry(item)}
                    className="cursor-pointer hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
                  >
                    <td className="pl-5 pr-3 py-3 font-semibold text-[#101D50] dark:text-slate-100 whitespace-nowrap">
                      {item.name}
                    </td>
                    <td className="px-3 py-3 text-[#526074] dark:text-slate-400">
                      {item.summary}
                    </td>
                    <td className="pl-3 pr-5 py-3 text-[#283556] dark:text-slate-300">
                      {item.freeTierLabel || item.signupLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Browse by Type (11 Categories) */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
            Browse by Type
          </h3>
          <p className="text-xs text-[#526074] dark:text-slate-400">
            Select any category to filter the {FREE_ALTERNATIVES_DIRECTORY.length} entries above
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[#E2E8F0] dark:bg-[#23304F] border border-[#E2E8F0] dark:border-[#23304F] rounded-xl overflow-hidden">
          {BROWSE_BY_TYPE.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => jumpToCategory(cat.id)}
                className={`p-4 text-left transition-colors flex items-start justify-between gap-3 ${
                  active
                    ? 'bg-[#EDF2FB] dark:bg-[#19284C]'
                    : 'bg-white dark:bg-[#111830] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#101D50] dark:text-slate-100">
                    {cat.label}
                  </div>
                  <div className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5 leading-snug">
                    {cat.description}
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold text-[#1454B8] dark:text-[#60A5FA] shrink-0">
                  {categoryCounts[cat.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Plain-English Guides + Companion Repos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#1454B8] dark:text-[#60A5FA] shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Guides & Honest Notes
              </h3>
              <p className="text-xs text-[#526074] dark:text-slate-400">
                Plain-English summaries covering setup, tuning, rubric, privacy, and ended tiers
              </p>
            </div>
          </div>
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
            {RESEARCH_GUIDES.map((g) => {
              const isOpen = openGuideId === g.id;
              return (
                <div key={g.id}>
                  <button
                    type="button"
                    onClick={() => setOpenGuideId(isOpen ? '' : g.id)}
                    className="w-full px-5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAFD] dark:hover:bg-[#17213F]/60 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#101D50] dark:text-slate-100">
                        {g.title}
                      </div>
                      <div className="text-[11px] text-[#526074] dark:text-slate-400 truncate">
                        {g.subtitle}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 transition-transform shrink-0 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <ul className="px-5 pb-3.5 space-y-1.5 text-xs text-[#283556] dark:text-slate-300 leading-relaxed list-disc list-inside">
                      {g.points.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Companion Reference Lists
            </h3>
            <p className="text-xs text-[#526074] dark:text-slate-400">
              Related open lists from @RitOnchain (reference links only)
            </p>
          </div>
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">
            {COMPANION_REPOS.map((repo) => (
              <a
                key={repo.name}
                href={safeHref(repo.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-start justify-between gap-3 px-5 py-3 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold font-mono text-[#1454B8] dark:text-[#60A5FA]">
                    {repo.name}
                  </div>
                  <div className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5 leading-snug">
                    {repo.description}
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* Click-Through Simple Setup Drawer */}
      {activeEntry && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#0B1020]/55"
          onClick={() => setActiveEntry(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`${activeEntry.name} setup`}
        >
          <div
            className="w-full max-w-lg h-full bg-white dark:bg-[#111830] border-l border-[#E2E8F0] dark:border-[#23304F] overflow-y-auto p-6 space-y-5 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#E2E8F0] dark:border-[#23304F]">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#526074] dark:text-slate-400 font-mono tabular-nums">
                  {activeEntry.rank != null && <span>Rank #{activeEntry.rank}</span>}
                  {activeEntry.score != null && (
                    <>
                      {activeEntry.rank != null && <span aria-hidden="true">·</span>}
                      <span>
                        Score {activeEntry.score}
                        {activeEntry.scoreEstimated ? '†' : ''}/100
                      </span>
                    </>
                  )}
                  {activeEntry.section === 'mcp' && <span>MCP Add-on</span>}
                  {activeEntry.discontinued && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-red-700 dark:text-red-400 font-semibold">Discontinued / Paid</span>
                    </>
                  )}
                </div>
                <h2 className="text-lg font-bold text-[#101D50] dark:text-slate-100 leading-snug">
                  {activeEntry.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveEntry(null)}
                aria-label="Close setup panel"
                className="p-1.5 rounded-lg text-slate-400 hover:text-[#101D50] dark:hover:text-white hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-[#283556] dark:text-slate-300 leading-relaxed">
              {activeEntry.summary}
            </p>

            {activeEntry.fixedNote && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                  activeEntry.discontinued
                    ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
                    : 'border-[#CBD5E1] dark:border-[#33446D] bg-[#F6F8FC] dark:bg-[#17213F] text-[#101D50] dark:text-slate-200'
                }`}
              >
                {activeEntry.discontinued ? (
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <Wrench className="h-4 w-4 shrink-0 mt-0.5 text-[#1454B8] dark:text-[#60A5FA]" />
                )}
                <span>{activeEntry.fixedNote}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 py-3 border-y border-[#EDF1F8] dark:border-[#1D2845] text-xs">
              <div>
                <div className="text-[11px] text-[#526074] dark:text-slate-400 mb-1">Works on</div>
                {activeEntry.devices.length > 0 ? (
                  <div className="flex flex-wrap gap-2 text-[#101D50] dark:text-slate-200">
                    {activeEntry.devices.map((d) => (
                      <span key={d} className="inline-flex items-center gap-1">
                        <DeviceIcon device={d} />
                        {DEVICE_META[d].shortLabel}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </div>
              <div>
                <div className="text-[11px] text-[#526074] dark:text-slate-400 mb-1">Sign-up</div>
                <div className="inline-flex items-start gap-1.5 text-[#101D50] dark:text-slate-200">
                  <span className="mt-0.5">
                    <SignupIcon tier={activeEntry.signup} />
                  </span>
                  <span>{activeEntry.signupLabel}</span>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#101D50] dark:text-slate-100">
                Simple Setup Steps
              </h3>
              <ol className="space-y-2 text-xs text-[#283556] dark:text-slate-300 leading-relaxed list-decimal list-inside">
                {activeEntry.setupSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>

            {activeEntry.setupCommand && (
              <div className="rounded-lg bg-[#0B1020] border border-[#23304F] overflow-hidden">
                <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/10">
                  <span className="text-[11px] text-slate-300">
                    {activeEntry.setupCommandLabel || 'Copy-paste setup'}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(activeEntry.setupCommand!, 'drawer_cmd')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-white hover:bg-white/10 transition-colors"
                  >
                    {copiedId === 'drawer_cmd' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-300" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] font-mono text-slate-100 overflow-x-auto leading-relaxed">
                  <code>{activeEntry.setupCommand}</code>
                </pre>
              </div>
            )}

            {activeEntry.aloHint && (
              <p className="text-xs text-[#1454B8] dark:text-[#60A5FA] leading-relaxed">
                {activeEntry.aloHint}
              </p>
            )}

            <div className="mt-auto pt-4 border-t border-[#E2E8F0] dark:border-[#23304F] flex flex-wrap items-center gap-2.5">
              <a
                href={safeHref(activeEntry.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#101D50] dark:bg-[#1454B8] text-white hover:opacity-90 transition-opacity"
              >
                Open Official Page
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              {activeEntry.aloNavTarget && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    const target = activeEntry.aloNavTarget!;
                    setActiveEntry(null);
                    onNavigate(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#F4510B] text-white hover:bg-[#D94507] transition-colors"
                >
                  Open in ALO Gateway
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveEntry(null)}
                className="ml-auto px-3 py-2 text-xs font-medium text-[#526074] dark:text-slate-400 hover:text-[#101D50] dark:hover:text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
