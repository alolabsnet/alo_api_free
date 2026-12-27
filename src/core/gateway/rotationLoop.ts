/**
 * Rotation loop — the scheduler that makes health checking continuous.
 *
 * The loop is feature-flagged (ALO_ROTATION_LOOP_ENABLED, default OFF) and can
 * also be started/stopped from the admin control plane. Each tick runs one
 * bounded health sweep through the health agent:
 *
 *  - only accounts that are due (unverified, stale, degraded, or whose cooldown
 *    has expired) are probed, oldest first, capped per tick;
 *  - keyless free endpoints rotate by staleness, so a fleet larger than the cap
 *    is still fully covered over successive ticks;
 *  - overlapping ticks never run concurrently (single-flight);
 *  - a failed sweep never kills the loop: it is logged, counted and retried on
 *    the next scheduled tick.
 *
 * Timers are unref'd so the loop never keeps a test process or a draining
 * server alive.
 */
import type { HealthAction, RotationReasonCode, RotationEventRecord } from "../../types";
import { loadGatewayStore } from "./gatewayStore";
import { getLastHealthSweepReport, runHealthSweep, type HealthSweepReport } from "./healthAgent";
import { redactSecretsInText } from "../security/redact";
import { tryAcquireLease } from "../storage/fileLock";

const MIN_INTERVAL_MS = 15_000;
const MAX_INTERVAL_MS = 6 * 60 * 60_000;
const MAX_HISTORY = 30;

export interface RotationLoopConfig {
  enabled: boolean;
  intervalMs: number;
  staleMs: number;
  initialDelayMs: number;
  maxAccountsPerTick: number;
  maxEndpointsPerTick: number;
  concurrency: number;
  jitterRatio: number;
}

export interface RotationTickRecord {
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

export interface RotationTickResult {
  accepted: boolean;
  ok: boolean;
  reason?: "disabled" | "loop_stopped" | "already_running";
  error?: string;
  report?: HealthSweepReport;
}

export interface RotationLoopStatus {
  running: boolean;
  enabledByFlag: boolean;
  config: RotationLoopConfig;
  startedAt?: string;
  lastTickAt?: string;
  nextTickAt?: string;
  tickCount: number;
  failureCount: number;
  /** Scheduled ticks this process skipped because another process held the lease. */
  skippedDuplicateTicks: number;
  lastLeaseSkippedAt?: string;
  inFlight: boolean;
  lastError?: string;
  lastTick?: RotationTickRecord;
  history: RotationTickRecord[];
  accountsTracked: number;
  endpointsTracked: number;
  lastReport?: {
    source: RotationEventRecord["source"];
    finishedAt: string;
    durationMs: number;
    accountsChecked: number;
    endpointsChecked: number;
    probesFailed: number;
    accounts: Array<{
      accountId: string;
      provider: string;
      action: HealthAction;
      reasonCode: RotationReasonCode;
      healthStatus: string;
      confidence: number;
    }>;
  };
}

interface LoopState {
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
  config: RotationLoopConfig | null;
  startedAt?: string;
  lastTickAt?: string;
  nextTickAt?: string;
  tickCount: number;
  failureCount: number;
  skippedDuplicateTicks: number;
  lastLeaseSkippedAt?: string;
  lastError?: string;
  lastTick?: RotationTickRecord;
  history: RotationTickRecord[];
  inFlight?: Promise<RotationTickResult>;
}

const state: LoopState = {
  running: false,
  config: null,
  tickCount: 0,
  failureCount: 0,
  skippedDuplicateTicks: 0,
  history: []
};

function readBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function readInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Reads the loop configuration from the environment with safe clamps. */
export function readRotationLoopConfig(env: NodeJS.ProcessEnv = process.env): RotationLoopConfig {
  const intervalMs = readInt(env.ALO_ROTATION_LOOP_INTERVAL_MS, 120_000, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
  return {
    enabled: readBool(env.ALO_ROTATION_LOOP_ENABLED, false),
    intervalMs,
    staleMs: readInt(env.ALO_ROTATION_STALE_MS, 300_000, 30_000, 24 * 60 * 60_000),
    initialDelayMs: readInt(env.ALO_ROTATION_INITIAL_DELAY_MS, Math.min(5_000, intervalMs), 0, intervalMs),
    maxAccountsPerTick: readInt(env.ALO_ROTATION_MAX_ACCOUNTS, 25, 1, 100),
    maxEndpointsPerTick: readInt(env.ALO_ROTATION_MAX_ENDPOINTS, 10, 0, 50),
    concurrency: readInt(env.ALO_ROTATION_CONCURRENCY, 3, 1, 8),
    jitterRatio: 0.1
  };
}

function currentConfig(): RotationLoopConfig {
  return state.config ?? readRotationLoopConfig();
}

function clearTimer(): void {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = undefined;
  }
}

function scheduleNext(delayMs: number): void {
  if (!state.running) return;
  clearTimer();
  const config = currentConfig();
  const jitter = 1 + config.jitterRatio * (Math.random() * 2 - 1);
  const delay = Math.max(0, Math.round(delayMs * jitter));
  state.nextTickAt = new Date(Date.now() + delay).toISOString();
  state.timer = setTimeout(() => {
    state.timer = undefined;
    void runScheduledTickWithLease().finally(() => {
      if (state.running) scheduleNext(currentConfig().intervalMs);
    });
  }, delay);
  // Never hold the event loop open on account of the rotation schedule.
  state.timer.unref?.();
}

function pushHistory(record: RotationTickRecord): void {
  state.history.unshift(record);
  if (state.history.length > MAX_HISTORY) state.history = state.history.slice(0, MAX_HISTORY);
}

/**
 * One scheduled tick, fenced by a cross-process lease.
 *
 * Two gateway processes sharing a data directory both schedule timers. Without
 * fencing they would probe the same endpoints twice and write duplicate sweep
 * summaries. The lease makes exactly one process run the sweep per interval; a
 * process that dies leaves an expiring lease, so the next interval is picked up
 * by a survivor. Manual ticks are NOT leased: an operator asking for a sweep must
 * get one, and single-flight still prevents overlap inside a process.
 */
export async function runScheduledTickWithLease(): Promise<RotationTickResult | { accepted: false; ok: false; reason: "already_running" }> {
  const config = currentConfig();
  const lease = tryAcquireLease(
    "rotation-loop-tick",
    Math.max(15_000, config.intervalMs),
    `rotation tick owner pid=${process.pid}`
  );
  if (!lease) {
    state.skippedDuplicateTicks += 1;
    state.lastLeaseSkippedAt = new Date().toISOString();
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        evt: "rotation.tick_skipped_duplicate",
        skippedDuplicateTicks: state.skippedDuplicateTicks
      })
    );
    return { accepted: false, ok: false, reason: "already_running" };
  }
  try {
    return await runRotationTickNow({ source: "scheduled_sweep" });
  } finally {
    await lease.release();
  }
}

