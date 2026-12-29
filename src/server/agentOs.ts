/**
 * AgentOS orchestration: executes declared tool steps sequentially against
 * the tool registry. Consequential tools (flagged requiresApproval) and
 * agents configured to require approval gate the run behind an
 * ApprovalRecord; nothing executes until an admin approves. Every run,
 * step, and decision is persisted in gateway state and audit-logged.
 *
 * This module mutates the passed state object; callers are responsible for
 * persisting via saveState (job handlers and HTTP routes do so).
 */
import crypto from 'node:crypto';
import type { AgentRunRecord, AgentRunStepRecord, GatewayDatabaseState, ToolRecord } from './types.ts';
import { appendAudit } from './store.ts';
import { ALLOWLISTED_COMMANDS, runAllowlistedCommand, verifyWorkspace, writeWorkspaceFile } from './codeAgent.ts';
import type { AllowlistedCommand } from './codeAgent.ts';
import { healthCheckIntegration, isApprovalTransitionValid } from './platform.ts';

const MAX_STEPS = 20;
const DEFAULT_MAX_RUNTIME_MS = 600_000;

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function findTool(state: GatewayDatabaseState, toolName: string): ToolRecord | undefined {
  return state.tools.find((t) => t.name === toolName && t.enabled);
}

export interface CreateRunInput {
  agentId?: string | null;
  task: string;
  steps: { tool: string; args: Record<string, unknown> }[];
  actor: string;
  maxRuntimeMs?: number;
  /** Protocol callers must be approved even when the tool itself is not gated. */
  forceApproval?: boolean;
}

export function createAgentRun(
  state: GatewayDatabaseState,
  input: CreateRunInput,
): { run: AgentRunRecord; approvalRequired: boolean } {
  if (!input.task || input.task.trim().length === 0) {
    throw new Error('A run task description is required.');
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error('A run must declare at least one step.');
  }
  if (input.steps.length > MAX_STEPS) {
    throw new Error(`A run may declare at most ${MAX_STEPS} steps.`);
  }
  const agent = input.agentId ? state.agents.find((a) => a.id === input.agentId && a.status === 'active') : undefined;
  if (input.agentId && !agent) {
    throw new Error(`Agent ${input.agentId} was not found or is not active.`);
  }
  let gated = Boolean(agent?.requiresApproval) || input.forceApproval === true;
  const steps: AgentRunStepRecord[] = input.steps.map((step) => {
    const tool = findTool(state, step.tool);
    if (!tool) {
      throw new Error(`Tool "${step.tool}" is not registered or is disabled.`);
    }
    if (tool.requiresApproval) gated = true;
    const agentToolIds = agent?.toolIds ?? [];
    if (agent && agentToolIds.length > 0 && !agentToolIds.includes(tool.id)) {
      throw new Error(`Tool "${step.tool}" is not permitted for agent ${agent.name}.`);
    }
    return { tool: step.tool, args: step.args || {}, status: 'pending', result: null, error: null };
  });

  const now = new Date().toISOString();
  const run: AgentRunRecord = {
    id: newId('run'),
    agentId: agent?.id ?? null,
    task: input.task,
    status: gated ? 'awaiting_approval' : 'queued',
    steps,
    approvalId: null,
    actor: input.actor,
    createdAt: now,
    updatedAt: now,
    cancelRequested: false,
    maxRuntimeMs: input.maxRuntimeMs ?? agent?.maxRuntimeMs ?? DEFAULT_MAX_RUNTIME_MS,
    error: null,
  };

  if (gated) {
    const approval = {
      id: newId('apr'),
      actionType: 'agentos_run',
      summary: `AgentOS run ${run.id}: ${input.task.slice(0, 160)}`,
      payload: { runId: run.id, steps: steps.map((s) => s.tool) },
      status: 'pending' as const,
      requestedBy: input.actor,
      decidedBy: null,
      decisionNote: '',
      linkedRunId: run.id,
      createdAt: now,
      decidedAt: null,
    };
    state.approvals.unshift(approval);
    run.approvalId = approval.id;
  }

  state.agentRuns.unshift(run);
  if (state.agentRuns.length > 300) state.agentRuns.length = 300;
  appendAudit(state, input.actor, gated ? 'agent_run_created_awaiting_approval' : 'agent_run_created', run.id, run.task.slice(0, 200));
  return { run, approvalRequired: gated };
}

function requireStringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Step argument "${key}" must be a non-empty string.`);
  }
  return value;
}

async function executeStep(state: GatewayDatabaseState, run: AgentRunRecord, step: AgentRunStepRecord): Promise<Record<string, unknown>> {
  switch (step.tool) {
    case 'workspace.write': {
      const workspaceId = requireStringArg(step.args, 'workspaceId');
      const path = requireStringArg(step.args, 'path');
      const content = typeof step.args.content === 'string' ? step.args.content : '';
      const written = writeWorkspaceFile(workspaceId, path, content);
      return { path: written.path, bytes: written.bytes };
    }
    case 'workspace.verify': {
      const workspaceId = requireStringArg(step.args, 'workspaceId');
      const evidence = await verifyWorkspace(workspaceId);
      const record = state.codeWorkspaces.find((w) => w.id === workspaceId);
      if (record) {
        record.lastVerifyAt = evidence.ranAt;
        record.lastVerifyPassed = evidence.passed;
        record.updatedAt = new Date().toISOString();
      }
      return {
        passed: evidence.passed,
        ranAt: evidence.ranAt,
        exits: evidence.runs.map((r) => ({ command: r.command, exitCode: r.exitCode, timedOut: r.timedOut })),
      };
    }
    case 'codeagent.run': {
      const workspaceId = requireStringArg(step.args, 'workspaceId');
      const command = requireStringArg(step.args, 'command') as AllowlistedCommand;
      if (!ALLOWLISTED_COMMANDS.includes(command)) {
        throw new Error(`Command "${command}" is not on the allowlist.`);
      }
      const result = await runAllowlistedCommand(workspaceId, command);
      return {
        command: result.command,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        stdoutExcerpt: result.stdout.slice(0, 2000),
        stderrExcerpt: result.stderr.slice(0, 2000),
      };
    }
    case 'integration.healthcheck': {
      const integrationId = requireStringArg(step.args, 'integrationId');
      const record = state.integrations.find((i) => i.id === integrationId);
      if (!record) throw new Error(`Integration ${integrationId} is not registered.`);
      const probe = await healthCheckIntegration(record);
      record.lastCheckedAt = probe.checkedAt;
      record.lastCheckStatus = probe.status;
      record.updatedAt = new Date().toISOString();
      // A successful probe is the only path that may promote status.
      if (probe.status === 'reachable' && record.verificationStatus === 'inspected') {
        record.verificationStatus = 'integration_verified';
        record.notes = `${record.notes} [Live endpoint probe succeeded at ${probe.checkedAt}.]`;
      }
      return { status: probe.status, detail: probe.detail, httpStatus: probe.httpStatus };
    }
    case 'agentos.delegate': {
      // Agent-to-agent delegation: create and (when not approval-gated)
      // execute a child run inline, bounded in depth and audited.
      const rawDepth = typeof step.args.depth === 'number' ? step.args.depth : 0;
      if (rawDepth > 2) throw new Error('Delegation depth exceeds the maximum of 2.');
      const childStepsRaw = step.args.steps;
      if (!Array.isArray(childStepsRaw)) throw new Error('agentos.delegate requires a steps array.');
      const childSteps = (childStepsRaw as { tool: string; args?: Record<string, unknown> }[]).map((s) => ({
        tool: s.tool,
        args: s.tool === 'agentos.delegate'
          ? { ...(s.args || {}), depth: ((s.args?.depth as number) || 0) + 1 }
          : (s.args || {}),
      }));
      const child = createAgentRun(state, {
        agentId: typeof step.args.agentId === 'string' ? step.args.agentId : null,
        task: requireStringArg(step.args, 'task'),
        steps: childSteps,
        actor: run.actor,
        maxRuntimeMs: run.maxRuntimeMs,
      });
      if (child.approvalRequired) {
        return { childRunId: child.run.id, childStatus: 'awaiting_approval', approvalId: child.run.approvalId };
      }
      const executed = await executeAgentRun(state, child.run.id);
      return { childRunId: executed.id, childStatus: executed.status };
    }
    default:
      throw new Error(`Tool "${step.tool}" has no executor.`);
  }
}

/**
 * Execute a queued run step-by-step. Stops at the first failing step
 * (later steps are marked skipped) so failures are never masked.
 */
export async function executeAgentRun(state: GatewayDatabaseState, runId: string): Promise<AgentRunRecord> {
  const run = state.agentRuns.find((r) => r.id === runId);
  if (!run) throw new Error(`Agent run ${runId} was not found.`);
  if (run.status !== 'queued') return run;

  run.status = 'running';
  run.updatedAt = new Date().toISOString();
  appendAudit(state, run.actor, 'agent_run_started', run.id, run.task.slice(0, 200));

  let failed = false;
  let cancelled = false;
  const startedAtMs = Date.now();
  for (const step of run.steps) {
    if (failed || cancelled) {
      step.status = 'skipped';
      continue;
    }
    if (run.cancelRequested) {
      cancelled = true;
      step.status = 'skipped';
      continue;
    }
    if (Date.now() - startedAtMs >= run.maxRuntimeMs) {
      failed = true;
      run.error = `Run exceeded its max runtime of ${run.maxRuntimeMs}ms before step "${step.tool}".`;
      step.status = 'skipped';
      continue;
    }
    step.status = 'running';
    try {
      step.result = await executeStep(state, run, step);
      step.status = 'succeeded';
    } catch (err) {
      step.status = 'failed';
      step.error = err instanceof Error ? err.message.slice(0, 500) : 'Step failed.';
      failed = true;
    }
  }
  run.status = cancelled ? 'cancelled' : failed ? 'failed' : 'succeeded';
  run.updatedAt = new Date().toISOString();
  appendAudit(state, run.actor, cancelled ? 'agent_run_cancelled' : failed ? 'agent_run_failed' : 'agent_run_succeeded', run.id, run.task.slice(0, 200));
  return run;
}

/** Cancel a run. Queued/awaiting runs cancel immediately; a running run is
 * flagged and stops at the next step boundary (steps are atomic). */
export function cancelAgentRun(state: GatewayDatabaseState, runId: string, actor: string): AgentRunRecord {
  const run = state.agentRuns.find((r) => r.id === runId);
  if (!run) throw new Error(`Agent run ${runId} was not found.`);
  if (['succeeded', 'failed', 'rejected', 'cancelled'].includes(run.status)) {
    throw new Error(`Run in status "${run.status}" cannot be cancelled.`);
  }
  if (run.status === 'running') {
    run.cancelRequested = true;
  } else {
    run.status = 'cancelled';
  }
  run.updatedAt = new Date().toISOString();
  appendAudit(state, actor, 'agent_run_cancelled', run.id, run.task.slice(0, 200));
  return run;
}

export interface DecideApprovalResult {
  approvalId: string;
  status: 'approved' | 'rejected';
  linkedRunId: string | null;
  runStatus: string | null;
}

/** Decide a pending approval. If linked to a run, approval queues it for execution. */
export function decideApproval(
  state: GatewayDatabaseState,
  approvalId: string,
  decision: 'approved' | 'rejected',
  actor: string,
  note = '',
): DecideApprovalResult {
  const approval = state.approvals.find((a) => a.id === approvalId);
  if (!approval) throw new Error(`Approval ${approvalId} was not found.`);
  if (!isApprovalTransitionValid(approval.status, decision)) {
    throw new Error(`Approval in status "${approval.status}" cannot be decided as "${decision}".`);
  }
  const now = new Date().toISOString();
  approval.status = decision;
  approval.decidedBy = actor;
  approval.decisionNote = note.slice(0, 500);
  approval.decidedAt = now;

  let runStatus: string | null = null;
  if (approval.linkedRunId) {
    const run = state.agentRuns.find((r) => r.id === approval.linkedRunId);
    if (run && run.status === 'awaiting_approval') {
      run.status = decision === 'approved' ? 'queued' : 'rejected';
      run.updatedAt = now;
      runStatus = run.status;
    }
  }
  appendAudit(state, actor, decision === 'approved' ? 'approval_granted' : 'approval_rejected', approval.id, approval.summary.slice(0, 200));
  return { approvalId: approval.id, status: decision, linkedRunId: approval.linkedRunId, runStatus };
}
