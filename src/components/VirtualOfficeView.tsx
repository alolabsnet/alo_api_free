import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  Check,
  Compass,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FlaskConical,
  Layers,
  Lock,
  Play,
  Plus,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { apiFetch } from '../api';
import { AiEosBlueprintPanel } from './AiEosBlueprintPanel';
import { SelfEvolutionPanel } from './SelfEvolutionPanel';

type SectorId =
  | 'free_ai'
  | 'free_coding'
  | 'free_email'
  | 'free_sms'
  | 'voice_media'
  | 'local_selfhosted';

type QuotaCycle = 'daily' | 'weekly' | 'monthly' | 'unlimited_local';
type SlotUnit = 'tokens' | 'requests' | 'emails' | 'sms' | 'minutes';
type OfficeTab = 'loops' | 'ledger' | 'workforce' | 'sectors_az' | 'security' | 'roadmap' | 'blueprint' | 'evolution';

interface SectorSlotItem {
  id: string;
  publicMaskId: string;
  sector: SectorId;
  label: string;
  cycle: QuotaCycle;
  unit: SlotUnit;
  allowanceLimit: number;
  usedAmount: number;
  remainingAmount: number | null;
  usagePct: number;
  resetAt: string | null;
  priority: number;
  requiresKey: boolean;
  hasKey: boolean;
  enabled: boolean;
  status: 'ACTIVE' | 'LOW' | 'EXHAUSTED' | 'NEEDS_KEY' | 'OFFLINE';
  notes: string;
}

interface SectorView {
  id: SectorId;
  title: string;
  publicAlias: string;
  description: string;
  activeSlotId: string | null;
  activeSlotLabel: string | null;
  nextFailoverLabel: string | null;
  totalSlots: number;
  readySlots: number;
  exhaustedSlots: number;
  needsKeySlots: number;
  slots: SectorSlotItem[];
}

interface VirtualOfficePayload {
  brandDomain: string;
  brandShieldEnabled: boolean;
  lastQuotaTickAt: string | null;
  lastOssScanAt: string | null;
  independence: {
    localRequests: number;
    externalRequests: number;
    localSharePct: number;
    readyLocalSlots: number;
    recordedTrainingMetadataCount: number;
    honestNote: string;
  };
  agents: Array<{
    id: string;
    role: string;
    desk: string;
    status: 'active' | 'idle' | 'needs_attention';
    summary: string;
  }>;
  sectors: SectorView[];
  recentEvents: Array<{
    id: string;
    timestamp: string;
    sector: SectorId;
    action: string;
    detail: string;
  }>;
  ossRadar: Array<{
    fullName: string;
    url: string;
    description: string;
    stars: number;
    language: string;
    createdAt: string;
    suggestedSector: string;
  }>;
}

interface EcosystemOsPayload {
  featureEnabled: boolean;
  canonicalApi: string;
  harvestLoop: {
    running: boolean;
    phase: 'idle' | 'resetting_quotas' | 'syncing_endpoints' | 'probing_endpoints' | 'selecting_failover' | 'completed';
    currentProvider: string | null;
    currentEmployee: string | null;
    probedCount: number;
    totalTargets: number;
    percentComplete: number;
    startedAt: string | null;
    tickCount: number;
    lastHarvestAt: string | null;
    noAuthReadyPresets: number;
    totalPresets: number;
    activeStrategy: string;
    activePrimaryId: string | null;
    activePrimaryName: string | null;
    failoverCount: number;
    activityFeed: Array<{
      id: string;
      timestamp: string;
      agent: string;
      kind: 'harvest' | 'health_check' | 'rotation' | 'quota_reset' | 'security' | 'task';
      status: 'ok' | 'warning' | 'error';
      message: string;
    }>;
    endpoints: Array<{
      providerId: string;
      providerName: string;
      endpointHost: string;
      accessClass: string;
      requiresApiKey: boolean;
      hasKey: boolean;
      isLocal: boolean;
      probeState: 'IDLE' | 'PROBING' | 'DONE' | 'SKIPPED';
      status: 'ACTIVE' | 'AUTH_ERROR' | 'RATE_LIMITED' | 'EXHAUSTED' | 'OFFLINE' | 'NEEDS_KEY' | 'UNKNOWN';
      role: 'PRIMARY' | 'FAILOVER_STANDBY' | 'NEEDS_KEY' | 'BLOCKED_AUTH' | 'COOLDOWN' | 'OFFLINE';
      httpStatus: number | null;
      latencyMs: number | null;
      cooldownUntil: string | null;
      checkedAt: string | null;
      message: string;
    }>;
    failoverHistory: Array<{
      id: string;
      timestamp: string;
      fromProviderId: string | null;
      fromProviderName: string | null;
      toProviderId: string | null;
      toProviderName: string | null;
      strategy: string;
      triggerStatus: number | null;
      reason: string;
    }>;
  };
  sectorsAZ: Array<{
    code: string;
    name: string;
    resourceCount: number;
    approvedCount: number;
    needsReviewCount: number;
    defaultQuotaPolicy: 'UNKNOWN';
  }>;
  workforce: {
    totalEmployees: number;
    departmentCount: number;
    maxConcurrency: number;
    departments: Array<{
      id: string;
      name: string;
      headcount: number;
      employeeRange: string;
      modelPreference: string;
      scope: string;
      activeTasks: number;
      queuedTasks: number;
      completedTasks: number;
    }>;
    recentTasks: Array<{
      id: string;
      departmentId: string;
      assignedEmployeeId: string;
      title: string;
      priority: 'low' | 'normal' | 'high' | 'critical';
      requiresApproval: boolean;
      status: 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'rejected';
      createdAt: string;
    }>;
  };
  quotaLedger: {
    accounts: Array<{
      id: string;
      providerId: string;
      accountLabel: string;
      credentialReference: string;
      accountType: string;
      status: 'ACTIVE' | 'AUTH_ERROR' | 'RATE_LIMITED' | 'EXHAUSTED' | 'OFFLINE' | 'NEEDS_KEY';
      priority: number;
      weight: number;
      costPerUnitUsd: number | null;
      latencyMs: number | null;
      qualityScore: number;
      cooldownUntil: string | null;
      verifiedAt: string | null;
    }>;
    buckets: Array<{
      id: string;
      providerAccountId: string;
      resourceType: string;
      limit: number | null;
      used: number;
      reserved: number;
      remaining: number | null;
      windowType: string;
      resetAt: string | null;
      confidence: 'authoritative' | 'estimated' | 'UNKNOWN';
    }>;
    usageEvents: Array<{
      id: string;
      accountId: string;
      operation: string;
      unitsRequested: number;
      unitsConsumed: number;
      status: string;
      reason: string;
      timestamp: string;
    }>;
    summary: {
      totalAccounts: number;
      activeAccounts: number;
      authErrorAccounts: number;
      rateLimitedAccounts: number;
      needsKeyAccounts: number;
      unknownLimitBuckets: number;
    };
  };
  securityPosture: Array<{
    id: string;
    domain: string;
    title: string;
    status: 'PASS' | 'WARN' | 'ACTION_REQUIRED';
    evidence: string;
  }>;
  independenceRoadmap: Array<{
    phase: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
    title: string;
    status: 'IMPLEMENTED' | 'READY_WHEN_LOCAL_ONLINE' | 'PLANNED';
    note: string;
  }>;
}

