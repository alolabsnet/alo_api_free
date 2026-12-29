/**
 * Durable platform job queue persisted in gateway state.
 *
 * Jobs are processed on enqueue and once at startup (queued jobs survive
 * restarts because they live in the state file). Processing is sequential
 * and reentrancy-guarded; handlers are fixed kinds — callers can never
 * supply arbitrary code. Supported kinds:
 * - integration-healthcheck { integrationId }
 * - codeagent-verify        { workspaceId }
 * - agentos-run             { runId }
 */
import crypto from 'node:crypto';
import type { GatewayDatabaseState, PlatformJob } from './types.ts';
import { appendAudit, reloadState, saveState } from './store.ts';
import { withFileLock } from '../core/storage/fileLock.ts';
import { sanitizeLogMessage } from './security.ts';
import { healthCheckIntegration } from './platform.ts';
import { verifyWorkspace } from './codeAgent.ts';
import { executeAgentRun } from './agentOs.ts';

export const JOB_KINDS = ['integration-healthcheck', 'codeagent-verify', 'agentos-run'] as const;
export type PlatformJobKind = (typeof JOB_KINDS)[number];

const MAX_JOBS_RETAINED = 500;
const MAX_JOBS_PER_SWEEP = 5;

function nowIso(): string {
  return new Date().toISOString();
}

export function enqueueJob(
  state: GatewayDatabaseState,
  kind: PlatformJobKind,
  payload: Record<string, unknown>,
  actor: string,
): PlatformJob {
  if (!JOB_KINDS.includes(kind)) {
    throw new Error(`Unknown job kind "${kind}".`);
  }
  const rawScheduled = payload.scheduledAt;
  const scheduledAt = typeof rawScheduled === 'string' && !Number.isNaN(Date.parse(rawScheduled))
    ? new Date(rawScheduled).toISOString()
    : null;
  const rawIdempotencyKey = payload.idempotencyKey;
  if (rawIdempotencyKey !== undefined && (typeof rawIdempotencyKey !== 'string' || rawIdempotencyKey.trim().length < 8 || rawIdempotencyKey.length > 200)) {
    throw new Error('idempotencyKey must be a string between 8 and 200 characters.');
  }
  const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey.trim() : null;
  if (idempotencyKey) {
    const existing = state.platformJobs.find((candidate) => candidate.kind === kind && candidate.idempotencyKey === idempotencyKey);
    if (existing) return existing;
  }
  const job: PlatformJob = {
    id: `job_${crypto.randomUUID().slice(0, 10)}`,
    kind,
    status: 'queued',
    payload,
    result: null,
    error: null,
    actor,
    attempts: 0,
    createdAt: nowIso(),
    startedAt: null,
    finishedAt: null,
    scheduledAt,
    idempotencyKey,
    leaseExpiresAt: null,
  };
  state.platformJobs.unshift(job);
  if (state.platformJobs.length > MAX_JOBS_RETAINED) state.platformJobs.length = MAX_JOBS_RETAINED;
  appendAudit(state, actor, 'platform_job_enqueued', job.id, `${kind} queued`);
  return job;
}

async function runJobHandler(state: GatewayDatabaseState, job: PlatformJob): Promise<Record<string, unknown>> {
  switch (job.kind) {
    case 'integration-healthcheck': {
      const integrationId = String(job.payload.integrationId || '');
      const record = state.integrations.find((i) => i.id === integrationId);
      if (!record) throw new Error(`Integration ${integrationId} is not registered.`);
      const probe = await healthCheckIntegration(record);
      record.lastCheckedAt = probe.checkedAt;
      record.lastCheckStatus = probe.status;
      record.updatedAt = nowIso();
      if (probe.status === 'reachable' && record.verificationStatus === 'inspected') {
        record.verificationStatus = 'integration_verified';
        record.notes = `${record.notes} [Live endpoint probe succeeded at ${probe.checkedAt}.]`;
      }
      return { integrationId, status: probe.status, detail: probe.detail, httpStatus: probe.httpStatus };
    }
    case 'codeagent-verify': {
      const workspaceId = String(job.payload.workspaceId || '');
      if (!workspaceId) throw new Error('codeagent-verify requires a workspaceId.');
      const evidence = await verifyWorkspace(workspaceId);
      const record = state.codeWorkspaces.find((w) => w.id === workspaceId);
      if (record) {
        record.lastVerifyAt = evidence.ranAt;
        record.lastVerifyPassed = evidence.passed;
        record.updatedAt = nowIso();
      }
      return {
        workspaceId,
        passed: evidence.passed,
        ranAt: evidence.ranAt,
        exits: evidence.runs.map((r) => ({ command: r.command, exitCode: r.exitCode, timedOut: r.timedOut })),
      };
    }
    case 'agentos-run': {
      const runId = String(job.payload.runId || '');
      if (!runId) throw new Error('agentos-run requires a runId.');
      const run = await executeAgentRun(state, runId);
      return { runId, runStatus: run.status };
    }
    default:
      throw new Error(`No handler registered for job kind "${job.kind}".`);
  }
}

