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
import { AppShell, Button, ErrorBoundary, ErrorState, Skeleton } from '../packages/alo-design-system';
import type { ShellNavGroup } from '../packages/alo-design-system';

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
  // Every nav group is rendered, including "Surfaces" (real media and integration views).
  const groupOrder = ['Control Plane', 'Operations', 'Surfaces', 'Views'];
  const shellGroups: ShellNavGroup[] = groupOrder.map((label) => ({
    label,
    items: NAV_ITEMS.filter((item) => item.group === label).map((item) => ({
      id: item.id,
      label: item.label,
      icon: item.icon,
    })),
  }));

  return (
    <>
      <AppShell
        brandKicker="ALO Labs"
        brandName="ALO AI Gateway"
        groups={shellGroups}
        activeId={section}
        onNavigate={(id) => navigate(id as NavSection)}
        mobileNavOpen={mobileMenuOpen}
        setMobileNavOpen={setMobileMenuOpen}
        topbarTitle={
          <>
            <span>ALO Labs</span>
            <span aria-hidden="true"> / </span>
            <span className="font-medium text-foreground">{activeNav?.label || 'Overview'}</span>
          </>
        }
        topbarAction={
          <Button variant="primary" onClick={() => (section === 'keys' ? navigate('docs') : navigate('keys'))}>
            {section === 'keys' ? 'Setup Guide' : 'Manage API Keys'}
          </Button>
        }
        footer={
          <>
            {adminActor ? (
              <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-2.5 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{adminActor}</p>
                  <p className="type-caption text-success">Admin unlocked</p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-md p-1.5 text-muted transition-colors hover:text-error"
                  title="Sign out admin session"
                  aria-label="Sign out admin session"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-line-strong px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle max-sm:min-h-11"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden />
                Unlock Admin Access
              </button>
            )}
            <div className="type-caption flex items-center justify-between px-2.5 pt-1 text-muted">
              <span className="font-mono truncate">ai.alolabs.net</span>
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-subtle hover:text-foreground max-sm:min-h-11 max-sm:min-w-11"
                aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={dark ? 'Light mode' : 'Dark mode'}
              >
                {dark ? <Sun className="h-3.5 w-3.5" aria-hidden /> : <Moon className="h-3.5 w-3.5" aria-hidden />}
              </button>
            </div>
          </>
        }
      >
          <div className="mx-auto w-full max-w-[1320px]">
            {loading ? (
              <Skeleton rows={3} label="Loading gateway overview" />
            ) : loadError || !data ? (
              <ErrorState
                title="Unable to reach ALO AI Gateway backend"
                message={loadError || 'No data returned.'}
                onRetry={() => loadData(true)}
              />
            ) : (
              <ErrorBoundary key={section} region={activeNav?.label ?? 'page'}>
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
              </ErrorBoundary>
            )}
          </div>
      </AppShell>

      <AdminAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(actor) => setAdminActor(actor)}
      />
    </>
  );
}
