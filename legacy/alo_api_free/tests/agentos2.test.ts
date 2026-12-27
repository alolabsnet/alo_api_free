import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state + code-workspace roots BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-agentos2-test-'));
const tmpCodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-code-ws2-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.ALO_CODE_WORKSPACE_ROOT = tmpCodeRoot;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'agentos2-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { loadState, saveState, appendRequestLog } = await import('../src/server/store.ts');
const codeAgent = await import('../src/server/codeAgent.ts');
const agentOs = await import('../src/server/agentOs.ts');
const jobs = await import('../src/server/jobs.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'agentos2-test-admin-passcode' }),
  });
  assert.equal(login.status, 200);
  adminToken = ((await login.json()) as { token: string }).token;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
  fs.rmSync(tmpCodeRoot, { recursive: true, force: true });
});

async function adminReq(pathname: string, init: RequestInit = {}) {
  const resp = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
      ...((init.headers as Record<string, string>) || {}),
    },
  });
  const text = await resp.text();
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: resp.status, body: body as Record<string, unknown> };
}

test('delegate: parent run creates and executes a child run inline', async () => {
  const state = loadState();
  codeAgent.ensureWorkspaceDir('ws_del');
  const { run } = agentOs.createAgentRun(state, {
    task: 'parent task',
    steps: [{
      tool: 'agentos.delegate',
      args: {
        task: 'write greeting file',
        steps: [{ tool: 'workspace.write', args: { workspaceId: 'ws_del', path: 'greeting.txt', content: 'from child' } }],
      },
    }],
    actor: 'tester',
  });
  saveState(state);
  const executed = await agentOs.executeAgentRun(state, run.id);
  assert.equal(executed.status, 'succeeded');
  assert.equal(codeAgent.readWorkspaceFile('ws_del', 'greeting.txt'), 'from child');
  const child = state.agentRuns.find((r) => r.task === 'write greeting file');
  assert.ok(child);
  assert.equal(child.status, 'succeeded');

  // Depth guard: a delegate step at depth 3 must fail the step, not recurse.
  const { run: deepRun } = agentOs.createAgentRun(state, {
    task: 'too deep',
    steps: [{ tool: 'agentos.delegate', args: { task: 'x', depth: 3, steps: [{ tool: 'workspace.write', args: { workspaceId: 'ws_del', path: 'nope.txt', content: 'x' } }] } }],
    actor: 'tester',
  });
  saveState(state);
  const deep = await agentOs.executeAgentRun(state, deepRun.id);
  assert.equal(deep.status, 'failed');
  assert.match(deep.steps[0].error || '', /depth/);
});

test('deadline: a run with maxRuntimeMs=0 fails before its first step with an explicit reason', async () => {
  const state = loadState();
  if (!state.agents.some((a) => a.id === 'agent_deadline_test')) {
    state.agents.push({
      id: 'agent_deadline_test', name: 'Deadline Agent', modelAlias: 'alo-auto',
      toolIds: [], requiresApproval: false, status: 'active', maxRuntimeMs: 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    } as never);
  }
  const { run } = agentOs.createAgentRun(state, {
    agentId: 'agent_deadline_test',
    task: 'should time out immediately',
    steps: [{ tool: 'workspace.write', args: { workspaceId: 'ws_deadline', path: 'x.txt', content: 'x' } }],
    actor: 'tester',
  });
  saveState(state);
  const executed = await agentOs.executeAgentRun(state, run.id);
  assert.equal(executed.status, 'failed');
  assert.match(executed.error || '', /max runtime/);
  assert.equal(executed.steps[0].status, 'skipped');
  assert.equal(fs.existsSync(path.join(codeAgent.workspaceDir('ws_deadline'), 'x.txt')), false);
});