async function performTick(
  source: RotationEventRecord["source"],
  includeNeedsReauth: boolean
): Promise<RotationTickResult> {
  const config = currentConfig();
  const startedAt = new Date().toISOString();
  try {
    const report = await runHealthSweep({
      source,
      staleMs: config.staleMs,
      maxAccounts: config.maxAccountsPerTick,
      maxEndpoints: config.maxEndpointsPerTick,
      concurrency: config.concurrency,
      includeNeedsReauth
    });
    state.tickCount += 1;
    state.lastTickAt = report.summary.finishedAt;
    state.lastError = undefined;

    const record: RotationTickRecord = {
      startedAt,
      finishedAt: report.summary.finishedAt,
      ok: true,
      source,
      accountsChecked: report.summary.accountsChecked,
      accountsRecovered: report.summary.accountsRecovered,
      accountsCooledDown: report.summary.accountsCooledDown,
      accountsRequiringReauth: report.summary.accountsRequiringReauth,
      endpointsChecked: report.summary.endpointsChecked,
      durationMs: report.summary.durationMs
    };
    state.lastTick = record;
    pushHistory(record);

    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        evt: "rotation.tick",
        source,
        accountsChecked: record.accountsChecked,
        accountsRecovered: record.accountsRecovered,
        accountsCooledDown: record.accountsCooledDown,
        accountsRequiringReauth: record.accountsRequiringReauth,
        endpointsChecked: record.endpointsChecked,
        durationMs: record.durationMs
      })
    );

    return { accepted: true, ok: true, report };
  } catch (err: any) {
    state.failureCount += 1;
    state.tickCount += 1;
    state.lastTickAt = new Date().toISOString();
    const message = redactSecretsInText(err?.message || "rotation sweep failed");
    state.lastError = message;

    const record: RotationTickRecord = {
      startedAt,
      finishedAt: state.lastTickAt,
      ok: false,
      source,
      accountsChecked: 0,
      accountsRecovered: 0,
      accountsCooledDown: 0,
      accountsRequiringReauth: 0,
      endpointsChecked: 0,
      durationMs: Math.max(0, Date.now() - Date.parse(startedAt)),
      error: message
    };
    state.lastTick = record;
    pushHistory(record);

    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        evt: "rotation.tick_failed",
        source,
        failureCount: state.failureCount,
        error: message
      })
    );
    return { accepted: true, ok: false, error: message };
  }
}

