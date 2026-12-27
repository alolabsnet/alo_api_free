import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state + code-workspace roots BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-platform-test-'));
const tmpCodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-code-ws-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.ALO_CODE_WORKSPACE_ROOT = tmpCodeRoot;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'platform-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { computeQuotaBalances, isApprovalTransitionValid, seedIntegrations, seedTools } = await import('../src/server/platform.ts');
const { appendRequestLog, loadState } = await import('../src/server/store.ts');
const codeAgent = await import('../src/server/codeAgent.ts');
const { createAgentRun, decideApproval } = await import('../src/server/agentOs.ts');
const { selectRoutingCandidates } = await import('../src/server/router.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';
let loopbackUrl = '';
let loopbackServer: http.Server;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // A real local endpoint standing in for an integration worker (e.g. Pocket TTS).
  loopbackServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => loopbackServer.listen(0, '127.0.0.1', resolve));
  loopbackUrl = `http://127.0.0.1:${(loopbackServer.address() as AddressInfo).port}/health`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'platform-test-admin-passcode' }),
  });
  assert.equal(login.status, 200);
  const session = (await login.json()) as { token: string };
  assert.ok(session.token.startsWith('alo_sess_'));
  adminToken = session.token;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => loopbackServer.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
  fs.rmSync(tmpCodeRoot, { recursive: true, force: true });
});

async function adminReq(pathname: string, init: RequestInit = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
    ...((init.headers as Record<string, string>) || {}),
  };
  const resp = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
  const text = await resp.text();
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: resp.status, body: body as Record<string, unknown> };
}

