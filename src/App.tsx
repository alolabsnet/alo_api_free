import React, { useState, useEffect, useCallback } from 'react';
import {
  LayoutGrid,
  Server,
  Layers,
  GitBranch,
  KeyRound,
  Terminal,
  FileText,
  BookOpen,
  UserCheck,
  Sun,
  Moon,
  Lock,
  LogOut,
  Menu,
  X,
  ShieldCheck,
  Repeat2,
  Compass,
} from 'lucide-react';
import type { GatewayOverviewPayload, NavSection } from './types';
import { apiFetch, fetchOverview, setAdminToken } from './api';
import { AdminAuthModal } from './components/AdminAuthModal';
import { OverviewView } from './components/OverviewView';
import { ProvidersView } from './components/ProvidersView';
import { AuthCenterView } from './components/AuthCenterView';
import { CredentialPoolView } from './components/CredentialPoolView';
import { EcosystemView } from './components/EcosystemView';
import { ModelsView } from './components/ModelsView';
import { RoutingView } from './components/RoutingView';
import { KeysView } from './components/KeysView';
import { PlaygroundView } from './components/PlaygroundView';
import { PlatformView } from './components/PlatformView';
import { GatewayView, StreamingMonitorView, ApprovalsQueueView, MediaSurfaceView, SecurityCenterView, SystemHealthView, ConfigurationView } from './components/ControlCenterViews';
import { Globe, Radio, ClipboardCheck, Mic, Clapperboard, Image as ImageIcon, FileSignature, Activity, Settings } from 'lucide-react';
import { Bot } from 'lucide-react';
import { LogsView } from './components/LogsView';
import { DocsView } from './components/DocsView';
import { UserPortalView } from './components/UserPortalView';

const NAV_ITEMS: { id: NavSection; label: string; group: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', group: 'Control Plane', icon: LayoutGrid },
  { id: 'providers', label: 'Providers', group: 'Control Plane', icon: Server },
  { id: 'auth', label: 'Auth Center', group: 'Control Plane', icon: ShieldCheck },
  { id: 'pool', label: 'Credential Pool', group: 'Control Plane', icon: Repeat2 },
  { id: 'ecosystem', label: 'Ecosystem Hub', group: 'Control Plane', icon: Compass },
  { id: 'models', label: 'Model Registry', group: 'Control Plane', icon: Layers },
  { id: 'routing', label: 'Routing & Decisions', group: 'Control Plane', icon: GitBranch },
  { id: 'keys', label: 'API Keys', group: 'Control Plane', icon: KeyRound },
  { id: 'playground', label: 'Playground & Thinking', group: 'Operations', icon: Terminal },
  { id: 'platform', label: 'Platform & Agents', group: 'Operations', icon: Bot },
  { id: 'gateway', label: 'AI Gateway', group: 'Control Plane', icon: Globe },
  { id: 'configuration', label: 'Configuration', group: 'Control Plane', icon: Settings },
  { id: 'streaming', label: 'Streaming Monitor', group: 'Operations', icon: Radio },
  { id: 'approvals', label: 'Approval Queue', group: 'Operations', icon: ClipboardCheck },
  { id: 'security', label: 'Security Center', group: 'Operations', icon: ShieldCheck },
  { id: 'systemhealth', label: 'System Health', group: 'Operations', icon: Activity },
  { id: 'voice', label: 'Voice Studio', group: 'Surfaces', icon: Mic },
  { id: 'video', label: 'Video Factory', group: 'Surfaces', icon: Clapperboard },
  { id: 'image', label: 'Image Studio', group: 'Surfaces', icon: ImageIcon },
  { id: 'knowledge', label: 'Knowledge Workspace', group: 'Surfaces', icon: BookOpen },
  { id: 'signing', label: 'Document Signing', group: 'Surfaces', icon: FileSignature },
  { id: 'logs', label: 'Logs & Diagnostics', group: 'Operations', icon: FileText },
  { id: 'docs', label: 'Docs & Guides', group: 'Operations', icon: BookOpen },
  { id: 'user', label: 'User Portal', group: 'Views', icon: UserCheck },
];

const PATH_TO_SECTION: Record<string, NavSection> = {
  '/': 'overview',
  '/admin/ai': 'overview',
  '/admin/ai/providers': 'auth',
  '/admin/ai/catalog': 'providers',
  '/admin/ai/pool': 'pool',
  '/admin/ai/ecosystem': 'ecosystem',
  '/admin/ai/models': 'models',
  '/admin/ai/routing': 'routing',
  '/admin/ai/keys': 'keys',
  '/admin/ai/playground': 'playground',
  '/admin/ai/logs': 'logs',
  '/admin/ai/docs': 'docs',
  '/dashboard/ai': 'user',
};

const SECTION_TO_PATH: Partial<Record<NavSection, string>> = {
  overview: '/',
  auth: '/admin/ai/providers',
  providers: '/admin/ai/catalog',
  pool: '/admin/ai/pool',
  ecosystem: '/admin/ai/ecosystem',
  models: '/admin/ai/models',
  routing: '/admin/ai/routing',
  keys: '/admin/ai/keys',
  playground: '/admin/ai/playground',
  logs: '/admin/ai/logs',
  docs: '/admin/ai/docs',
  user: '/dashboard/ai',
};

function resolveInitialSection(): NavSection {
  if (typeof window === 'undefined') return 'overview';
  const clean = window.location.pathname.replace(/\/+$/, '') || '/';
  return PATH_TO_SECTION[clean] || 'overview';
}

