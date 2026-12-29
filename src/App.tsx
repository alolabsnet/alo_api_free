import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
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
  Clock,
  Building2,
} from 'lucide-react';
import type { GatewayOverviewPayload, NavSection } from './types';
import { apiFetch, fetchOverview, setAdminToken } from './api';
import { AdminAuthModal } from './components/AdminAuthModal';
import {
  AloButton,
  AloDashboardShell,
  AloErrorState,
  AloLogoLockup,
  AloSkeleton,
} from '@alolabs/design-system';

const OverviewView = lazy(() => import('./components/OverviewView').then((m) => ({ default: m.OverviewView })));
const PublicCatalog = lazy(() => import('./components/PublicCatalog').then((m) => ({ default: m.PublicCatalog })));
const GatewayDashboard = lazy(() => import('./components/GatewayDashboard').then((m) => ({ default: m.GatewayDashboard })));
const ProvidersView = lazy(() => import('./components/ProvidersView').then((m) => ({ default: m.ProvidersView })));
const AuthCenterView = lazy(() => import('./components/AuthCenterView').then((m) => ({ default: m.AuthCenterView })));
const CredentialPoolView = lazy(() => import('./components/CredentialPoolView').then((m) => ({ default: m.CredentialPoolView })));
const EcosystemView = lazy(() => import('./components/EcosystemView').then((m) => ({ default: m.EcosystemView })));
const ModelsView = lazy(() => import('./components/ModelsView').then((m) => ({ default: m.ModelsView })));
const RoutingView = lazy(() => import('./components/RoutingView').then((m) => ({ default: m.RoutingView })));
const KeysView = lazy(() => import('./components/KeysView').then((m) => ({ default: m.KeysView })));
const PlaygroundView = lazy(() => import('./components/PlaygroundView').then((m) => ({ default: m.PlaygroundView })));
const LogsView = lazy(() => import('./components/LogsView').then((m) => ({ default: m.LogsView })));
const JobsView = lazy(() => import('./components/JobsView').then((m) => ({ default: m.JobsView })));
const VirtualOfficeView = lazy(() => import('./components/VirtualOfficeView').then((m) => ({ default: m.VirtualOfficeView })));
const IntelligenceDashboard = lazy(() => import('./components/IntelligenceDashboard').then((m) => ({ default: m.IntelligenceDashboard })));
const DocsView = lazy(() => import('./components/DocsView').then((m) => ({ default: m.DocsView })));
const UserPortalView = lazy(() => import('./components/UserPortalView').then((m) => ({ default: m.UserPortalView })));

const NAV_ITEMS: { id: NavSection; label: string; group: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'catalog', label: 'Free AI Catalog', group: 'Discover', icon: Compass },
  { id: 'gateway', label: 'Gateway Dashboard', group: 'Discover', icon: LayoutGrid },
  { id: 'overview', label: 'Overview', group: 'Control Plane', icon: LayoutGrid },
  { id: 'providers', label: 'Providers', group: 'Control Plane', icon: Server },
  { id: 'auth', label: 'Auth Center', group: 'Control Plane', icon: ShieldCheck },
  { id: 'pool', label: 'Credential Pool', group: 'Control Plane', icon: Repeat2 },
  { id: 'ecosystem', label: 'Ecosystem Hub', group: 'Control Plane', icon: Compass },
  { id: 'knowledge', label: 'Intelligence & RAG', group: 'Control Plane', icon: BookOpen },
  { id: 'models', label: 'Model Registry', group: 'Control Plane', icon: Layers },
  { id: 'routing', label: 'Routing & Decisions', group: 'Control Plane', icon: GitBranch },
  { id: 'keys', label: 'API Keys', group: 'Control Plane', icon: KeyRound },
  { id: 'playground', label: 'Playground & Thinking', group: 'Operations', icon: Terminal },
  { id: 'logs', label: 'Logs & Diagnostics', group: 'Operations', icon: FileText },
  { id: 'office', label: 'Virtual Office Loops', group: 'Operations', icon: Building2 },
  { id: 'jobs', label: 'Background Jobs', group: 'Operations', icon: Clock },
  { id: 'docs', label: 'Docs & Guides', group: 'Operations', icon: BookOpen },
  { id: 'user', label: 'User Portal', group: 'Views', icon: UserCheck },
];

