import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HeartPulse,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Timer,
  Zap
} from "lucide-react";
import type {
  AccountHealthStatus,
  AccountRotationStrategy,
  FreeEndpointHealth,
  HealthAction,
  ProviderAccount,
  RotationEventRecord,
  RotationReasonCode,
  RotationSweepSummary,
  SmartCombo
} from "../types";

/**
 * Rotation Control Center.
 *
 * Read-mostly operator surface for the automated free-endpoint rotation loop.
 * Every datum here comes from the gateway control API (`/api/gateway/rotation/*`
 * and `/api/gateway/state`); nothing is synthesised in the browser. The three
 * write controls (start, stop, manual sweep) call the same audited admin routes
 * the API exposes, so permissions are enforced server-side and each action lands
 * in the admin audit log.
 */

interface TickRecord {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  source: RotationEventRecord["source"];
  accountsChecked: number;
  accountsRecovered: number;
  accountsCooledDown: number;
  accountsRequiringReauth: number;
  endpointsChecked: number;
  durationMs: number;
  error?: string;
}

interface LoopStatus {
  running: boolean;
  enabledByFlag: boolean;
  config: {
    enabled: boolean;
    intervalMs: number;
    staleMs: number;
    initialDelayMs: number;
    maxAccountsPerTick: number;
    maxEndpointsPerTick: number;
    concurrency: number;
    jitterRatio: number;
  };
  startedAt?: string;
  lastTickAt?: string;
  nextTickAt?: string;
  tickCount: number;
  failureCount: number;
  /** Scheduled ticks skipped because another process held the lease. */
  skippedDuplicateTicks?: number;
  inFlight: boolean;
  lastError?: string;
  lastTick?: TickRecord;
  history: TickRecord[];
  accountsTracked: number;
  endpointsTracked: number;
}

interface RotationState {
  lastSweepAt?: string;
  lastSweepSummary?: RotationSweepSummary;
  events: RotationEventRecord[];
  endpointHealth: FreeEndpointHealth[];
}

interface AgentFinding {
  accountId: string;
  provider: string;
  label: string;
  action: HealthAction;
  reasonCode: RotationReasonCode;
  previousHealthStatus: AccountHealthStatus;
  healthStatus: AccountHealthStatus;
  confidence: number;
  rationale: string;
  latencyMs: number;
  statusCode?: number;
  cooldownUntil?: number;
  detail?: string;
}

interface EndpointFinding {
  providerId: string;
  name: string;
  status: AccountHealthStatus;
  reasonCode: RotationReasonCode;
  latencyMs?: number;
  modelCount?: number;
  detail?: string;
  changed: boolean;
}

interface SweepReport {
  source: RotationEventRecord["source"];
  summary: RotationSweepSummary;
  accounts: AgentFinding[];
  endpoints: EndpointFinding[];
}

interface RotationControlCenterProps {
  accounts: ProviderAccount[];
  combos: SmartCombo[];
  defaultStrategy: AccountRotationStrategy;
  /** Re-read `/api/gateway/state` after a sweep changes account health. */
  onStateRefresh?: () => void | Promise<void>;
}

type Banner = { tone: "ok" | "err" | "info"; text: string } | null;

const HEALTH_TONE: Record<AccountHealthStatus, string> = {
  healthy: "bg-emerald-500/10 border-emerald-500/35 text-emerald-300",
  degraded: "bg-amber-500/10 border-amber-500/35 text-amber-300",
  unhealthy: "bg-rose-500/10 border-rose-500/35 text-rose-300",
  needs_reauth: "bg-fuchsia-500/10 border-fuchsia-500/35 text-fuchsia-300",
  unverified: "bg-zinc-500/10 border-zinc-500/35 text-zinc-300"
};

const ACTION_TONE: Record<HealthAction, string> = {
  keep: "text-zinc-300",
  recover: "text-emerald-300",
  cool_down: "text-amber-300",
  require_reauth: "text-fuchsia-300",
  quarantine: "text-rose-300",
  recheck: "text-sky-300"
};