async function pollUntil<T>(fn: () => Promise<T>, predicate: (v: T) => boolean, label: string, timeoutMs = 45_000): Promise<T> {
  const start = Date.now();
  let last: T;
  while (Date.now() - start < timeoutMs) {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(`Timed out waiting for ${label}`);
  return last!;
}

const passingPackageJson = JSON.stringify({
  name: 'probe-workspace',
  private: true,
  scripts: {
    test: 'node -e "process.exit(0)"',
    lint: 'node -e "process.exit(0)"',
  },
});
const failingPackageJson = JSON.stringify({
  name: 'probe-workspace-fail',
  private: true,
  scripts: {
    test: 'node -e "process.exit(1)"',
    lint: 'node -e "process.exit(0)"',
  },
});

// ---------- Pure platform logic ----------

test('computeQuotaBalances aggregates grants, consumption, and adjustments', () => {
  const balances = computeQuotaBalances([
    { id: '1', apiKeyId: 'k1', kind: 'grant', deltaTokens: 1000, reason: '', refType: '', refId: '', actor: 'admin', createdAt: '' },
    { id: '2', apiKeyId: 'k1', kind: 'consume', deltaTokens: -250, reason: '', refType: '', refId: '', actor: 'gateway', createdAt: '' },
    { id: '3', apiKeyId: 'k1', kind: 'adjustment', deltaTokens: -50, reason: '', refType: '', refId: '', actor: 'admin', createdAt: '' },
    { id: '4', apiKeyId: 'k2', kind: 'consume', deltaTokens: -10, reason: '', refType: '', refId: '', actor: 'gateway', createdAt: '' },
  ]);
  const k1 = balances.get('k1')!;
  assert.equal(k1.grantedTokens, 1000);
  assert.equal(k1.consumedTokens, 250);
  assert.equal(k1.adjustmentTokens, -50);
  assert.equal(k1.netTokens, 700);
  assert.equal(k1.entries, 3);
  assert.equal(balances.get('k2')!.netTokens, -10);
});

test('approval transitions: only pending approvals can be decided', () => {
  assert.equal(isApprovalTransitionValid('pending', 'approved'), true);
  assert.equal(isApprovalTransitionValid('pending', 'rejected'), true);
  assert.equal(isApprovalTransitionValid('approved', 'rejected'), false);
  assert.equal(isApprovalTransitionValid('rejected', 'approved'), false);
  assert.equal(isApprovalTransitionValid('pending', 'pending'), false);
});

test('integration registry seeds all seven mandatory integrations as inspected, disabled', () => {
  const integrations = seedIntegrations();
  const byId = new Map(integrations.map((i) => [i.id, i]));
  const expected: Record<string, string> = {
    'pocket-tts': 'Voice Studio',
    'v2-video': 'Video Factory',
    photocraft: 'Image Studio',
    fluidvoice: 'Desktop Dictation',
    freefall: 'Computer Agent',
    affine: 'Knowledge Workspace',
    signudoc: 'E-Sign',
  };
  for (const [id, surface] of Object.entries(expected)) {
    const record = byId.get(id);
    assert.ok(record, `missing integration ${id}`);
    assert.equal(record.surface, surface);
    assert.equal(record.verificationStatus, 'inspected');
    assert.equal(record.enabled, false);
    assert.ok(record.license.length > 0);
    assert.ok(record.notes.length > 50, `${id} must carry inspection evidence`);
  }
});

test('seeded builtin tools include an approval-gated codeagent.run', () => {
  const tools = seedTools();
  const run = tools.find((t) => t.name === 'codeagent.run');
  assert.ok(run);
  assert.equal(run.requiresApproval, true);
  assert.ok(tools.some((t) => t.name === 'workspace.write'));
  assert.ok(tools.some((t) => t.name === 'workspace.verify'));
  assert.ok(tools.some((t) => t.name === 'integration.healthcheck'));
});

// ---------- Store ledger hook ----------

test('appendRequestLog writes a signed consume entry to the quota ledger', () => {
  const state = loadState();
  const before = (state.quotaLedger || []).filter((e) => e.apiKeyId === 'key_platform_test').length;
  appendRequestLog(state, {
    id: 'log_platform_test_1', keyId: 'key_platform_test', requestedModel: 'alo-auto',
    inputTokens: 12, outputTokens: 8, timestamp: new Date().toISOString(),
  } as never);
  const entries = (state.quotaLedger || []).filter((e) => e.apiKeyId === 'key_platform_test');
  assert.equal(entries.length, before + 1);
  assert.equal(entries[0].kind, 'consume');
  assert.equal(entries[0].deltaTokens, -20);
  // Zero-token logs must not create ledger noise.
  const countBefore = state.quotaLedger.length;
  appendRequestLog(state, {
    id: 'log_platform_test_2', keyId: 'key_platform_test', requestedModel: 'alo-auto',
    inputTokens: 0, outputTokens: 0, timestamp: new Date().toISOString(),
  } as never);
  assert.equal(state.quotaLedger.length, countBefore);
});

// ---------- Code Agent workspace service (real FS + real commands) ----------

test('code agent workspace: contained write/read/list and escape rejection', () => {
  codeAgent.writeWorkspaceFile('ws_unit1', 'src/hello.txt', 'hello contained world');
  assert.equal(codeAgent.readWorkspaceFile('ws_unit1', 'src/hello.txt'), 'hello contained world');
  assert.ok(codeAgent.listWorkspaceFiles('ws_unit1').includes('src/hello.txt'));
  assert.throws(() => codeAgent.writeWorkspaceFile('ws_unit1', '../escape.txt', 'x'), /escapes the workspace/);
  assert.throws(() => codeAgent.writeWorkspaceFile('ws_unit1', '/etc/passwd', 'x'), /Absolute paths/);
  assert.throws(() => codeAgent.readWorkspaceFile('ws_unit1', '../../etc/hosts'), /escapes the workspace/);
});

test('code agent commands: allowlisted node-version runs with real evidence', async () => {
  const result = await codeAgent.runAllowlistedCommand('ws_unit1', 'node-version');
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout.trim(), /^v\d+\.\d+\.\d+/);
  assert.throws(() => codeAgent.workspaceDir('../evil'), /Invalid workspace id/);
});