export default function App() {
  const [section, setSection] = useState<NavSection>(resolveInitialSection);
  const [data, setData] = useState<GatewayOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Admin auth held strictly in JS memory
  const [adminActor, setAdminActor] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [dark]);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const payload = await fetchOverview();
      setData(payload);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Refetch whenever admin auth changes so the dashboard swaps between the
  // public-safe payload and the full admin payload (keys/logs/pool/env).
  const didMountAuthRef = React.useRef(false);
  useEffect(() => {
    if (!didMountAuthRef.current) {
      didMountAuthRef.current = true;
      return;
    }
    void loadData(true);
  }, [adminActor, loadData]);

  useEffect(() => {
    function handlePopState() {
      setSection(resolveInitialSection());
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((next: NavSection) => {
    setSection(next);
    const targetPath = SECTION_TO_PATH[next] || '/';
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  }, []);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', requireAdmin: true });
    } catch {
      // ignore
    }
    setAdminToken(null);
    setAdminActor(null);
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === section);
  const groups = ['Control Plane', 'Operations', 'Views'];

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation (248px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-62 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              navigate('overview');
              setMobileMenuOpen(false);
            }}
            className="font-display font-semibold text-base tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
          >
            ALO AI Gateway
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {groups.map((group) => (
            <div key={group} className="space-y-1">
              <p className="px-3 text-[11px] font-medium text-slate-400 dark:text-slate-500 mb-1.5">
                {group}
              </p>
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigate(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-700 dark:text-teal-400' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Quiet Sidebar Footer Controls */}
        <div className="border-t border-slate-200 dark:border-slate-800 p-3 space-y-2 shrink-0">
          {adminActor ? (
            <div className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{adminActor}</p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">Admin unlocked</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                title="Sign out admin session"
                aria-label="Sign out admin session"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Lock className="h-3.5 w-3.5" />
              Unlock Admin Access
            </button>
          )}
          <div className="flex items-center justify-between px-2.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono truncate">ai.alolabs.net</span>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={dark ? 'Light mode' : 'Dark mode'}
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap truncate">
              <span>ALO Labs</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {activeNav?.label || 'Overview'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => (section === 'keys' ? navigate('docs') : navigate('keys'))}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {section === 'keys' ? 'Setup Guide' : 'Manage API Keys'}
          </button>
        </header>

        {/* Scrollable Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
          <div className="mx-auto max-w-[1320px]">
            {loading ? (
              <div className="space-y-6 animate-pulse">
                <div className="h-16 rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
                  ))}
                </div>
                <div className="h-64 rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
              </div>
            ) : loadError || !data ? (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-6 text-sm text-red-700 dark:text-red-300 space-y-3">
                <p className="font-semibold">Unable to reach ALO AI Gateway backend</p>
                <p className="text-xs font-mono">{loadError || 'No data returned.'}</p>
                <button
                  type="button"
                  onClick={() => loadData(true)}
                  className="px-4 py-2 text-xs font-medium bg-red-700 text-white rounded-lg hover:bg-red-600"
                >
                  Retry Connection
                </button>
              </div>
            ) : (
              <>
                {section === 'overview' && (
                  <OverviewView
                    data={data}
                    onNavigate={navigate}
                    onRefresh={() => loadData(true)}
                    refreshing={refreshing}
                  />
                )}
                {section === 'providers' && (
                  <ProvidersView
                    providers={data.providers}
                    circuitBreakers={data.circuitBreakers}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'auth' && (
                  <AuthCenterView
                    catalog={data.providerCatalog || []}
                    providers={data.providers}
                    oauthRedirectUri={data.oauthRedirectUri || ''}
                    envStatus={data.envStatus}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'pool' && (
                  <CredentialPoolView
                    credentials={data.credentialPool || []}
                    providers={data.providers}
                    rotationSettings={data.rotationSettings}
                    rotationEvents={data.rotationEvents || []}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'ecosystem' && (
                  <EcosystemView
                    resources={data.ecosystemResources || []}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'models' && (
                  <ModelsView
                    models={data.models}
                    providers={data.providers}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'routing' && (
                  <RoutingView
                    policy={data.routingPolicy}
                    models={data.models}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'keys' && (
                  <KeysView
                    apiKeys={data.apiKeys}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                    onUpdated={() => loadData(true)}
                  />
                )}
                {section === 'platform' && (
                  <PlatformView
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                  />
                )}
                {section === 'gateway' && (
                  <GatewayView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'configuration' && (
                  <ConfigurationView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} onOpenRouting={() => navigate('routing')} />
                )}
                {section === 'streaming' && (
                  <StreamingMonitorView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'approvals' && (
                  <ApprovalsQueueView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'security' && (
                  <SecurityCenterView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'systemhealth' && (
                  <SystemHealthView isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'voice' && (
                  <MediaSurfaceView integrationId="pocket-tts" title="Voice Studio" isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'video' && (
                  <MediaSurfaceView integrationId="v2-video" title="Video Factory" isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'image' && (
                  <MediaSurfaceView integrationId="photocraft" title="Image Studio" isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'knowledge' && (
                  <MediaSurfaceView integrationId="affine" title="Knowledge Workspace" isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'signing' && (
                  <MediaSurfaceView integrationId="signudoc" title="Document Signing" isAdmin={Boolean(adminActor)} onRequireAdmin={() => setAuthModalOpen(true)} />
                )}
                {section === 'playground' && (
                  <PlaygroundView
                    models={data.models}
                    onUpdated={() => loadData(true)}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                  />
                )}
                {section === 'logs' && (
                  <LogsView
                    logs={data.recentLogs}
                    auditEvents={data.auditEvents}
                    metrics={data.metrics}
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                  />
                )}
                {section === 'docs' && <DocsView gatewayUrl={data.gatewayUrl} />}
                {section === 'user' && <UserPortalView data={data} />}
              </>
            )}
          </div>
        </main>
      </div>

      <AdminAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(actor) => setAdminActor(actor)}
      />
    </div>
  );
}