function fmtTime(iso?: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function fmtCountdown(ms: number): string {
  if (ms <= 0) return "expired";
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function fmtInterval(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  if (ms >= 60_000) return `${Math.round(ms / 60_000)} min`;
  return `${Math.round(ms / 1000)} s`;
}

function pct(used: number, limit: number): number {
  if (!limit || limit <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

function Bar({ value, tone }: { value: number; tone: "ok" | "warn" | "bad" }) {
  const color = tone === "bad" ? "bg-rose-500" : tone === "warn" ? "bg-amber-400" : "bg-emerald-500";
  return (
    <div className="h-1 w-full bg-zinc-800/80">
      <div className={`h-1 ${color}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

function Badge({ status }: { status: AccountHealthStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] uppercase tracking-wider font-mono ${
        HEALTH_TONE[status] || HEALTH_TONE.unverified
      }`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="p-3 bg-[#0b0b0f] border border-[#1d1d26]">
      <span className="text-[10px] text-gray-500 uppercase block">{label}</span>
      <span className="text-base font-bold text-white tabular-nums mt-0.5 block">{value}</span>
      {hint && <span className="text-[10px] text-gray-500 block mt-0.5">{hint}</span>}
    </div>
  );
}

export default function RotationControlCenter({
  accounts,
  combos,
  defaultStrategy,
  onStateRefresh
}: RotationControlCenterProps) {
  const [status, setStatus] = useState<LoopStatus | null>(null);
  const [rotation, setRotation] = useState<RotationState | null>(null);
  const [report, setReport] = useState<SweepReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"tick" | "start" | "stop" | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [includeNeedsReauth, setIncludeNeedsReauth] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Countdowns (cooldowns, next tick) need a local clock; the source values are
  // absolute ISO timestamps/epoch ms from the server.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [statusRes, historyRes, reportRes] = await Promise.all([
        fetch("/api/gateway/rotation/status"),
        fetch("/api/gateway/rotation/history?limit=40"),
        fetch("/api/gateway/rotation/agent-report")
      ]);
      const statusData = await statusRes.json();
      const historyData = await historyRes.json();
      const reportData = await reportRes.json();
      if (!statusRes.ok || !statusData.success) {
        throw new Error(statusData?.error || "Could not read rotation status.");
      }
      if (!mounted.current) return;
      setStatus(statusData.status as LoopStatus);
      const rotationView = (statusData.rotation || {}) as RotationState;
      setRotation({
        ...rotationView,
        events: Array.isArray(historyData?.events) ? historyData.events : rotationView.events || [],
        endpointHealth: Array.isArray(rotationView.endpointHealth) ? rotationView.endpointHealth : []
      });
      setReport(historyRes.ok && reportData?.success ? (reportData.report as SweepReport) || null : null);
    } catch (err: any) {
      if (mounted.current) setBanner({ tone: "err", text: err?.message || "Rotation status unavailable." });
    } finally {
      if (mounted.current && !quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void load(true), 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  const runAction = async (kind: "tick" | "start" | "stop") => {
    setBusy(kind);
    setBanner(null);
    try {
      if (kind === "start") {
        const res = await fetch("/api/gateway/rotation/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ runImmediately: true })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Could not start the rotation loop.");
        setBanner(
          data.started
            ? { tone: "ok", text: "Rotation loop started. A sweep runs now and then every interval." }
            : {
                tone: "info",
                text: `Rotation loop already active (${String(data.reason || "already_running").replace(/_/g, " ")}).`
              }
        );
      } else if (kind === "stop") {
        const res = await fetch("/api/gateway/rotation/stop", { method: "POST" });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || "Could not stop the rotation loop.");
        setBanner({
          tone: "ok",
          text: "Rotation loop stopped. Scheduled sweeps will not run until started again."
        });
      } else {
        const res = await fetch("/api/gateway/rotation/tick", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ includeNeedsReauth })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Manual sweep failed.");
        const summary = data?.result?.report?.summary as RotationSweepSummary | undefined;
        if (data.success) {
          setBanner({
            tone: "ok",
            text: `Sweep complete — ${summary?.accountsChecked ?? 0} account(s), ${summary?.endpointsChecked ?? 0} endpoint(s) checked in ${
              summary?.durationMs ?? 0
            } ms. ${summary?.accountsRecovered ?? 0} recovered, ${summary?.accountsCooledDown ?? 0} cooled down, ${
              summary?.accountsRequiringReauth ?? 0
            } need re-auth.`
          });
        } else {
          setBanner({
            tone: "err",
            text: `Sweep did not complete: ${data?.result?.error || data?.result?.reason || "unknown error"}.`
          });
        }
      }
      await load(true);
      await onStateRefresh?.();
    } catch (err: any) {
      setBanner({ tone: "err", text: err?.message || "Rotation action failed." });
    } finally {
      setBusy(null);
    }
  };

  const strategyFor = useCallback(
    (account: ProviderAccount): AccountRotationStrategy => {
      const combo = combos.find((c) =>
        c.targets.some((t) => String(t.provider).toLowerCase() === String(account.provider).toLowerCase())
      );
      return combo?.strategy || defaultStrategy;
    },
    [combos, defaultStrategy]
  );

  const healthCounts = useMemo(() => {
    const counts: Record<AccountHealthStatus, number> = {
      healthy: 0,
      degraded: 0,
      unhealthy: 0,
      needs_reauth: 0,
      unverified: 0
    };
    for (const account of accounts) {
      const statusKey = (account.healthStatus || "unverified") as AccountHealthStatus;
      counts[statusKey] = (counts[statusKey] || 0) + 1;
    }
    return counts;
  }, [accounts]);

  const endpointHealth = rotation?.endpointHealth || [];
  const endpointHealthy = endpointHealth.filter((e) => e.status === "healthy").length;
  const cooling = accounts.filter((a) => a.cooldownUntil && a.cooldownUntil > now).length;
  const loopRunning = Boolean(status?.running);

  return (
    <div className="space-y-4" data-testid="rotation-control-center">
      <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono flex items-center gap-2">
              <RotateCcw className="w-4 h-4" /> Automated Rotation Loop
            </h2>
            <p className="text-[11px] text-gray-400 mt-1 max-w-3xl leading-relaxed">
              Agentic health-checking for free model endpoints and provider accounts. The loop probes only
              what is due, applies an explainable keep / recover / cool down / require re-auth / quarantine /
              recheck decision, and records every decision in the rotation event log.
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-2 font-mono text-[10px]">
              <span
                className={`inline-flex items-center gap-1 border px-2 py-0.5 uppercase tracking-wider ${
                  loopRunning
                    ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-300"
                    : "bg-zinc-500/10 border-zinc-500/35 text-zinc-400"
                }`}
              >
                <Activity className="w-3 h-3" /> {loopRunning ? "loop running" : "loop stopped"}
              </span>
              <span
                className={`inline-flex items-center gap-1 border px-2 py-0.5 uppercase tracking-wider ${
                  status?.enabledByFlag
                    ? "bg-sky-500/10 border-sky-500/35 text-sky-300"
                    : "bg-zinc-500/10 border-zinc-500/35 text-zinc-400"
                }`}
                title="ALO_ROTATION_LOOP_ENABLED"
              >
                <ShieldAlert className="w-3 h-3" /> flag {status?.enabledByFlag ? "on" : "off (default)"}
              </span>
              {status?.inFlight && (
                <span className="inline-flex items-center gap-1 border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 uppercase tracking-wider text-amber-300">
                  <RefreshCw className="w-3 h-3 animate-spin" /> sweep in flight
                </span>
              )}
              {cooling > 0 && (
                <span className="inline-flex items-center gap-1 border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 uppercase tracking-wider text-amber-300">
                  <Timer className="w-3 h-3" /> {cooling} cooling down
                </span>
              )}
              {healthCounts.needs_reauth > 0 && (
                <span className="inline-flex items-center gap-1 border border-fuchsia-500/35 bg-fuchsia-500/10 px-2 py-0.5 uppercase tracking-wider text-fuchsia-300">
                  <ShieldAlert className="w-3 h-3" /> {healthCounts.needs_reauth} need re-auth
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[10px] font-mono text-gray-400 border border-[#2b2b3a] px-2 py-1.5">
              <input
                type="checkbox"
                checked={includeNeedsReauth}
                onChange={(e) => setIncludeNeedsReauth(e.target.checked)}
                className="accent-rose-500"
              />
              Re-probe re-auth accounts
            </label>
            <button
              type="button"
              onClick={() => void runAction("tick")}
              disabled={busy !== null || Boolean(status?.inFlight)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-mono font-bold cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" /> {busy === "tick" ? "Sweeping…" : "Run sweep now"}
            </button>
            {loopRunning ? (
              <button
                type="button"
                onClick={() => void runAction("stop")}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#171720] border border-[#2b2b3a] hover:border-rose-500/40 disabled:opacity-50 text-gray-200 text-[11px] font-mono font-bold cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" /> {busy === "stop" ? "Stopping…" : "Stop loop"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runAction("start")}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-mono font-bold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> {busy === "start" ? "Starting…" : "Start loop"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#171720] border border-[#2b2b3a] hover:border-rose-500/40 disabled:opacity-50 text-gray-200 text-[11px] font-mono cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
            <label className="flex items-center gap-1.5 text-[10px] font-mono text-gray-400">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-rose-500"
              />
              auto
            </label>
          </div>
        </div>

        {banner && (
          <div
            role={banner.tone === "err" ? "alert" : "status"}
            className={`flex items-start gap-2 border px-3 py-2 text-[11px] font-mono ${
              banner.tone === "err"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                : banner.tone === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-sky-500/40 bg-sky-500/10 text-sky-200"
            }`}
          >
            {banner.tone === "err" ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono">
          <Stat
            label="Accounts"
            value={status?.accountsTracked ?? accounts.length}
            hint={`${healthCounts.healthy} healthy · ${healthCounts.unverified} unverified`}
          />
          <Stat
            label="Endpoints"
            value={`${endpointHealthy}/${endpointHealth.length || status?.endpointsTracked || 0}`}
            hint="healthy / tracked"
          />
          <Stat
            label="Interval"
            value={status ? fmtInterval(status.config.intervalMs) : "—"}
            hint="per sweep tick"
          />
          <Stat
            label="Next sweep"
            value={
              loopRunning && status?.nextTickAt
                ? fmtCountdown(Date.parse(status.nextTickAt) - now)
                : loopRunning
                  ? "scheduled"
                  : "stopped"
            }
            hint={status?.lastTickAt ? `last ${fmtTime(status.lastTickAt)}` : "no tick yet"}
          />
          <Stat
            label="Sweeps"
            value={status?.tickCount ?? 0}
            hint={`${status?.failureCount ?? 0} failed · ${status?.skippedDuplicateTicks ?? 0} skipped`}
          />
          <Stat
            label="Default strategy"
            value={<span className="text-xs">{String(defaultStrategy).replace(/_/g, " ")}</span>}
            hint={`batch ${status?.config.maxAccountsPerTick ?? "—"} accounts / ${
              status?.config.maxEndpointsPerTick ?? "—"
            } endpoints`}
          />
        </div>

        {status?.lastError && (
          <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] font-mono text-rose-200">
            Last sweep error: {status.lastError}
          </div>
        )}
      </div>

      {/* Account health, quota and cooldown */}
      <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-gray-200 uppercase tracking-widest font-mono flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-rose-400" /> Account health, RPM &amp; daily quota
          </h3>
          <span className="text-[10px] font-mono text-gray-500">
            guard telemetry is process-local and read-only
          </span>
        </div>
        {accounts.length === 0 ? (
          <p className="text-[11px] font-mono text-gray-500 py-4 text-center">
            No provider accounts connected. Keyless free endpoints are still health-checked and listed below.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-[#23232c]">
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Health</th>
                  <th className="py-2 pr-3">Strategy</th>
                  <th className="py-2 pr-3 min-w-[110px]">RPM window</th>
                  <th className="py-2 pr-3 min-w-[130px]">Daily quota</th>
                  <th className="py-2 pr-3">Cooldown</th>
                  <th className="py-2 pr-3">Trust</th>
                  <th className="py-2">Last verified</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const usedToday = account.usedTokensToday || 0;
                  const quotaUsed = pct(usedToday, account.dailyTokenQuota);
                  const reserved = account.reservedTokensToday || 0;
                  const rpmUsed = account.rpmUsedLastMinute;
                  const rpmPct = rpmUsed === undefined ? 0 : pct(rpmUsed, account.rpmLimit);
                  const coolingMs = (account.cooldownUntil || 0) - now;
                  return (
                    <tr key={account.id} className="border-b border-[#16161d] align-top">
                      <td className="py-2 pr-3">
                        <div className="text-white font-bold truncate max-w-[220px]">{account.label}</div>
                        <div className="text-[10px] text-gray-500">
                          {account.provider} · {account.isActive ? "active" : "inactive"}
                          {account.needsReauth ? " · re-auth required" : ""}
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        <Badge status={(account.healthStatus || "unverified") as AccountHealthStatus} />
                      </td>
                      <td className="py-2 pr-3 text-gray-300">
                        {String(strategyFor(account)).replace(/_/g, " ")}
                      </td>
                      <td className="py-2 pr-3">
                        {rpmUsed === undefined ? (
                          <span className="text-gray-500">guard off</span>
                        ) : (
                          <>
                            <div className="flex justify-between text-[10px] text-gray-400">
                              <span>
                                {rpmUsed}/{account.rpmLimit || "?"}
                              </span>
                              <span>{account.rpmLimit ? `${rpmPct}%` : "unknown"}</span>
                            </div>
                            <Bar value={rpmPct} tone={rpmPct >= 100 ? "bad" : rpmPct >= 80 ? "warn" : "ok"} />
                          </>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex justify-between text-[10px] text-gray-400">
                          <span>
                            {usedToday.toLocaleString()}/
                            {account.dailyTokenQuota ? account.dailyTokenQuota.toLocaleString() : "UNKNOWN"}
                          </span>
                          <span>{account.dailyTokenQuota ? `${quotaUsed}%` : "no quota"}</span>
                        </div>
                        <Bar
                          value={quotaUsed}
                          tone={quotaUsed >= 100 ? "bad" : quotaUsed >= 80 ? "warn" : "ok"}
                        />
                        {reserved > 0 && (
                          <div className="text-[10px] text-sky-300 mt-0.5">
                            +{reserved.toLocaleString()} reserved in flight
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {account.cooldownUntil && coolingMs > 0 ? (
                          <span className="text-amber-300 tabular-nums">{fmtCountdown(coolingMs)}</span>
                        ) : (
                          <span className="text-gray-500">clear</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-gray-300 tabular-nums">
                        {typeof account.trustScore === "number" ? account.trustScore : "—"}
                      </td>
                      <td className="py-2 text-gray-400">{fmtTime(account.lastVerifiedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Agent decisions for the last sweep */}
      <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-gray-200 uppercase tracking-widest font-mono flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-300" /> Agent decisions &amp; explanations
          </h3>
          <span className="text-[10px] font-mono text-gray-500">
            {report
              ? `${report.source.replace(/_/g, " ")} · ${fmtTime(report.summary.finishedAt)} · ${report.summary.durationMs} ms`
              : "no sweep report in this server process"}
          </span>
        </div>
        {!report ? (
          <p className="text-[11px] font-mono text-gray-500 py-3">
            A sweep has not run since this server started. Run one now to see decision rationales here.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono">
              <Stat label="Checked" value={report.summary.accountsChecked} />
              <Stat label="Recovered" value={report.summary.accountsRecovered} />
              <Stat label="Cooled down" value={report.summary.accountsCooledDown} />
              <Stat label="Need re-auth" value={report.summary.accountsRequiringReauth} />
              <Stat label="Unchanged" value={report.summary.accountsUnchanged} />
              <Stat label="Account probe failures" value={report.summary.probesFailed} />
            </div>
            {report.accounts.length === 0 ? (
              <p className="text-[11px] font-mono text-gray-500">
                No account was due for a probe in this sweep.
              </p>
            ) : (
              <div className="space-y-2">
                {report.accounts.map((finding) => (
                  <div key={finding.accountId} className="p-3 bg-[#0b0b0f] border border-[#1d1d26] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-bold uppercase ${ACTION_TONE[finding.action] || "text-gray-300"}`}
                        >
                          {finding.action.replace(/_/g, " ")}
                        </span>
                        <span className="text-gray-500">·</span>
                        <span className="text-white truncate">{finding.label}</span>
                        <span className="text-[10px] text-gray-500">{finding.provider}</span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-gray-400">
                        <span className="text-gray-500">{finding.reasonCode.replace(/_/g, " ")}</span>
                        <Badge status={finding.healthStatus} />
                        <span className="tabular-nums">
                          {Math.round(finding.confidence * 100)}% confidence
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-gray-400 leading-relaxed">{finding.rationale}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-gray-500 font-mono">
                      <span>previous: {finding.previousHealthStatus}</span>
                      <span>
                        probe: {finding.statusCode ?? "n/a"} in {finding.latencyMs} ms
                      </span>
                      {finding.cooldownUntil && coolingMsLabel(finding.cooldownUntil, now) && (
                        <span>cooldown: {coolingMsLabel(finding.cooldownUntil, now)}</span>
                      )}
                      {finding.detail && (
                        <span className="text-rose-300/80 truncate max-w-full">detail: {finding.detail}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {report.endpoints.length > 0 && (
              <div className="pt-1">
                <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-mono mb-1.5">
                  Endpoint probes in this sweep
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {report.endpoints.map((endpoint) => (
                    <div
                      key={endpoint.providerId}
                      className="p-2.5 bg-[#0b0b0f] border border-[#1d1d26] flex items-start justify-between gap-2 font-mono text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="text-white font-bold truncate">{endpoint.name}</div>
                        <div className="text-[10px] text-gray-500">
                          {endpoint.reasonCode.replace(/_/g, " ")} · {endpoint.latencyMs ?? "?"} ms
                          {endpoint.modelCount !== undefined ? ` · ${endpoint.modelCount} models` : ""}
                        </div>
                        {endpoint.detail && (
                          <div className="text-[10px] text-gray-500 truncate">{endpoint.detail}</div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <Badge status={endpoint.status} />
                        {endpoint.changed && (
                          <span className="text-[9px] uppercase text-sky-300">changed</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Free endpoint health (persisted) */}
      <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-gray-200 uppercase tracking-widest font-mono flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-300" /> Free endpoint health
          </h3>
          <span className="text-[10px] font-mono text-gray-500">
            {rotation?.lastSweepAt
              ? `last sweep ${fmtTime(rotation.lastSweepAt)}`
              : "persisted rotation state"}
          </span>
        </div>
        {endpointHealth.length === 0 ? (
          <p className="text-[11px] font-mono text-gray-500 py-3">
            No keyless endpoint has been probed yet. Endpoints are chosen by staleness, so none may be due in
            the current window.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-[#23232c]">
                  <th className="py-2 pr-3">Endpoint</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Latency</th>
                  <th className="py-2 pr-3">Models</th>
                  <th className="py-2 pr-3">Checked</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {endpointHealth.map((endpoint) => (
                  <tr key={endpoint.providerId} className="border-b border-[#16161d] align-top">
                    <td className="py-2 pr-3">
                      <div className="text-white font-bold">{endpoint.name || endpoint.providerId}</div>
                      <div className="text-[10px] text-gray-500">{endpoint.providerId}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge status={endpoint.status} />
                    </td>
                    <td className="py-2 pr-3 text-gray-300">{endpoint.reasonCode.replace(/_/g, " ")}</td>
                    <td className="py-2 pr-3 text-gray-300 tabular-nums">
                      {endpoint.latencyMs !== undefined ? `${endpoint.latencyMs} ms` : "—"}
                    </td>
                    <td className="py-2 pr-3 text-gray-300 tabular-nums">
                      {endpoint.modelCount !== undefined ? endpoint.modelCount : "—"}
                    </td>
                    <td className="py-2 pr-3 text-gray-400">{fmtTime(endpoint.lastCheckedAt)}</td>
                    <td className="py-2 text-gray-500 max-w-[320px] truncate" title={endpoint.detail || ""}>
                      {endpoint.detail || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rotation history */}
      <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-gray-200 uppercase tracking-widest font-mono flex items-center gap-2">
            <Clock className="w-4 h-4 text-gray-400" /> Rotation history
          </h3>
          <span className="text-[10px] font-mono text-gray-500">
            newest first · persisted (bounded) · {rotation?.events.length ?? 0} shown
          </span>
        </div>
        {(rotation?.events.length || 0) === 0 ? (
          <p className="text-[11px] font-mono text-gray-500 py-3">
            No rotation decision has been recorded yet.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {rotation!.events.map((event) => (
              <li
                key={event.id}
                className="p-2.5 bg-[#0b0b0f] border border-[#1d1d26] text-[11px] font-mono space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`font-bold uppercase ${ACTION_TONE[event.action] || "text-gray-300"}`}>
                      {event.action.replace(/_/g, " ")}
                    </span>
                    <span className="text-gray-500">·</span>
                    <span className="text-white truncate">{event.accountLabel || event.provider}</span>
                    <span className="text-[10px] text-gray-500">{event.reasonCode.replace(/_/g, " ")}</span>
                    <Badge status={event.healthStatus} />
                  </div>
                  <span className="text-[10px] text-gray-500">
                    {event.source.replace(/_/g, " ")} · {fmtTime(event.timestamp)}
                  </span>
                </div>
                <p className="text-gray-400 leading-relaxed">{event.rationale}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function coolingMsLabel(cooldownUntil: number, now: number): string {
  const remaining = cooldownUntil - now;
  return remaining > 0 ? fmtCountdown(remaining) : "";
}