test('workspace verification actually runs npm test/lint and reports pass/fail honestly', async () => {
  codeAgent.writeWorkspaceFile('ws_pass', 'package.json', passingPackageJson);
  const passEvidence = await codeAgent.verifyWorkspace('ws_pass');
  assert.equal(passEvidence.passed, true);
  assert.equal(passEvidence.runs.length, 2);
  assert.ok(passEvidence.runs.every((r) => r.exitCode === 0));

  codeAgent.writeWorkspaceFile('ws_fail', 'package.json', failingPackageJson);
  const failEvidence = await codeAgent.verifyWorkspace('ws_fail');
  assert.equal(failEvidence.passed, false);
  const testRun = failEvidence.runs.find((r) => r.command === 'npm-test');
  assert.equal(testRun?.exitCode, 1);
});

// ---------- Router capability-kind guard ----------

test('router never selects non-chat-kind models for chat inference', () => {
  const state = loadState();
  const target = state.models.find((m) => m.enabled && m.id !== 'tts:probe');
  assert.ok(target, 'seed state must contain an enabled model');
  const originalKind = target.kind;
  target.kind = 'tts';
  try {
    const selection = selectRoutingCandidates(state, {
      requestedModel: target.id,
      estimatedInputTokens: 10,
      requiredCapabilities: { toolCalling: false, vision: false, streaming: false, structuredOutput: false, reasoning: false },
    } as never);
    assert.ok(
      selection.rejectedReasons.some((r) => r.modelId === target.id && /not eligible for chat routing/.test(r.reason)),
      'tts-kind model must be rejected with an explicit reason',
    );
    assert.ok(!selection.candidates.some((c) => c.model.id === target.id));
  } finally {
    target.kind = originalKind;
  }
});

// ---------- AgentOS pure orchestration rules ----------

test('createAgentRun rejects unregistered tools; decideApproval rejects terminal re-decision', () => {
  const state = loadState();
  assert.throws(
    () => createAgentRun(state, { task: 'x', steps: [{ tool: 'nope.nope', args: {} }], actor: 'tester' }),
    /not registered or is disabled/,
  );
  const fakeState = {
    approvals: [{
      id: 'apr_x', actionType: 'agentos_run', summary: 's', payload: {}, status: 'approved',
      requestedBy: 'a', decidedBy: 'b', decisionNote: '', linkedRunId: null, createdAt: '', decidedAt: '',
    }],
    agentRuns: [],
  } as never;
  assert.throws(() => decideApproval(fakeState, 'apr_x', 'rejected', 'tester'), /cannot be decided/);
});

// ---------- HTTP flows ----------

test('platform overview requires admin and reports seeded integration evidence', async () => {
  const anon = await fetch(`${baseUrl}/admin/platform/overview`);
  assert.equal(anon.status, 401);
  const { status, body } = await adminReq('/admin/platform/overview');
  assert.equal(status, 200);
  assert.equal(body.integrationsByStatus && (body.integrationsByStatus as Record<string, number>).inspected, 7);
  assert.equal(typeof body.pendingApprovals, 'number');
});

test('organizations: create with unique slugs', async () => {
  const first = await adminReq('/admin/platform/organizations', { method: 'POST', body: JSON.stringify({ name: 'Acme Labs' }) });
  assert.equal(first.status, 201);
  const second = await adminReq('/admin/platform/organizations', { method: 'POST', body: JSON.stringify({ name: 'Acme Labs' }) });
  assert.equal(second.status, 201);
  const slugs = new Set([(first.body.organization as Record<string, unknown>).slug, (second.body.organization as Record<string, unknown>).slug]);
  assert.equal(slugs.size, 2);
});