/**
 * Runs one tick immediately. Single-flight: a second caller while a tick is in
 * progress receives the same promise instead of starting a parallel sweep.
 */
export function runRotationTickNow(
  options: {
    source?: RotationEventRecord["source"];
    includeNeedsReauth?: boolean;
    /** Allow a manual tick while the scheduled loop is stopped. */
    force?: boolean;
  } = {}
): Promise<RotationTickResult> {
  if (state.inFlight) return state.inFlight;

  const source = options.source ?? "manual";
  if (!state.running && options.force !== true) {
    return Promise.resolve({ accepted: false, ok: false, reason: "loop_stopped" });
  }

  const promise = performTick(source, options.includeNeedsReauth === true);
  state.inFlight = promise;
  void promise.finally(() => {
    if (state.inFlight === promise) state.inFlight = undefined;
  });
  return promise;
}

/**
 * Starts the scheduled loop. Idempotent.
 * `force: true` starts it even when the environment flag is off (admin action).
 */
export function startRotationLoop(
  options: { force?: boolean; config?: Partial<RotationLoopConfig>; runImmediately?: boolean } = {}
): { started: boolean; reason?: "already_running" | "disabled"; status: RotationLoopStatus } {
  const config: RotationLoopConfig = { ...readRotationLoopConfig(), ...(options.config || {}) };
  if (state.running) {
    return { started: false, reason: "already_running", status: getRotationLoopStatus() };
  }
  if (!config.enabled && options.force !== true) {
    return { started: false, reason: "disabled", status: getRotationLoopStatus() };
  }

  state.running = true;
  state.config = { ...config, enabled: true };
  state.startedAt = new Date().toISOString();
  state.failureCount = 0;
  state.lastError = undefined;

  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      evt: "rotation.loop_started",
      intervalMs: config.intervalMs,
      staleMs: config.staleMs,
      maxAccountsPerTick: config.maxAccountsPerTick,
      maxEndpointsPerTick: config.maxEndpointsPerTick,
      concurrency: config.concurrency
    })
  );

  if (options.runImmediately) {
    void runRotationTickNow({ source: "startup" }).finally(() => {
      if (state.running) scheduleNext(config.intervalMs);
    });
  } else {
    scheduleNext(config.initialDelayMs);
  }

  return { started: true, status: getRotationLoopStatus() };
}

export function stopRotationLoop(): RotationLoopStatus {
  const wasRunning = state.running;
  state.running = false;
  clearTimer();
  state.nextTickAt = undefined;
  if (wasRunning) {
    console.log(JSON.stringify({ ts: new Date().toISOString(), evt: "rotation.loop_stopped" }));
  }
  return getRotationLoopStatus();
}

export function isRotationLoopRunning(): boolean {
  return state.running;
}

export function getRotationLoopStatus(): RotationLoopStatus {
  const config = currentConfig();
  const store = loadGatewayStore();
  const report = getLastHealthSweepReport();

  return {
    running: state.running,
    enabledByFlag: readRotationLoopConfig().enabled,
    config,
    startedAt: state.startedAt,
    lastTickAt: state.lastTickAt,
    nextTickAt: state.nextTickAt,
    tickCount: state.tickCount,
    failureCount: state.failureCount,
    skippedDuplicateTicks: state.skippedDuplicateTicks,
    lastLeaseSkippedAt: state.lastLeaseSkippedAt,
    inFlight: Boolean(state.inFlight),
    lastError: state.lastError,
    lastTick: state.lastTick,
    history: [...state.history],
    accountsTracked: store.accounts.length,
    endpointsTracked: Object.keys(store.rotation.endpointHealth).length,
    lastReport: report
      ? {
          source: report.source,
          finishedAt: report.summary.finishedAt,
          durationMs: report.summary.durationMs,
          accountsChecked: report.summary.accountsChecked,
          endpointsChecked: report.summary.endpointsChecked,
          probesFailed: report.summary.probesFailed,
          accounts: report.accounts.map((a) => ({
            accountId: a.accountId,
            provider: a.provider,
            action: a.action,
            reasonCode: a.reasonCode,
            healthStatus: a.healthStatus,
            confidence: a.confidence
          }))
        }
      : undefined
  };
}

/** Test helper: stops the loop and forgets runtime state (not persisted events). */
export function resetRotationLoopForTests(): void {
  clearTimer();
  state.running = false;
  state.config = null;
  state.startedAt = undefined;
  state.lastTickAt = undefined;
  state.nextTickAt = undefined;
  state.tickCount = 0;
  state.failureCount = 0;
  state.skippedDuplicateTicks = 0;
  state.lastLeaseSkippedAt = undefined;
  state.lastError = undefined;
  state.lastTick = undefined;
  state.history = [];
  state.inFlight = undefined;
}