interface VirtualOfficeViewProps {
  isAdmin: boolean;
  onRequireAdmin: () => void;
}

function slotBadge(status: SectorSlotItem['status']) {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (status === 'LOW') return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
  if (status === 'EXHAUSTED') return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300';
  if (status === 'NEEDS_KEY') return 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]';
  return 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300';
}

function ledgerStatusBadge(status: EcosystemOsPayload['quotaLedger']['accounts'][number]['status']) {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (status === 'RATE_LIMITED') return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
  if (status === 'AUTH_ERROR' || status === 'EXHAUSTED') return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300';
  if (status === 'NEEDS_KEY') return 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]';
  return 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300';
}

function postureBadge(status: 'PASS' | 'WARN' | 'ACTION_REQUIRED') {
  if (status === 'PASS') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (status === 'WARN') return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
  return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300';
}

function phaseBadge(status: 'IMPLEMENTED' | 'READY_WHEN_LOCAL_ONLINE' | 'PLANNED') {
  if (status === 'IMPLEMENTED') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (status === 'READY_WHEN_LOCAL_ONLINE') return 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]';
  return 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300';
}

function formatCycleLabel(cycle: QuotaCycle): string {
  if (cycle === 'unlimited_local') return 'Unlimited Local';
  return cycle.charAt(0).toUpperCase() + cycle.slice(1);
}

const TABS: Array<{ id: OfficeTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'loops', label: 'Sector Loops & Harvest', icon: Activity },
  { id: 'ledger', label: 'Quota Ledger', icon: Database },
  { id: 'workforce', label: '2,000 AI Employees', icon: Users },
  { id: 'sectors_az', label: '26 Sectors (A–Z)', icon: Layers },
  { id: 'security', label: 'Security Posture', icon: ShieldCheck },
  { id: 'roadmap', label: 'Independence Roadmap', icon: TrendingUp },
  { id: 'blueprint', label: 'AI-EOS Blueprint', icon: Compass },
  { id: 'evolution', label: 'Evolution Lab', icon: FlaskConical },
];