test('cancellation flag: executor stops at the next step boundary and marks the run cancelled', async () => {
  const state = loadState();
  codeAgent.ensureWorkspaceDir('ws_cancel_flag');
  const { run } = agentOs.createAgentRun(state, {
    task: 'cancel me',
    steps: [
      { tool: 'workspace.write', args: { workspaceId: 'ws_cancel_flag', path: 'a.txt', content: 'a' } },
      { tool: 'workspace.write', args: { workspaceId: 'ws_cancel_flag', path: 'b.txt', content: 'b' } },
    ],
    actor: 'tester',
  });
  const stored = state.agentRuns.find((r) => r.id === run.id)!;
  stored.cancelRequested = true;
  saveState(state);
  const executed = await agentOs.executeAgentRun(state, run.id);
  assert.equal(executed.status, 'cancelled');
  assert.ok(executed.steps.every((s) => s.status === 'skipped'));
  assert.equal(fs.existsSync(path.join(codeAgent.workspaceDir('ws_cancel_flag'), 'a.txt')), false);
});

test('scheduling: past-due jobs run, future jobs stay queued', async () => {
  const state = loadState();
  const past = jobs.enqueueJob(state, 'integration-healthcheck', {
    integrationId: 'missing-integration',
    scheduledAt: new Date(Date.now() - 1000).toISOString(),
  }, 'tester');
  const future = jobs.enqueueJob(state, 'integration-healthcheck', {
    integrationId: 'pocket-tts',
    scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
  }, 'tester');
  assert.ok(past.scheduledAt);
  assert.ok(future.scheduledAt);
  saveState(state);
  await jobs.processDueJobs();
  const after = loadState();
  assert.equal(after.platformJobs.find((j) => j.id === past.id)?.status, 'failed');
  assert.equal(after.platformJobs.find((j) => j.id === future.id)?.status, 'queued');
});

test('HTTP cancel: a cancelled awaiting-approval run stays cancelled even after approval', async () => {
  const ws = await adminReq('/admin/code-agent/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Cancel Probe' }) });
  assert.equal(ws.status, 201);
  const wsId = (ws.body.workspace as Record<string, unknown>).id as string;

  const created = await adminReq('/admin/platform/runs', {
    method: 'POST',
    body: JSON.stringify({ task: 'gated cancel probe', steps: [{ tool: 'codeagent.run', args: { workspaceId: wsId, command: 'node-version' } }] }),
  });
  assert.equal(created.status, 201);
  const run = created.body.run as Record<string, unknown>;
  assert.equal(run.status, 'awaiting_approval');

  const cancelledResp = await adminReq(`/admin/platform/runs/${String(run.id)}/cancel`, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(cancelledResp.status, 200);
  assert.equal((cancelledResp.body.run as Record<string, unknown>).status, 'cancelled');

  const decided = await adminReq(`/admin/platform/approvals/${String(run.approvalId)}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'approved' }),
  });
  assert.equal(decided.status, 200);
  const finalRun = (await adminReq(`/admin/platform/runs/${String(run.id)}`)).body.run as Record<string, unknown>;
  assert.equal(finalRun.status, 'cancelled');

  const recancel = await adminReq(`/admin/platform/runs/${String(run.id)}/cancel`, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(recancel.status, 400);
});

test('metrics endpoint aggregates the bounded request logs and requires admin', async () => {
  const anon = await fetch(`${baseUrl}/admin/platform/metrics`);
  assert.equal(anon.status, 401);

  const state = loadState();
  appendRequestLog(state, {
    id: 'log_metrics_1', keyId: 'key_metrics_test', requestedModel: 'alo-auto',
    inputTokens: 10, outputTokens: 5, httpStatus: 200, latencyMs: 120, streamed: true,
    timestamp: new Date().toISOString(),
  } as never);
  appendRequestLog(state, {
    id: 'log_metrics_2', keyId: 'key_metrics_test', requestedModel: 'alo-auto',
    inputTokens: 0, outputTokens: 0, httpStatus: 500, latencyMs: 300, streamed: false,
    timestamp: new Date().toISOString(),
  } as never);
  saveState(state);

  const { status, body } = await adminReq('/admin/platform/metrics');
  assert.equal(status, 200);
  const window = body.window as Record<string, unknown>;
  assert.ok(Number(window.total) >= 2);
  const classes = body.statusClasses as Record<string, number>;
  assert.ok(classes['5xx'] >= 1);
  assert.ok(Number((body.tokens as Record<string, unknown>).input) >= 10);
  assert.ok(Number(body.avgLatencyMs) >= 0);
  assert.equal(typeof body.errorRate, 'number');
});
