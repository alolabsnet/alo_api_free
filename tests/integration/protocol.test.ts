import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminHeaders, startTestServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

before(async () => { server = await startTestServer(); });
after(async () => { await server.stop(); });

async function expectStatus(response: Response, status: number): Promise<void> {
  if (response.status !== status) assert.fail(`expected ${status}, received ${response.status}: ${await response.text()}`);
}

async function json(response: Response): Promise<any> {
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`Non-JSON response (${response.status}): ${text}`); }
}

async function waitForRun(id: string): Promise<any> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const response = await fetch(`${server.baseUrl}/admin/platform/runs/${id}`, { headers: adminHeaders(server) });
    const body = await json(response);
    if (['succeeded', 'failed', 'cancelled'].includes(body.run?.status)) return body.run;
    if (Date.now() > deadline) throw new Error(`run ${id} did not finish: ${JSON.stringify(body)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test('MCP and A2A execute real approved AgentOS work with tenant isolation', async () => {
  const anonymous = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
  });
  assert.equal(anonymous.status, 401);
  const anonymousCard = await fetch(`${server.baseUrl}/.well-known/agent-card.json`);
  assert.equal(anonymousCard.status, 401);

  const agentResponse = await fetch(`${server.baseUrl}/admin/platform/agents`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'Protocol tenant agent', toolIds: ['tool_workspace_write'], capabilities: ['tools'], tenantId: 'tenant-a' }),
  });
  await expectStatus(agentResponse, 201);
  const agent = ((await agentResponse.json()) as { agent: { id: string } }).agent;

  const keyResponse = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'protocol-tools-key', scopes: ['tools'], tenantId: 'tenant-a' }),
  });
  assert.equal(keyResponse.status, 201);
  const keyBody = await json(keyResponse);
  const keyHeaders = { authorization: `Bearer ${keyBody.secret}`, 'content-type': 'application/json', 'x-alo-agent-id': agent.id };

  const initialized = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: adminHeaders(server), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
  });
  assert.equal(initialized.status, 200);
  assert.equal((await json(initialized)).result.serverInfo.name, 'alo-agentos');

  const listed = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  assert.equal(listed.status, 200);
  const tools = (await json(listed)).result.tools as Array<{ name: string }>;
  assert.deepEqual(tools.map((tool) => tool.name), ['workspace.write']);

  const denied = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'codeagent.run', arguments: { workspaceId: 'proto_workspace', command: 'node-version' } } }),
  });
  assert.equal(denied.status, 403);
  assert.equal((await json(denied)).error.data.code, 'tool_not_allowed');

  const call = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'workspace.write', arguments: { workspaceId: 'proto_workspace', path: 'hello.txt', content: 'real MCP write' } } }),
  });
  await expectStatus(call, 202);
  const callBody = await json(call);
  const runId = callBody.result._meta.runId as string;
  const approvalId = callBody.result._meta.approvalId as string;
  assert.equal(callBody.result._meta.status, 'awaiting_approval');
  assert.equal(fs.existsSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'hello.txt')), false);

  const approved = await fetch(`${server.baseUrl}/admin/platform/approvals/${approvalId}/decide`, {
    method: 'POST', headers: adminHeaders(server), body: JSON.stringify({ decision: 'approved' }),
  });
  await expectStatus(approved, 200);
  const finished = await waitForRun(runId);
  assert.equal(finished.status, 'succeeded');
  assert.equal(fs.readFileSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'hello.txt'), 'utf8'), 'real MCP write');

  const auditResponse = await fetch(`${server.baseUrl}/admin/audit`, { headers: adminHeaders(server) });
  assert.equal(auditResponse.status, 200);
  const auditEvents = (await json(auditResponse)).auditEvents as Array<{ action: string; target: string; actor: string }>;
  assert.ok(auditEvents.some((event) => event.action === 'protocol_tool_denied' && event.target === 'codeagent.run'));
  assert.ok(auditEvents.some((event) => event.action === 'approval_granted' && event.target === approvalId));
  assert.ok(auditEvents.some((event) => event.action === 'agent_run_succeeded' && event.target === runId));
  assert.ok(auditEvents.some((event) => event.action === 'agent_run_created_awaiting_approval' && event.actor === `api-key:${keyBody.apiKey.id}`));

  const taskResponse = await fetch(`${server.baseUrl}/a2a/tasks`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({
      agentId: agent.id,
      message: { role: 'user', parts: [{ kind: 'text', text: 'Write an A2A result' }] },
      steps: [{ tool: 'workspace.write', args: { workspaceId: 'proto_workspace', path: 'a2a.txt', content: 'real A2A write' } }],
    }),
  });
  await expectStatus(taskResponse, 202);
  const task = await json(taskResponse);
  assert.equal(task.status.state, 'input-required');
  const taskId = task.id as string;
  const taskApprovalId = task.metadata.approvalId as string;

  const otherKeyResponse = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'other-tenant-key', scopes: ['tools'], tenantId: 'tenant-b' }),
  });
  const otherKey = await json(otherKeyResponse);
  const foreign = await fetch(`${server.baseUrl}/a2a/tasks/${taskId}`, {
    headers: { authorization: `Bearer ${otherKey.secret}`, 'x-alo-agent-id': agent.id },
  });
  assert.equal(foreign.status, 404);

  const taskApproved = await fetch(`${server.baseUrl}/admin/platform/approvals/${taskApprovalId}/decide`, {
    method: 'POST', headers: adminHeaders(server), body: JSON.stringify({ decision: 'approved' }),
  });
  assert.equal(taskApproved.status, 200);
  const taskFinished = await waitForRun(taskId);
  assert.equal(taskFinished.status, 'succeeded');
  assert.equal(fs.readFileSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'a2a.txt'), 'utf8'), 'real A2A write');

  const card = await fetch(`${server.baseUrl}/.well-known/agent-card.json`, { headers: keyHeaders });
  assert.equal(card.status, 200);
  assert.equal(((await json(card)).skills as Array<{ id: string }>).some((skill) => skill.id === agent.id), true);

  const noToolsKeyResponse = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'no-tools-key', scopes: ['inference'], tenantId: 'tenant-a' }),
  });
  assert.equal(noToolsKeyResponse.status, 201);
  const noToolsKey = await json(noToolsKeyResponse);
  const deniedScope = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: { authorization: `Bearer ${noToolsKey.secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'initialize' }),
  });
  assert.equal(deniedScope.status, 403);
  assert.equal((await json(deniedScope)).error.code, 'alo_key_scope_required');

  const adminCall = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: {
      name: 'workspace.write', arguments: { workspaceId: 'proto_workspace', path: 'admin.txt', content: 'admin MCP write' },
    } }),
  });
  assert.equal(adminCall.status, 200);
  const adminResult = await json(adminCall);
  assert.equal(adminResult.result.isError, false);
  assert.equal(adminResult.result._meta.status, 'succeeded');
  assert.equal(fs.readFileSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'admin.txt'), 'utf8'), 'admin MCP write');

  const rpcTaskResponse = await fetch(`${server.baseUrl}/a2a`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'a2a-rpc-1', method: 'message/send', params: {
      agentId: agent.id,
      message: { role: 'user', parts: [{ kind: 'text', text: 'Write through A2A JSON-RPC' }] },
      steps: [{ tool: 'workspace.write', args: { workspaceId: 'proto_workspace', path: 'rpc.txt', content: 'A2A JSON-RPC write' } }],
    } }),
  });
  await expectStatus(rpcTaskResponse, 202);
  const rpcTask = await json(rpcTaskResponse);
  assert.equal(rpcTask.jsonrpc, '2.0');
  assert.equal(rpcTask.result.status.state, 'input-required');
  const rpcTaskId = rpcTask.result.id as string;

  const rpcGet = await fetch(`${server.baseUrl}/a2a`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'a2a-rpc-2', method: 'tasks/get', params: { id: rpcTaskId } }),
  });
  assert.equal(rpcGet.status, 200);
  assert.equal((await json(rpcGet)).result.id, rpcTaskId);

  const rpcCancel = await fetch(`${server.baseUrl}/a2a`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'a2a-rpc-3', method: 'tasks/cancel', params: { id: rpcTaskId } }),
  });
  assert.equal(rpcCancel.status, 200);
  assert.equal((await json(rpcCancel)).result.status.state, 'canceled');
  assert.equal(fs.existsSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'rpc.txt')), false);

  const deniedSteps = await fetch(`${server.baseUrl}/a2a/tasks`, {
    method: 'POST', headers: keyHeaders,
    body: JSON.stringify({
      agentId: agent.id,
      message: { role: 'user', parts: [{ kind: 'text', text: 'must not partially execute' }] },
      steps: [
        { tool: 'workspace.write', args: { workspaceId: 'proto_workspace', path: 'denied.txt', content: 'must not exist' } },
        { tool: 'codeagent.run', args: { workspaceId: 'proto_workspace', command: 'node-version' } },
      ],
    }),
  });
  assert.equal(deniedSteps.status, 403);
  assert.equal((await json(deniedSteps)).error.code, 'tool_not_allowed');
  assert.equal(fs.existsSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'denied.txt')), false);

  const incompatibleAgentResponse = await fetch(`${server.baseUrl}/admin/platform/agents`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'No tools capability', toolIds: ['tool_workspace_write'], capabilities: ['chat'], tenantId: 'tenant-a' }),
  });
  await expectStatus(incompatibleAgentResponse, 201);
  const incompatibleAgent = ((await incompatibleAgentResponse.json()) as { agent: { id: string } }).agent;
  const incompatibleList = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: { ...keyHeaders, 'x-alo-agent-id': incompatibleAgent.id },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }),
  });
  assert.equal(incompatibleList.status, 422);
  assert.equal((await json(incompatibleList)).error.data.code, 'task_incompatible');

  const delegateAgentResponse = await fetch(`${server.baseUrl}/admin/platform/agents`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'Delegation boundary', toolIds: ['tool_workspace_write', 'tool_agentos_delegate'], capabilities: ['tools'], tenantId: 'tenant-a' }),
  });
  await expectStatus(delegateAgentResponse, 201);
  const delegateAgent = ((await delegateAgentResponse.json()) as { agent: { id: string } }).agent;
  const delegateHeaders = { ...keyHeaders, 'x-alo-agent-id': delegateAgent.id };
  const delegateList = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: delegateHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/list', params: {} }),
  });
  assert.equal(delegateList.status, 200);
  const delegateTools = (await json(delegateList)).result.tools as Array<{ name: string }>;
  assert.equal(delegateTools.some((tool) => tool.name === 'agentos.delegate'), false);
  const delegateCall = await fetch(`${server.baseUrl}/mcp`, {
    method: 'POST', headers: delegateHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: {
      name: 'agentos.delegate', arguments: { task: 'nested', steps: [{ tool: 'workspace.write', args: { workspaceId: 'proto_workspace', path: 'nested.txt', content: 'no' } }] },
    } }),
  });
  assert.equal(delegateCall.status, 403);
  assert.equal((await json(delegateCall)).error.data.code, 'tool_not_allowed');
  assert.equal(fs.existsSync(path.join(server.dataDir, 'code-workspaces', 'proto_workspace', 'nested.txt')), false);
});