let processing = false;

/**
 * Process up to MAX_JOBS_PER_SWEEP queued jobs. Safe to call fire-and-forget;
 * concurrent sweeps are coalesced by the reentrancy guard. Returns the
 * number of jobs processed in this sweep.
 */
export async function processDueJobs(): Promise<number> {
  if (processing) return 0;
  processing = true;
  let processed = 0;
  try {
    return await withFileLock('platform-jobs', async () => {
    const state = reloadState();
    // Recover jobs interrupted by a restart: requeue (bounded attempts)
    // instead of leaving them stuck in 'running' forever.
    let recoveredAny = false;
    const recoveryNow = Date.now();
    for (const orphan of state.platformJobs) {
      if (orphan.status !== 'running') continue;
      const leaseMs = orphan.leaseExpiresAt ? Date.parse(orphan.leaseExpiresAt) : Number.NaN;
      // A live lease belongs to another worker. Only expired/missing leases
      // are recovered, preventing duplicate execution across processes.
      if (Number.isFinite(leaseMs) && leaseMs > recoveryNow) continue;
      orphan.leaseExpiresAt = null;
      if (orphan.attempts >= 3) {
        orphan.status = 'failed';
        orphan.error = 'Job exceeded max attempts; recovered as failed after lease expiry.';
        orphan.finishedAt = nowIso();
      } else {
        orphan.status = 'queued';
      }
      recoveredAny = true;
    }
    if (recoveredAny) saveState(state);
    const due = state.platformJobs
      .filter((j) => j.status === 'queued' && (!j.scheduledAt || Date.parse(j.scheduledAt) <= Date.now()))
      .slice(0, MAX_JOBS_PER_SWEEP);
    for (const job of due) {
      job.status = 'running';
      job.attempts += 1;
      job.startedAt = nowIso();
      job.leaseExpiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
      saveState(state);
      try {
        job.result = await runJobHandler(state, job);
        job.status = 'succeeded';
        job.error = null;
      } catch (err) {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message.slice(0, 500) : 'Job failed.';
      }
      job.finishedAt = nowIso();
      job.leaseExpiresAt = null;
      appendAudit(state, job.actor, `platform_job_${job.status}`, job.id, `${job.kind} ${job.status}`);
      saveState(state);
      processed += 1;
    }
    return processed;
    });
  } finally {
    processing = false;
  }
}

/** Fire-and-forget trigger used after enqueuing work from request handlers. */
export function kickJobProcessing(): void {
  void processDueJobs().catch((err) => {
    console.error('[ALO Platform] Background job sweep failed:', err instanceof Error ? err.message : err);
  });
}

// --- Legacy / Control Plane Periodic BackgroundJobScheduler ---

export interface JobRunRecord {
  id: string;
  jobId: string;
  trigger: 'manual' | 'scheduled';
  status: 'success' | 'warning' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
  metrics?: Record<string, number | string | boolean>;
}

export interface BackgroundJobDefinition {
  id: string;
  name: string;
  description: string;
  intervalMs: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'idle' | 'running' | 'success' | 'warning' | 'failed';
  lastSummary: string;
  nextRunAt: string | null;
  runCount: number;
}

export type JobHandler = (
  state: GatewayDatabaseState,
) => Promise<{
  status: 'success' | 'warning' | 'failed';
  summary: string;
  metrics?: Record<string, number | string | boolean>;
}>;

const MAX_HISTORY = 100;