test('quota adjust writes an auditable ledger entry and balance', async () => {
  const created = await adminReq('/admin/keys', {
    method: 'POST',
    body: JSON.stringify({ name: 'platform-test-key', ownerLabel: 'Platform Tests' }),
  });
  assert.equal(created.status, 201);
  const keyId = (created.body.apiKey as Record<string, unknown>).id as string;
  const adjusted = await adminReq('/admin/platform/quota/adjust', {
    method: 'POST',
    body: JSON.stringify({ apiKeyId: keyId, deltaTokens: 1000, reason: 'test grant' }),
  });
  assert.equal(adjusted.status, 201);
  const balance = adjusted.body.balance as Record<string, number>;
  assert.equal(balance.netTokens, 1000);
  assert.equal(balance.grantedTokens, 0);
  assert.equal(balance.adjustmentTokens, 1000);
  const missing = await adminReq('/admin/platform/quota/adjust', {
    method: 'POST',
    body: JSON.stringify({ apiKeyId: 'key_missing', deltaTokens: 5, reason: 'x' }),
  });
  assert.equal(missing.status, 404);
});

test('code agent HTTP flow: create workspace, write files, verify, allowlist enforced', async () => {
  const created = await adminReq('/admin/code-agent/workspaces', { method: 'POST', body: JSON.stringify({ name: 'HTTP Probe WS' }) });
  assert.equal(created.status, 201);
  const wsId = (created.body.workspace as Record<string, unknown>).id as string;

  const write = await adminReq(`/admin/code-agent/workspaces/${wsId}/files`, {
    method: 'POST',
    body: JSON.stringify({ path: 'package.json', content: passingPackageJson }),
  });
  assert.equal(write.status, 201);

  const escape = await adminReq(`/admin/code-agent/workspaces/${wsId}/files`, {
    method: 'POST',
    body: JSON.stringify({ path: '../escape.txt', content: 'x' }),
  });
  assert.equal(escape.status, 400);

  const verify = await adminReq(`/admin/code-agent/workspaces/${wsId}/verify`, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(verify.status, 200);
  assert.equal((verify.body.evidence as Record<string, unknown>).passed, true);

  const run = await adminReq(`/admin/code-agent/workspaces/${wsId}/run`, { method: 'POST', body: JSON.stringify({ command: 'node-version' }) });
  assert.equal(run.status, 200);
  assert.equal(((run.body.result as Record<string, unknown>).exitCode), 0);

  const badRun = await adminReq(`/admin/code-agent/workspaces/${wsId}/run`, { method: 'POST', body: JSON.stringify({ command: 'rm -rf /' }) });
  assert.equal(badRun.status, 400);
});

test('AgentOS: ungated run executes steps; gated run waits for approval; rejection blocks execution', async () => {
  const created = await adminReq('/admin/code-agent/workspaces', { method: 'POST', body: JSON.stringify({ name: 'AgentOS WS' }) });
  assert.equal(created.status, 201);
  const wsId = (created.body.workspace as Record<string, unknown>).id as string;
  await adminReq(`/admin/code-agent/workspaces/${wsId}/files`, {
    method: 'POST',
    body: JSON.stringify({ path: 'package.json', content: passingPackageJson }),
  });

  // Ungated step (workspace.write) executes without approval.
  const ungated = await adminReq('/admin/platform/runs', {
    method: 'POST',
    body: JSON.stringify({ task: 'write greeting', steps: [{ tool: 'workspace.write', args: { workspaceId: wsId, path: 'hello.txt', content: 'hi agent' } }] }),
  });
  assert.equal(ungated.status, 201);
  assert.equal(ungated.body.approvalRequired, false);
  const ungatedRunId = (ungated.body.run as Record<string, unknown>).id as string;
  const ungatedFinal = await pollUntil(
    async () => (await adminReq(`/admin/platform/runs/${ungatedRunId}`)).body.run as Record<string, unknown>,
    (run) => ['succeeded', 'failed'].includes(String(run.status)),
    'ungated run completion',
  );
  assert.equal(ungatedFinal.status, 'succeeded');

  // Gated step (codeagent.run) must wait for approval, then execute on approve.
  const gated = await adminReq('/admin/platform/runs', {
    method: 'POST',
    body: JSON.stringify({ task: 'run the test suite', steps: [{ tool: 'codeagent.run', args: { workspaceId: wsId, command: 'npm-test' } }] }),
  });
  assert.equal(gated.status, 201);
  assert.equal(gated.body.approvalRequired, true);
  const gatedRun = gated.body.run as Record<string, unknown>;
  assert.equal(gatedRun.status, 'awaiting_approval');
  const approvalId = gatedRun.approvalId as string;

  const decided = await adminReq(`/admin/platform/approvals/${approvalId}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'approved', note: 'test approval' }),
  });
  assert.equal(decided.status, 200);
  assert.equal((decided.body.result as Record<string, unknown>).runStatus, 'queued');

  const gatedFinal = await pollUntil(
    async () => (await adminReq(`/admin/platform/runs/${gatedRun.id}`)).body.run as Record<string, unknown>,
    (run) => ['succeeded', 'failed'].includes(String(run.status)),
    'gated run completion',
    60_000,
  );
  assert.equal(gatedFinal.status, 'succeeded');
  const steps = gatedFinal.steps as Record<string, unknown>[];
  assert.equal(steps[0].status, 'succeeded');

  // Rejected approval: run is rejected and no step executes.
  const rejected = await adminReq('/admin/platform/runs', {
    method: 'POST',
    body: JSON.stringify({ task: 'run tests again', steps: [{ tool: 'codeagent.run', args: { workspaceId: wsId, command: 'npm-test' } }] }),
  });
  const rejectedRun = rejected.body.run as Record<string, unknown>;
  const rejectDecide = await adminReq(`/admin/platform/approvals/${rejectedRun.approvalId}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'rejected' }),
  });
  assert.equal(rejectDecide.status, 200);
  const rejectedFinal = (await adminReq(`/admin/platform/runs/${rejectedRun.id}`)).body.run as Record<string, unknown>;
  assert.equal(rejectedFinal.status, 'rejected');
  assert.equal((rejectedFinal.steps as Record<string, unknown>[])[0].status, 'pending');
});