export function VirtualOfficeView({ isAdmin, onRequireAdmin }: VirtualOfficeViewProps) {
  const [activeTab, setActiveTab] = useState<OfficeTab>('loops');
  const [data, setData] = useState<VirtualOfficePayload | null>(null);
  const [ecoData, setEcoData] = useState<EcosystemOsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [ticking, setTicking] = useState(false);
  const [harvesting, setHarvesting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [togglingShield, setTogglingShield] = useState(false);
  const [livePoll, setLivePoll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newSlot, setNewSlot] = useState({
    sector: 'free_ai' as SectorId,
    label: '',
    cycle: 'weekly' as QuotaCycle,
    unit: 'tokens' as SlotUnit,
    allowanceLimit: 500000,
    priority: 10,
    requiresKey: true,
    hasKey: false,
    notes: '',
  });
  const [taskForm, setTaskForm] = useState({
    departmentId: 'dept_discovery',
    title: '',
    priority: 'normal' as 'low' | 'normal' | 'high' | 'critical',
    requiresApproval: false,
  });
  const [dispatchingTask, setDispatchingTask] = useState(false);
  const [reserveTesting, setReserveTesting] = useState(false);
  const [rotationStrategy, setRotationStrategy] = useState('free_first');
  const [evaluatingFailover, setEvaluatingFailover] = useState(false);
  const [endpointFilter, setEndpointFilter] = useState<'all' | 'active' | 'issues' | 'needs_key'>('all');
  const [failoverResult, setFailoverResult] = useState<{
    strategy: string;
    selected: { label: string; accountType: string; latencyMs: number | null } | null;
    rejected: Array<{ label: string; reason: string }>;
  } | null>(null);

  const loadOffice = useCallback(async (silent = false) => {
    if (!isAdmin) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [officeRes, ecoRes] = await Promise.allSettled([
        apiFetch<VirtualOfficePayload>('/admin/virtual-office/status', { requireAdmin: true }),
        apiFetch<EcosystemOsPayload>('/admin/ecosystem-os/status', { requireAdmin: true }),
      ]);
      if (officeRes.status === 'fulfilled') {
        setData(officeRes.value);
      } else if (!silent) {
        setError((officeRes.reason as Error)?.message || 'Failed to load Virtual Office status.');
      }
      if (ecoRes.status === 'fulfilled') {
        setEcoData(ecoRes.value);
        setRotationStrategy(ecoRes.value.harvestLoop.activeStrategy || 'free_first');
        setHarvesting(ecoRes.value.harvestLoop.running);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadOffice();
  }, [loadOffice]);

  const isLoopRunning = Boolean(ecoData?.harvestLoop.running);

  useEffect(() => {
    if (!isAdmin) return;
    if (!livePoll && !isLoopRunning) return;
    const intervalMs = isLoopRunning ? 2_500 : 15_000;
    const timer = window.setInterval(() => {
      void loadOffice(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isAdmin, livePoll, isLoopRunning, loadOffice]);

  async function handleHarvestTick() {
    setHarvesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        started?: boolean;
        status: EcosystemOsPayload;
      }>('/admin/ecosystem-os/harvest-tick', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({ strategy: rotationStrategy, async: true }),
      });
      setEcoData({
        ...res.status,
        harvestLoop: { ...res.status.harvestLoop, running: true },
      });
      setLivePoll(true);
      setNotice(`Live probe & failover sweep started across discovered endpoints using "${rotationStrategy}" rotation.`);
      window.setTimeout(() => void loadOffice(true), 800);
    } catch (err) {
      setError((err as Error).message);
      setHarvesting(false);
    }
  }

  async function handleEvaluateFailover() {
    setEvaluatingFailover(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        selection: {
          strategy: string;
          selected: { label: string; accountType: string; latencyMs: number | null } | null;
          rejected: Array<{ label: string; reason: string }>;
        };
        status: EcosystemOsPayload;
      }>('/admin/ecosystem-os/failover-select', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({ strategy: rotationStrategy, resourceType: 'requests' }),
      });
      setEcoData(res.status);
      setFailoverResult(res.selection);
      setNotice(
        res.selection.selected
          ? `Active failover route (${res.selection.strategy}): ${res.selection.selected.label}.`
          : 'No healthy endpoint is currently eligible for failover.'
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEvaluatingFailover(false);
    }
  }

  async function handleQuotaTick() {
    setTicking(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: VirtualOfficePayload }>('/admin/virtual-office/tick', {
        method: 'POST',
        requireAdmin: true,
      });
      setData(res.status);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTicking(false);
    }
  }

  async function handleToggleShield() {
    if (!data) return;
    setTogglingShield(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: VirtualOfficePayload }>('/admin/virtual-office/shield', {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ enabled: !data.brandShieldEnabled }),
      });
      setData(res.status);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTogglingShield(false);
    }
  }

  async function handleScanOss() {
    setScanning(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: VirtualOfficePayload; error?: string }>(
        '/admin/virtual-office/oss-radar/scan',
        { method: 'POST', requireAdmin: true }
      );
      setData(res.status);
      if (res.error) setError(res.error);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScanning(false);
    }
  }

  async function handleLogUsage(slot: SectorSlotItem, amount: number) {
    setError(null);
    try {
      const res = await apiFetch<{ status: VirtualOfficePayload }>(
        `/admin/virtual-office/slots/${encodeURIComponent(slot.id)}/usage`,
        {
          method: 'POST',
          requireAdmin: true,
          body: JSON.stringify({ amount }),
        }
      );
      setData(res.status);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAddSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!newSlot.label.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ status: VirtualOfficePayload }>('/admin/virtual-office/slots', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify(newSlot),
      });
      setData(res.status);
      setShowAddForm(false);
      setNewSlot({
        sector: 'free_ai',
        label: '',
        cycle: 'weekly',
        unit: 'tokens',
        allowanceLimit: 500000,
        priority: 10,
        requiresKey: true,
        hasKey: false,
        notes: '',
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDispatchTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskForm.title.trim()) return;
    setDispatchingTask(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        task: { id: string; assignedEmployeeId: string; status: string };
        status: EcosystemOsPayload;
      }>('/admin/ecosystem-os/tasks', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify(taskForm),
      });
      setEcoData(res.status);
      setNotice(`Dispatched ${res.task.id} to ${res.task.assignedEmployeeId} (${res.task.status}).`);
      setTaskForm((prev) => ({ ...prev, title: '' }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDispatchingTask(false);
    }
  }

  async function handleReserveTest(accountId: string, resourceType: string) {
    setReserveTesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        reason?: string;
        reservationId?: string;
        snapshot: EcosystemOsPayload['quotaLedger'];
      }>('/admin/quota-ledger/reserve-test', {
        method: 'POST',
        requireAdmin: true,
        body: JSON.stringify({ accountId, resourceType, units: 1 }),
      });
      setEcoData((prev) => (prev ? { ...prev, quotaLedger: res.snapshot } : prev));
      setNotice(
        res.ok
          ? `Dry-run reservation ${res.reservationId} succeeded and was released immediately (zero quota spent).`
          : `Dry-run reservation blocked honestly: ${res.reason}`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReserveTesting(false);
    }
  }

  const [probingProviderId, setProbingProviderId] = useState<string | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  async function handleProbeSingleEndpoint(providerId: string) {
    setProbingProviderId(providerId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        endpoint: { providerName: string; status: string; httpStatus: number | null; latencyMs: number | null; message: string };
        status: EcosystemOsPayload;
      }>(`/admin/ecosystem-os/endpoints/${encodeURIComponent(providerId)}/probe`, {
        method: 'POST',
        requireAdmin: true,
      });
      setEcoData(res.status);
      setNotice(
        `Probed ${res.endpoint.providerName}: ${res.endpoint.status}${res.endpoint.httpStatus != null ? ` (HTTP ${res.endpoint.httpStatus}` : ''}${res.endpoint.latencyMs != null ? `, ${res.endpoint.latencyMs}ms)` : res.endpoint.httpStatus != null ? ')' : ''} — ${res.endpoint.message}`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProbingProviderId(null);
    }
  }

  async function handleTaskAction(taskId: string, action: 'approve' | 'reject' | 'complete') {
    setUpdatingTaskId(taskId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        task: { id: string; status: string; assignedEmployeeId: string };
        promotedTask: { id: string; title: string } | null;
        status: EcosystemOsPayload;
      }>(`/admin/ecosystem-os/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        requireAdmin: true,
        body: JSON.stringify({ action }),
      });
      setEcoData(res.status);
      setNotice(
        `Task ${res.task.id} updated to ${res.task.status}.${res.promotedTask ? ` Auto-promoted queued task "${res.promotedTask.title}".` : ''}`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUpdatingTaskId(null);
    }
  }

  function handleCopyEndpoint() {
    void navigator.clipboard?.writeText('https://api.alolabs.net/v1');
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  }

  if (!isAdmin) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3.5">
          <div className="h-12 w-12 rounded-full bg-white ring-2 ring-[#F4510B]/40 overflow-hidden shrink-0 shadow-sm">
            <img
              src="/assets/aistudio/ChatGPT_Image_Jun_25__2026__11_52_31_AM_5314eee7.png"
              alt="ALO Labs AgentOS logo"
              className="h-full w-full object-cover scale-[1.04]"
            />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
              Virtual Office & Autonomous Ecosystem
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Live agent activity loops, automated free API token harvesting, quota ledger, 2,000 AI employees, and 26 resource sectors behind <code className="font-mono">api.alolabs.net/v1</code>.
            </p>
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-8 text-center space-y-4">
          <Lock className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Unlock admin access to monitor live agent loops, token rotation health checks, quota ledger accounts, and the 2,000-employee workforce.
          </p>
          <button
            type="button"
            onClick={onRequireAdmin}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] transition-colors"
          >
            Unlock Admin Access
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="h-14 w-14 rounded-full bg-white ring-2 ring-[#F4510B]/40 overflow-hidden shrink-0 shadow-sm">
            <img
              src="/assets/aistudio/ChatGPT_Image_Jun_25__2026__11_52_31_AM_5314eee7.png"
              alt="ALO Labs AgentOS logo"
              className="h-full w-full object-cover scale-[1.04]"
            />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100 flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[#F4510B]" />
              Virtual Office & Autonomous Loops
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Unified gateway <code className="font-mono text-[#1454B8] dark:text-[#93C5FD]">https://api.alolabs.net/v1</code> with live agent health-checks, automated quota rotation, 26 A–Z sectors, and 2,000 AI employees.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLivePoll((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              livePoll
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${livePoll ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            {livePoll ? 'Live Poll ON (15s)' : 'Live Poll OFF'}
          </button>
          <button
            type="button"
            onClick={() => void handleHarvestTick()}
            disabled={harvesting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1454B8] text-white hover:bg-[#104396] disabled:opacity-50"
          >
            <Play className={`h-3.5 w-3.5 ${harvesting ? 'animate-pulse' : ''}`} />
            {harvesting ? 'Probing…' : 'Run Harvest & Health Check'}
          </button>
          <button
            type="button"
            onClick={() => void handleQuotaTick()}
            disabled={ticking}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#F4510B] text-white hover:bg-[#D94507] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${ticking ? 'animate-spin' : ''}`} />
            {ticking ? 'Checking…' : 'Check & Reset Quotas'}
          </button>
          <button
            type="button"
            onClick={() => void loadOffice()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Live Token Harvesting & Loop Status Strip */}
      {ecoData && (
        <div className="rounded-xl border border-[#1454B8]/25 bg-white dark:bg-[#111830] p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Harvest Loop
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-[#101D50] dark:text-slate-100 flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${ecoData.harvestLoop.running ? 'bg-[#F4510B] animate-pulse' : 'bg-emerald-500'}`} />
              Cycle #{ecoData.harvestLoop.tickCount}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Last Harvest
            </div>
            <div className="mt-1 text-xs font-mono text-slate-700 dark:text-slate-200">
              {ecoData.harvestLoop.lastHarvestAt
                ? new Date(ecoData.harvestLoop.lastHarvestAt).toLocaleTimeString()
                : 'Not run yet'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              No-Auth Ready / Presets
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-[#1454B8] dark:text-[#93C5FD]">
              {ecoData.harvestLoop.noAuthReadyPresets} / {ecoData.harvestLoop.totalPresets}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Ledger Accounts
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-[#101D50] dark:text-slate-100">
              {ecoData.quotaLedger.summary.activeAccounts} active
              {ecoData.quotaLedger.summary.authErrorAccounts > 0 && (
                <span className="ml-1.5 text-[11px] text-red-600 dark:text-red-400">
                  ({ecoData.quotaLedger.summary.authErrorAccounts} auth err)
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              AI Workforce
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-[#101D50] dark:text-slate-100">
              {ecoData.workforce.totalEmployees.toLocaleString()} ({ecoData.workforce.departmentCount} depts)
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Unknown Quota Buckets
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-amber-600 dark:text-amber-400">
              {ecoData.quotaLedger.summary.unknownLimitBuckets} UNKNOWN
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Tab Navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] dark:border-[#23304F] pb-2">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                active
                  ? 'bg-[#101D50] text-white dark:bg-[#1454B8]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Sector Loops & Live Harvest */}
      {activeTab === 'loops' && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Sector Slot
            </button>
          </div>

          {showAddForm && (
            <form
              onSubmit={(e) => void handleAddSlot(e)}
              className="rounded-xl border border-[#1454B8]/30 bg-white dark:bg-[#111830] p-5 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs"
            >
              <select
                value={newSlot.sector}
                onChange={(e) => setNewSlot({ ...newSlot, sector: e.target.value as SectorId })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              >
                <option value="free_ai">Free AI Inference</option>
                <option value="free_coding">Free Coding Agents</option>
                <option value="free_email">Free Email Sector</option>
                <option value="free_sms">Free SMS Sector</option>
                <option value="voice_media">Voice & Media</option>
                <option value="local_selfhosted">Local / Self-Hosted</option>
              </select>
              <input
                type="text"
                required
                placeholder="Provider / slot name"
                value={newSlot.label}
                onChange={(e) => setNewSlot({ ...newSlot, label: e.target.value })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              />
              <select
                value={newSlot.cycle}
                onChange={(e) => setNewSlot({ ...newSlot, cycle: e.target.value as QuotaCycle })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              >
                <option value="daily">Daily Reset</option>
                <option value="weekly">Weekly Reset</option>
                <option value="monthly">Monthly Reset</option>
                <option value="unlimited_local">Unlimited Local</option>
              </select>
              <select
                value={newSlot.unit}
                onChange={(e) => setNewSlot({ ...newSlot, unit: e.target.value as SlotUnit })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              >
                <option value="tokens">Tokens</option>
                <option value="requests">Requests</option>
                <option value="emails">Emails</option>
                <option value="sms">SMS</option>
                <option value="minutes">Minutes</option>
              </select>
              <input
                type="number"
                min={0}
                placeholder="Quota limit"
                value={newSlot.allowanceLimit}
                onChange={(e) => setNewSlot({ ...newSlot, allowanceLimit: Number(e.target.value) })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              />
              <input
                type="number"
                min={1}
                max={100}
                placeholder="Priority (1 = first)"
                value={newSlot.priority}
                onChange={(e) => setNewSlot({ ...newSlot, priority: Number(e.target.value) })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              />
              <label className="inline-flex items-center gap-2 px-2">
                <input
                  type="checkbox"
                  checked={newSlot.requiresKey}
                  onChange={(e) => setNewSlot({ ...newSlot, requiresKey: e.target.checked })}
                />
                <span>Requires API key</span>
              </label>
              <button
                type="submit"
                className="rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white font-medium px-4 py-2 hover:bg-[#17286A]"
              >
                Save Slot
              </button>
            </form>
          )}

          {/* Real-Time Autonomous Loop Progress & Failover Control */}
          {ecoData && (
            <div className="rounded-xl border border-[#1454B8]/25 bg-white dark:bg-[#111830] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-2">
                    <Activity className={`h-4 w-4 text-[#F4510B] ${ecoData.harvestLoop.running ? 'animate-pulse' : ''}`} />
                    Real-Time Agent Loop &amp; Auto-Failover Monitor
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {ecoData.harvestLoop.running
                      ? `Phase: ${ecoData.harvestLoop.phase.replace(/_/g, ' ')} · Agent: ${ecoData.harvestLoop.currentEmployee || 'coordinator'}${ecoData.harvestLoop.currentProvider ? ` · Probing ${ecoData.harvestLoop.currentProvider}` : ''}`
                      : `Active Primary: ${ecoData.harvestLoop.activePrimaryName || 'Run health check or evaluate failover'} · ${ecoData.harvestLoop.endpoints.length} discovered endpoint(s) tracked`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={rotationStrategy}
                    onChange={(e) => setRotationStrategy(e.target.value)}
                    className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-2.5 py-1.5 text-xs"
                  >
                    <option value="free_first">Free First</option>
                    <option value="local_first">Local First</option>
                    <option value="priority">Priority</option>
                    <option value="latency">Lowest Latency</option>
                    <option value="least_used">Least Used</option>
                    <option value="round_robin">Round Robin</option>
                    <option value="health">Health First</option>
                    <option value="quality">Highest Quality</option>
                    <option value="lowest_cost">Lowest Cost</option>
                    <option value="weighted">Weighted</option>
                  </select>
                  <button
                    type="button"
                    disabled={evaluatingFailover}
                    onClick={() => void handleEvaluateFailover()}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#1454B8]/40 text-[#1454B8] dark:text-[#93C5FD] hover:bg-[#EEF4FD] dark:hover:bg-[#1454B8]/20 disabled:opacity-50"
                  >
                    {evaluatingFailover ? 'Evaluating…' : 'Evaluate Failover'}
                  </button>
                </div>
              </div>

              {/* Live Progress Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  <span>
                    {ecoData.harvestLoop.running ? 'LIVE SWEEP IN PROGRESS' : ecoData.harvestLoop.phase === 'completed' ? 'LAST SWEEP COMPLETE' : 'READY'}
                    {' · '}
                    {ecoData.harvestLoop.probedCount} / {ecoData.harvestLoop.totalTargets} probeable endpoint(s)
                  </span>
                  <span>{ecoData.harvestLoop.percentComplete}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-[#17213F] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${ecoData.harvestLoop.running ? 'bg-[#F4510B]' : 'bg-[#1454B8]'}`}
                    style={{ width: `${ecoData.harvestLoop.percentComplete}%` }}
                  />
                </div>
              </div>

              {failoverResult && (
                <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/60 px-3.5 py-2.5 text-xs space-y-1">
                  <div>
                    <strong>Selected ({failoverResult.strategy}):</strong>{' '}
                    <span className="font-mono text-[#1454B8] dark:text-[#93C5FD]">
                      {failoverResult.selected ? `${failoverResult.selected.label} (${failoverResult.selected.accountType}${failoverResult.selected.latencyMs != null ? `, ${failoverResult.selected.latencyMs}ms` : ''})` : 'None eligible'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Skipped {failoverResult.rejected.length} endpoint(s) (missing keys, 401/403 auth errors, 429 cooldowns, or offline).
                  </div>
                </div>
              )}

              {/* Discovered Endpoint Health & Failover Matrix */}
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#101D50] dark:text-slate-100">
                    Discovered Provider Endpoints ({ecoData.harvestLoop.endpoints.length})
                  </span>
                  <div className="flex flex-wrap gap-1 text-[11px]">
                    {(
                      [
                        ['all', 'All'],
                        ['active', 'Healthy'],
                        ['issues', 'Offline / Cooldown'],
                        ['needs_key', 'Needs Key'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEndpointFilter(id)}
                        className={`px-2 py-0.5 rounded font-medium ${
                          endpointFilter === id
                            ? 'bg-[#101D50] text-white dark:bg-[#1454B8]'
                            : 'bg-[#F6F8FC] text-slate-600 dark:bg-[#17213F] dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-[#23304F] max-h-80 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/80 text-slate-500 dark:text-slate-400 text-left sticky top-0">
                      <tr>
                        <th className="px-3 py-2 font-medium">Provider / Host</th>
                        <th className="px-3 py-2 font-medium">Class</th>
                        <th className="px-3 py-2 font-medium">Role</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">HTTP / Latency</th>
                        <th className="px-3 py-2 font-medium">Detail</th>
                        <th className="px-3 py-2 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                      {ecoData.harvestLoop.endpoints
                        .filter((ep) => {
                          if (endpointFilter === 'active') return ep.status === 'ACTIVE';
                          if (endpointFilter === 'needs_key') return ep.status === 'NEEDS_KEY';
                          if (endpointFilter === 'issues') return ep.status === 'OFFLINE' || ep.status === 'AUTH_ERROR' || ep.status === 'RATE_LIMITED' || ep.status === 'EXHAUSTED';
                          return true;
                        })
                        .map((ep) => (
                          <tr key={ep.providerId} className={ep.probeState === 'PROBING' ? 'bg-[#EEF4FD]/60 dark:bg-[#1454B8]/10' : ''}>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="font-medium text-[#101D50] dark:text-slate-100">{ep.providerName}</div>
                              <div className="font-mono text-[10px] text-slate-500">{ep.endpointHost}</div>
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px]">{ep.accessClass}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                                  ep.role === 'PRIMARY'
                                    ? 'bg-[#F4510B]/15 text-[#C23E06] dark:bg-[#F4510B]/25 dark:text-[#FDBA74]'
                                    : ep.role === 'FAILOVER_STANDBY'
                                      ? 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]'
                                      : 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-400'
                                }`}
                              >
                                {ep.role}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                                  ep.probeState === 'PROBING'
                                    ? 'bg-[#EEF4FD] text-[#1454B8]'
                                    : ep.status === 'ACTIVE'
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : ep.status === 'RATE_LIMITED'
                                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                        : ep.status === 'AUTH_ERROR' || ep.status === 'EXHAUSTED'
                                          ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                          : ep.status === 'NEEDS_KEY'
                                            ? 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]'
                                            : 'bg-slate-100 text-slate-600 dark:bg-[#17213F] dark:text-slate-300'
                                }`}
                              >
                                {ep.probeState === 'PROBING' ? 'PROBING…' : ep.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                              {ep.httpStatus != null ? `HTTP ${ep.httpStatus}` : '—'}
                              {ep.latencyMs != null ? ` · ${ep.latencyMs}ms` : ''}
                            </td>
                            <td className="px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 max-w-xs truncate" title={ep.message}>
                              {ep.message}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={probingProviderId === ep.providerId || ep.status === 'NEEDS_KEY'}
                                onClick={() => void handleProbeSingleEndpoint(ep.providerId)}
                                className="px-2 py-0.5 text-[10px] font-medium rounded border border-[#E2E8F0] dark:border-[#33446D] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-40"
                              >
                                {probingProviderId === ep.providerId ? 'Probing…' : 'Probe'}
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Failover Transitions */}
              {ecoData.harvestLoop.failoverHistory.length > 0 && (
                <div className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#F6F8FC] dark:bg-[#17213F]/50 text-[11px] font-semibold text-[#101D50] dark:text-slate-100">
                    Automatic Failover History ({ecoData.harvestLoop.failoverHistory.length})
                  </div>
                  <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] max-h-40 overflow-y-auto text-[11px]">
                    {ecoData.harvestLoop.failoverHistory.map((fo) => (
                      <div key={fo.id} className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          <span className="font-mono text-[#1454B8] dark:text-[#93C5FD]">
                            {fo.fromProviderName || 'None'} → {fo.toProviderName || 'No healthy target'}
                          </span>
                          {' · '}
                          {fo.reason}
                        </span>
                        <span className="font-mono text-slate-500 whitespace-nowrap">
                          {new Date(fo.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live Harvest Activity Feed */}
          {ecoData && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#F4510B]" />
                  Live Agent Activity & Token Harvesting Feed
                </h2>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {ecoData.harvestLoop.activityFeed.length} event(s)
                </span>
              </div>
              {ecoData.harvestLoop.activityFeed.length === 0 ? (
                <div className="px-5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No harvest events recorded yet. Click <strong>Run Harvest &amp; Health Check</strong> to probe all reachable endpoints live.
                </div>
              ) : (
                <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] max-h-64 overflow-y-auto text-xs">
                  {ecoData.harvestLoop.activityFeed.map((item) => (
                    <div key={item.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            item.status === 'ok'
                              ? 'bg-emerald-500'
                              : item.status === 'warning'
                                ? 'bg-amber-500'
                                : 'bg-red-500'
                          }`}
                        />
                        <span className="font-mono text-[11px] text-[#1454B8] dark:text-[#93C5FD] whitespace-nowrap">
                          [{item.agent}]
                        </span>
                        <span className="text-slate-700 dark:text-slate-200">{item.message}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {data && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {data.brandShieldEnabled ? (
                        <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                      )}
                      <div>
                        <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                          Single-Brand API Shield ({data.brandDomain})
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Other apps only see <code className="font-mono">alolabs</code> — upstream provider names and keys stay hidden.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={togglingShield}
                      onClick={() => void handleToggleShield()}
                      className={`px-3 py-1 text-xs font-medium rounded-md border shrink-0 ${
                        data.brandShieldEnabled
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                      }`}
                    >
                      {data.brandShieldEnabled ? 'Shield ON' : 'Shield OFF'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 px-3 py-2 text-xs font-mono">
                    <span className="text-[#101D50] dark:text-slate-200">Base URL: https://api.alolabs.net/v1</span>
                    <button
                      type="button"
                      onClick={handleCopyEndpoint}
                      className="inline-flex items-center gap-1 text-[#1454B8] dark:text-[#93C5FD] hover:underline"
                    >
                      {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedUrl ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Cpu className="h-5 w-5 text-[#1454B8] dark:text-[#93C5FD]" />
                      <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                        Self-Hosted Independence Tracker
                      </h2>
                    </div>
                    <span className="font-mono text-sm font-semibold text-[#101D50] dark:text-slate-100">
                      {data.independence.localSharePct}% local
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-[#17213F] overflow-hidden">
                    <div
                      className="h-full bg-[#1454B8] transition-all"
                      style={{ width: `${data.independence.localSharePct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {data.independence.localRequests} local · {data.independence.externalRequests} external · {data.independence.recordedTrainingMetadataCount} outcome logs. {data.independence.honestNote}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {data.agents.map((ag) => (
                  <div
                    key={ag.id}
                    className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {ag.desk}
                      </span>
                      <span
                        className={`h-2 w-2 rounded-full ${
                          ag.status === 'active'
                            ? 'bg-emerald-500'
                            : ag.status === 'needs_attention'
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                        }`}
                      />
                    </div>
                    <div className="text-xs font-semibold text-[#101D50] dark:text-slate-100">{ag.role}</div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{ag.summary}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {data.sectors.map((sector) => (
                  <div
                    key={sector.id}
                    className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                            {sector.title}
                          </h2>
                          <code className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]">
                            {sector.publicAlias}
                          </code>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{sector.description}</p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {sector.readySlots}/{sector.totalSlots} ready
                      </span>
                    </div>

                    <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap justify-between gap-2">
                      <span>
                        Active: <strong>{sector.activeSlotLabel || 'None ready (add key or start local)'}</strong>
                      </span>
                      {sector.nextFailoverLabel && <span>Next failover: {sector.nextFailoverLabel}</span>}
                    </div>

                    <div className="space-y-2.5">
                      {sector.slots.map((slot) => (
                        <div
                          key={slot.id}
                          className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[#101D50] dark:text-slate-100">
                                #{slot.priority} {slot.label}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                {formatCycleLabel(slot.cycle)} · Mask: {slot.publicMaskId}
                                {slot.resetAt ? ` · Resets ${new Date(slot.resetAt).toLocaleDateString()}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 text-[10px] font-medium rounded ${slotBadge(slot.status)}`}>
                                {slot.status.replace('_', ' ')}
                              </span>
                              {slot.cycle !== 'unlimited_local' && slot.status !== 'NEEDS_KEY' && slot.status !== 'EXHAUSTED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleLogUsage(slot, Math.max(1, Math.round(slot.allowanceLimit * 0.25)))
                                  }
                                  className="px-2 py-0.5 text-[10px] font-medium rounded border border-[#E2E8F0] dark:border-[#33446D] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]"
                                >
                                  +25% Use
                                </button>
                              )}
                            </div>
                          </div>
                          {slot.cycle !== 'unlimited_local' && slot.allowanceLimit > 0 && (
                            <div className="space-y-1">
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#17213F] overflow-hidden">
                                <div
                                  className={`h-full transition-all ${
                                    slot.usagePct >= 100
                                      ? 'bg-red-500'
                                      : slot.usagePct >= 80
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-500'
                                  }`}
                                  style={{ width: `${slot.usagePct}%` }}
                                />
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 flex justify-between">
                                <span>{slot.usedAmount.toLocaleString()} used</span>
                                <span>
                                  {(slot.remainingAmount ?? 0).toLocaleString()} / {slot.allowanceLimit.toLocaleString()} {slot.unit} left
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-2">
                      <Radar className="h-4 w-4 text-[#F4510B]" />
                      Last 90 Days Open-Source Radar (GitHub Live Search)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Queries GitHub&apos;s official API for trending open-source AI agent, gateway, MCP, email, and SMS repos from the last 3 months.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => void handleScanOss()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] disabled:opacity-50"
                  >
                    <Radar className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    {scanning ? 'Scanning GitHub…' : 'Scan Last 90 Days'}
                  </button>
                </div>

                {data.ossRadar.length === 0 ? (
                  <div className="rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Click <strong>Scan Last 90 Days</strong> to query trending open-source repositories live from GitHub.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-[#23304F]">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                        <tr>
                          <th className="px-3 py-2 font-medium">Repository</th>
                          <th className="px-3 py-2 font-medium">Suggested Sector</th>
                          <th className="px-3 py-2 font-medium">Stars</th>
                          <th className="px-3 py-2 font-medium">Language</th>
                          <th className="px-3 py-2 font-medium">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                        {data.ossRadar.map((repo) => (
                          <tr key={repo.fullName}>
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              <a
                                href={repo.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#1454B8] dark:text-[#93C5FD] hover:underline"
                              >
                                {repo.fullName}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px]">{repo.suggestedSector}</td>
                            <td className="px-3 py-2 font-mono">{repo.stars.toLocaleString()}</td>
                            <td className="px-3 py-2">{repo.language}</td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 max-w-md truncate">
                              {repo.description}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {data.recentEvents.length > 0 && (
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
                  <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
                    <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                      Virtual Office Rotation &amp; Quota Log
                    </h2>
                  </div>
                  <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs">
                    {data.recentEvents.slice(0, 10).map((evt) => (
                      <div key={evt.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-300">
                          <strong className="font-mono text-[#1454B8] dark:text-[#93C5FD] mr-2">[{evt.sector}]</strong>
                          {evt.detail}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(evt.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: Persistent Quota Ledger */}
      {activeTab === 'ledger' && ecoData && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Provider Accounts ({ecoData.quotaLedger.summary.totalAccounts})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Invalid credentials (401/403) are isolated as <strong>AUTH_ERROR</strong> and excluded from rotation — never confused with rate limits (429).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                  <tr>
                    <th className="px-4 py-2 font-medium">Account</th>
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Vault Ref</th>
                    <th className="px-4 py-2 font-medium">Priority / Latency</th>
                    <th className="px-4 py-2 font-medium">Last Verified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                  {ecoData.quotaLedger.accounts.map((acct) => (
                    <tr key={acct.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#101D50] dark:text-slate-100">{acct.accountLabel}</div>
                        <div className="font-mono text-[10px] text-slate-500">{acct.id}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{acct.accountType}</td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 text-[10px] font-medium rounded ${ledgerStatusBadge(acct.status)}`}>
                          {acct.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {acct.credentialReference}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        P{acct.priority} · {acct.latencyMs != null ? `${acct.latencyMs}ms` : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                        {acct.verifiedAt ? new Date(acct.verifiedAt).toLocaleString() : 'Unverified'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Normalized Quota Buckets
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Upstream quotas not explicitly verified are strictly displayed as <strong>UNKNOWN</strong> (never faked as unlimited).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                  <tr>
                    <th className="px-4 py-2 font-medium">Bucket</th>
                    <th className="px-4 py-2 font-medium">Window</th>
                    <th className="px-4 py-2 font-medium">Limit</th>
                    <th className="px-4 py-2 font-medium">Used / Reserved</th>
                    <th className="px-4 py-2 font-medium">Remaining</th>
                    <th className="px-4 py-2 font-medium">Confidence</th>
                    <th className="px-4 py-2 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                  {ecoData.quotaLedger.buckets.map((bkt) => (
                    <tr key={bkt.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        <div>{bkt.id}</div>
                        <div className="text-slate-500">{bkt.resourceType}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{bkt.windowType}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {bkt.windowType === 'unlimited_local'
                          ? 'Local hardware'
                          : bkt.limit === null
                            ? 'UNKNOWN'
                            : bkt.limit.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {bkt.used.toLocaleString()} / {bkt.reserved.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {bkt.windowType === 'unlimited_local'
                          ? 'Local hardware'
                          : bkt.remaining === null
                            ? 'UNKNOWN'
                            : bkt.remaining.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                            bkt.confidence === 'UNKNOWN'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                              : bkt.confidence === 'authoritative'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]'
                          }`}
                        >
                          {bkt.confidence}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          disabled={reserveTesting}
                          onClick={() => void handleReserveTest(bkt.providerAccountId, bkt.resourceType)}
                          className="px-2 py-1 text-[10px] font-medium rounded border border-[#E2E8F0] dark:border-[#33446D] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-50"
                        >
                          Dry-Run Reserve
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {ecoData.quotaLedger.usageEvents.length > 0 && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                  Recent Quota Ledger Events
                </h2>
              </div>
              <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs max-h-60 overflow-y-auto">
                {ecoData.quotaLedger.usageEvents.slice(0, 20).map((evt) => (
                  <div key={evt.id} className="px-5 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-700 dark:text-slate-300">
                      <strong className="font-mono text-[#1454B8] dark:text-[#93C5FD] mr-2">[{evt.status}]</strong>
                      {evt.accountId} · {evt.operation} · {evt.reason}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: 2,000 AI Employees (16 Departments) */}
      {activeTab === 'workforce' && ecoData && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleDispatchTask(e)}
            className="rounded-xl border border-[#1454B8]/25 bg-white dark:bg-[#111830] p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Dispatch Task to Virtual Office ({ecoData.workforce.totalEmployees.toLocaleString()} Employees · Max {ecoData.workforce.maxConcurrency} Concurrent)
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
              <select
                value={taskForm.departmentId}
                onChange={(e) => setTaskForm({ ...taskForm, departmentId: e.target.value })}
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              >
                {ecoData.workforce.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Task title (e.g., Audit free TTS candidates)"
                value={taskForm.title}
                onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                className="md:col-span-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              />
              <select
                value={taskForm.priority}
                onChange={(e) =>
                  setTaskForm({ ...taskForm, priority: e.target.value as 'low' | 'normal' | 'high' | 'critical' })
                }
                className="rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#17213F] px-3 py-2"
              >
                <option value="low">Low Priority</option>
                <option value="normal">Normal Priority</option>
                <option value="high">High Priority</option>
                <option value="critical">Critical</option>
              </select>
              <button
                type="submit"
                disabled={dispatchingTask}
                className="rounded-lg bg-[#101D50] dark:bg-[#1454B8] text-white font-medium px-4 py-2 hover:bg-[#17286A] disabled:opacity-50"
              >
                {dispatchingTask ? 'Dispatching…' : 'Dispatch Task'}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={taskForm.requiresApproval}
                onChange={(e) => setTaskForm({ ...taskForm, requiresApproval: e.target.checked })}
              />
              Require human approval before execution (places task in awaiting_approval queue)
            </label>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {ecoData.workforce.departments.map((dept) => (
              <div
                key={dept.id}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-[#101D50] dark:text-slate-100">{dept.name}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]">
                    {dept.headcount}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {dept.employeeRange} · alias: {dept.modelPreference}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">{dept.scope}</p>
                <div className="pt-1 flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 border-t border-[#EDF1F8] dark:border-[#23304F]">
                  <span>Active: {dept.activeTasks}</span>
                  <span>Queued: {dept.queuedTasks}</span>
                  <span>Done: {dept.completedTasks}</span>
                </div>
              </div>
            ))}
          </div>

          {ecoData.workforce.recentTasks.length > 0 && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Recent Dispatched Tasks</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                    <tr>
                      <th className="px-4 py-2 font-medium">Employee</th>
                      <th className="px-4 py-2 font-medium">Task</th>
                      <th className="px-4 py-2 font-medium">Priority</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium">Created</th>
                      <th className="px-4 py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                    {ecoData.workforce.recentTasks.map((task) => (
                      <tr key={task.id}>
                        <td className="px-4 py-2 font-mono text-[11px]">{task.assignedEmployeeId}</td>
                        <td className="px-4 py-2 text-[#101D50] dark:text-slate-100">{task.title}</td>
                        <td className="px-4 py-2 font-mono text-[11px]">{task.priority}</td>
                        <td className="px-4 py-2">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-medium rounded ${
                              task.status === 'completed'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : task.status === 'rejected'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                  : task.status === 'awaiting_approval'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                    : 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD]'
                            }`}
                          >
                            {task.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                          {new Date(task.createdAt).toLocaleTimeString()}
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap space-x-1">
                          {task.status === 'awaiting_approval' && (
                            <>
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id}
                                onClick={() => void handleTaskAction(task.id, 'approve')}
                                className="px-2 py-0.5 text-[10px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id}
                                onClick={() => void handleTaskAction(task.id, 'reject')}
                                className="px-2 py-0.5 text-[10px] font-medium rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {(task.status === 'running' || task.status === 'queued') && (
                            <>
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id}
                                onClick={() => void handleTaskAction(task.id, 'complete')}
                                className="px-2 py-0.5 text-[10px] font-medium rounded bg-[#1454B8] text-white hover:bg-[#104396] disabled:opacity-50"
                              >
                                Done
                              </button>
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id}
                                onClick={() => void handleTaskAction(task.id, 'reject')}
                                className="px-2 py-0.5 text-[10px] font-medium rounded border border-[#E2E8F0] dark:border-[#33446D] hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: 26 Resource Intelligence Sectors (A–Z) */}
      {activeTab === 'sectors_az' && ecoData && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              26 Resource Intelligence Sectors (A–Z)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live mapping of all cataloged resources. Unverified quotas remain <strong>UNKNOWN</strong> until confirmed directly.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-4">
            {ecoData.sectorsAZ.map((sector) => (
              <div
                key={sector.code}
                className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-6 w-6 rounded-md bg-[#101D50] text-white dark:bg-[#1454B8] text-xs font-mono font-semibold flex items-center justify-center shrink-0">
                      {sector.code}
                    </span>
                    <span className="text-xs font-semibold text-[#101D50] dark:text-slate-100 truncate">
                      {sector.name}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#1454B8] dark:text-[#93C5FD]">
                    {sector.resourceCount}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  <span>{sector.approvedCount} approved · {sector.needsReviewCount} review</span>
                  <span>Quota: {sector.defaultQuotaPolicy}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: Security Posture (Upwind-Inspired) */}
      {activeTab === 'security' && ecoData && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Runtime Security Posture Checks
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live checks evaluated from current runtime encryption, credential isolation, brand shield, and quarantined repositories.
            </p>
          </div>
          <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
            {ecoData.securityPosture.map((chk) => (
              <div key={chk.id} className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-[10px] font-mono uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {chk.domain}
                  </div>
                  <div className="text-xs font-semibold text-[#101D50] dark:text-slate-100">{chk.title}</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{chk.evidence}</p>
                </div>
                <span className={`px-2 py-0.5 text-[10px] font-medium rounded shrink-0 ${postureBadge(chk.status)}`}>
                  {chk.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: Independence Roadmap (Phases A–F) */}
      {activeTab === 'roadmap' && ecoData && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F]">
            <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
              Model Independence Roadmap (Phases A–F)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Note: API usage logs alone do not train a model; fine-tuning requires separate GPU infrastructure, datasets, and data-rights approval.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F6F8FC] dark:bg-[#17213F]/50 text-slate-500 dark:text-slate-400 text-left">
                <tr>
                  <th className="px-4 py-2 font-medium">Phase</th>
                  <th className="px-4 py-2 font-medium">Milestone</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Honest Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
                {ecoData.independenceRoadmap.map((row) => (
                  <tr key={row.phase}>
                    <td className="px-4 py-3 font-mono font-semibold text-[#101D50] dark:text-slate-100">
                      Phase {row.phase}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#101D50] dark:text-slate-100">{row.title}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 text-[10px] font-medium rounded whitespace-nowrap ${phaseBadge(row.status)}`}>
                        {row.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: AI-EOS Blueprint (Honest mapping from shared HTML specs) */}
      {activeTab === 'blueprint' && (
        <AiEosBlueprintPanel
          securityPosture={ecoData?.securityPosture ?? []}
          liveDepartments={ecoData?.workforce.departmentCount ?? 0}
          liveEmployees={ecoData?.workforce.totalEmployees ?? 0}
          liveResources={ecoData?.sectorsAZ.reduce((sum, s) => sum + s.resourceCount, 0) ?? 0}
          liveHealthyEndpoints={ecoData?.harvestLoop.endpoints.filter((e) => e.status === 'ACTIVE').length ?? 0}
          liveTotalEndpoints={ecoData?.harvestLoop.endpoints.length ?? 0}
        />
      )}

      {/* TAB 8: Bounded Self-Evolution Lab (15 research papers + human-gated sandbox) */}
      {activeTab === 'evolution' && <SelfEvolutionPanel />}
    </div>
  );
}

export default VirtualOfficeView;