export class BackgroundJobScheduler {
  private jobs = new Map<string, BackgroundJobDefinition>();
  private handlers = new Map<string, JobHandler>();
  private history: JobRunRecord[] = [];
  private timer: NodeJS.Timeout | null = null;
  private activeRuns = new Set<string>();
  private getState: () => GatewayDatabaseState;
  private persistState: (state: GatewayDatabaseState) => void;

  constructor(
    getState: () => GatewayDatabaseState,
    persistState: (state: GatewayDatabaseState) => void,
  ) {
    this.getState = getState;
    this.persistState = persistState;
  }

  register(params: {
    id: string;
    name: string;
    description: string;
    intervalMs: number;
    enabled: boolean;
    handler: JobHandler;
  }): void {
    const existing = this.jobs.get(params.id);
    if (existing) {
      this.handlers.set(params.id, params.handler);
      return;
    }
    this.jobs.set(params.id, {
      id: params.id,
      name: params.name,
      description: params.description,
      intervalMs: params.intervalMs,
      enabled: params.enabled,
      lastRunAt: null,
      lastStatus: 'idle',
      lastSummary: 'Not executed yet.',
      nextRunAt: params.enabled ? new Date(Date.now() + params.intervalMs).toISOString() : null,
      runCount: 0,
    });
    this.handlers.set(params.id, params.handler);
  }

  listJobs(): BackgroundJobDefinition[] {
    return Array.from(this.jobs.values()).map((j) => ({ ...j }));
  }

  listHistory(limit = 40): JobRunRecord[] {
    return this.history.slice(0, Math.min(Math.max(limit, 1), MAX_HISTORY));
  }

  setEnabled(jobId: string, enabled: boolean): BackgroundJobDefinition | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    job.enabled = enabled;
    job.nextRunAt = enabled ? new Date(Date.now() + job.intervalMs).toISOString() : null;
    return { ...job };
  }

  setIntervalMs(jobId: string, intervalMs: number): BackgroundJobDefinition | null {
    const job = this.jobs.get(jobId);
    if (!job || !Number.isFinite(intervalMs) || intervalMs < 60_000) return null;
    job.intervalMs = Math.round(intervalMs);
    job.nextRunAt = job.enabled ? new Date(Date.now() + job.intervalMs).toISOString() : null;
    return { ...job };
  }

  async runJob(jobId: string, trigger: 'manual' | 'scheduled' = 'manual'): Promise<JobRunRecord> {
    const job = this.jobs.get(jobId);
    const handler = this.handlers.get(jobId);
    if (!job || !handler) {
      throw new Error(`Unknown background job: ${jobId}`);
    }
    if (this.activeRuns.has(jobId)) {
      throw new Error(`Job "${job.name}" is already running.`);
    }
    this.activeRuns.add(jobId);
    job.lastStatus = 'running';
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    let status: JobRunRecord['status'] = 'success';
    let summary = '';
    let metrics: JobRunRecord['metrics'];
    try {
      const state = this.getState();
      const result = await handler(state);
      status = result.status;
      summary = sanitizeLogMessage(result.summary);
      metrics = result.metrics;
      this.persistState(state);
    } catch (err) {
      status = 'failed';
      summary = sanitizeLogMessage((err as Error)?.message || 'Job failed.');
    } finally {
      const finished = Date.now();
      const finishedAt = new Date(finished).toISOString();
      job.lastRunAt = finishedAt;
      job.lastStatus = status;
      job.lastSummary = summary;
      job.runCount += 1;
      job.nextRunAt = job.enabled ? new Date(finished + job.intervalMs).toISOString() : null;
      this.activeRuns.delete(jobId);
      const record: JobRunRecord = {
        id: `jobrun_${crypto.randomUUID().slice(0, 8)}`,
        jobId,
        trigger,
        status,
        startedAt,
        finishedAt,
        durationMs: finished - started,
        summary,
        metrics,
      };
      this.history.unshift(record);
      if (this.history.length > MAX_HISTORY) this.history.length = MAX_HISTORY;
      return record;
    }
  }

  startScheduler(tickMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const job of this.jobs.values()) {
        if (!job.enabled || !job.nextRunAt || this.activeRuns.has(job.id)) continue;
        if (Date.parse(job.nextRunAt) <= now) {
          void this.runJob(job.id, 'scheduled').catch(() => undefined);
        }
      }
    }, tickMs);
    this.timer.unref?.();
  }

  stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