const PATH_TO_SECTION: Record<string, NavSection> = {
  '/': 'catalog',
  '/catalog': 'catalog',
  '/gateway': 'gateway',
  '/dashboard': 'gateway',
  '/admin/ai': 'overview',
  '/admin/ai/providers': 'auth',
  '/admin/ai/catalog': 'providers',
  '/admin/ai/pool': 'pool',
  '/admin/ai/ecosystem': 'ecosystem',
  '/admin/ai/intelligence': 'knowledge',
  '/admin/ai/models': 'models',
  '/admin/ai/routing': 'routing',
  '/admin/ai/keys': 'keys',
  '/admin/ai/playground': 'playground',
  '/admin/ai/logs': 'logs',
  '/admin/ai/office': 'office',
  '/admin/ai/jobs': 'jobs',
  '/admin/ai/docs': 'docs',
  '/dashboard/ai': 'user',
};

const SECTION_TO_PATH: Partial<Record<NavSection, string>> = {
  catalog: '/',
  gateway: '/gateway',
  overview: '/admin/ai',
  auth: '/admin/ai/providers',
  providers: '/admin/ai/catalog',
  pool: '/admin/ai/pool',
  ecosystem: '/admin/ai/ecosystem',
  knowledge: '/admin/ai/intelligence',
  models: '/admin/ai/models',
  routing: '/admin/ai/routing',
  keys: '/admin/ai/keys',
  playground: '/admin/ai/playground',
  logs: '/admin/ai/logs',
  office: '/admin/ai/office',
  jobs: '/admin/ai/jobs',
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
  const [dark, setDark] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('alo-theme') === 'dark';
  });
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
    try {
      window.localStorage.setItem('alo-theme', dark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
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
  const groups = ['Discover', 'Control Plane', 'Operations', 'Views'];

  if (section === 'catalog') {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#F6F8FC] text-sm text-[#526074] dark:bg-[#0B1020] dark:text-slate-400" role="status">
              Loading ALO AI Catalog…
            </div>
          }
        >
          <PublicCatalog
            data={data}
            loading={loading}
            error={loadError}
            dark={dark}
            onToggleDark={() => setDark((value) => !value)}
            onNavigate={navigate}
            onRetry={() => {
              void loadData(true);
            }}
          />
        </Suspense>
        <AdminAuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={(actor) => setAdminActor(actor)}
        />
      </>
    );
  }

  const sidebarContent = (
    <>
      <div className="h-14 px-4 flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#23304F] shrink-0">
        <button
          type="button"
          onClick={() => {
            navigate('overview');
            setMobileMenuOpen(false);
          }}
          className="flex items-center min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-[#1454B8]"
        >
          <AloLogoLockup variant="product" productName="AI" size="md" />
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-[#526074] hover:text-[#101D50] dark:text-slate-400 dark:hover:text-slate-100 rounded-md"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group} className="space-y-1">
            <p className="px-3 text-[11px] font-medium text-[#64748B] dark:text-slate-400 mb-1.5">
              {group}
            </p>
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    navigate(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#EEF4FD] dark:bg-[#1454B8]/20 text-[#101D50] dark:text-slate-100'
                      : 'text-[#526074] dark:text-slate-400 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] hover:text-[#101D50] dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#1454B8] dark:text-[#60A5FA]' : 'text-[#64748B] dark:text-slate-500'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Quiet Sidebar Footer Controls */}
      <div className="border-t border-[#E2E8F0] dark:border-[#23304F] p-3 space-y-2 shrink-0">
        {adminActor ? (
          <div className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-[#F6F8FC] dark:bg-[#17213F] text-xs">
            <div className="min-w-0">
              <p className="font-medium text-[#101D50] dark:text-slate-100 truncate">{adminActor}</p>
              <p className="text-[11px] text-[#15803D] dark:text-[#4ADE80]">Admin unlocked</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1.5 text-[#526074] hover:text-[#B91C1C] dark:text-slate-400 dark:hover:text-[#F87171] transition-colors rounded-md"
              title="Sign out admin session"
              aria-label="Sign out admin session"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <AloButton
            variant="outline"
            size="sm"
            onClick={() => setAuthModalOpen(true)}
            className="w-full"
          >
            <Lock className="h-3.5 w-3.5" />
            Unlock Admin Access
          </AloButton>
        )}
        <div className="flex items-center justify-between px-2.5 pt-1 text-[11px] text-[#526074] dark:text-slate-400">
          <span className="font-mono truncate">api.alolabs.net</span>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="p-1.5 rounded-md hover:bg-[#EDF1F8] dark:hover:bg-[#17213F] text-[#283556] dark:text-slate-300 transition-colors"
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={dark ? 'Light mode' : 'Dark mode'}
          >
            {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </>
  );

  const headerContent = (
    <>
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="lg:hidden p-1.5 -ml-1.5 rounded-md text-[#283556] dark:text-slate-300 hover:bg-[#EDF1F8] dark:hover:bg-[#17213F]"
          aria-label="Open navigation"
        >
          <Menu className="h-4 w-4" />
        </button>
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-[#526074] dark:text-slate-400 whitespace-nowrap truncate">
          <span>ALO Labs</span>
          <span aria-hidden="true">/</span>
          <span className="font-medium text-[#101D50] dark:text-slate-100">
            {activeNav?.label || 'Overview'}
          </span>
        </nav>
      </div>

      <AloButton
        variant="primary"
        size="sm"
        onClick={() => (section === 'keys' ? navigate('docs') : navigate('keys'))}
      >
        {section === 'keys' ? 'Setup Guide' : 'Manage API Keys'}
      </AloButton>
    </>
  );

  return (
    <>
      <AloDashboardShell
        sidebar={sidebarContent}
        header={headerContent}
        mobileMenuOpen={mobileMenuOpen}
        onCloseMobileMenu={() => setMobileMenuOpen(false)}
      >
        {loading ? (
          <div className="space-y-6">
            <AloSkeleton className="h-16 w-full" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <AloSkeleton key={i} className="h-24 w-full" />
              ))}
            </div>
            <AloSkeleton className="h-64 w-full" />
          </div>
        ) : loadError || !data ? (
          <AloErrorState
            title="Unable to reach ALO AI Gateway backend"
            message={loadError || 'No data returned.'}
            onRetry={() => loadData(true)}
          />
        ) : (
          <Suspense
            fallback={
              <div className="space-y-4">
                <AloSkeleton className="h-12 w-full" />
                <AloSkeleton className="h-56 w-full" />
              </div>
            }
          >
                {section === 'gateway' && (
                  <GatewayDashboard
                    data={data}
                    isAdmin={Boolean(adminActor)}
                    onNavigate={navigate}
                    onRefresh={() => loadData(true)}
                    refreshing={refreshing}
                  />
                )}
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
                    onNavigate={navigate}
                  />
                )}
                {section === 'knowledge' && <IntelligenceDashboard />}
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
                {section === 'playground' && (
                  <PlaygroundView
                    models={data.models}
                    onUpdated={() => loadData(true)}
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
                {section === 'office' && (
                  <VirtualOfficeView
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                  />
                )}
                {section === 'jobs' && (
                  <JobsView
                    isAdmin={Boolean(adminActor)}
                    onRequireAdmin={() => setAuthModalOpen(true)}
                  />
                )}
                {section === 'docs' && <DocsView gatewayUrl={data.gatewayUrl} />}
                {section === 'user' && <UserPortalView data={data} />}
          </Suspense>
        )}
      </AloDashboardShell>

      <AdminAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(actor) => setAdminActor(actor)}
      />
    </>
  );
}