test('integration healthcheck: unconfigured stays inspected; live probe promotes to integration_verified', async () => {
  const enqueue = async () => {
    const resp = await adminReq('/admin/platform/jobs', {
      method: 'POST',
      body: JSON.stringify({ kind: 'integration-healthcheck', payload: { integrationId: 'pocket-tts' } }),
    });
    assert.equal(resp.status, 201);
    const jobId = (resp.body.job as Record<string, unknown>).id as string;
    return pollUntil(
      async () => {
        const list = (await adminReq('/admin/platform/jobs')).body.jobs as Record<string, unknown>[];
        return list.find((j) => j.id === jobId) as Record<string, unknown>;
      },
      (job) => job.status === 'succeeded' || job.status === 'failed',
      'healthcheck job completion',
    );
  };

  const before = await enqueue();
  assert.equal(before.status, 'succeeded');
  assert.equal((before.result as Record<string, unknown>).status, 'unconfigured');

  const patched = await adminReq('/admin/platform/integrations/pocket-tts', {
    method: 'PATCH',
    body: JSON.stringify({ endpoint: loopbackUrl, enabled: true }),
  });
  assert.equal(patched.status, 200);
  assert.equal((patched.body.integration as Record<string, unknown>).verificationStatus, 'inspected',
    'configuring an endpoint must not by itself promote verification status');

  const afterProbe = await enqueue();
  assert.equal(afterProbe.status, 'succeeded');
  assert.equal((afterProbe.result as Record<string, unknown>).status, 'reachable');

  const list = (await adminReq('/admin/platform/integrations')).body.integrations as Record<string, unknown>[];
  const pocket = list.find((i) => i.id === 'pocket-tts')!;
  assert.equal(pocket.verificationStatus, 'integration_verified');
  assert.equal(pocket.lastCheckStatus, 'reachable');
});

test('tool registry: duplicate names conflict; builtin test reports reachable', async () => {
  const dup = await adminReq('/admin/platform/tools', {
    method: 'POST',
    body: JSON.stringify({ name: 'workspace.write', kind: 'http', endpoint: 'http://127.0.0.1:9/x' }),
  });
  assert.equal(dup.status, 409);
  const tested = await adminReq('/admin/platform/tools/tool_workspace_write/test', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(tested.status, 200);
  assert.equal(tested.body.reachable, true);
});
