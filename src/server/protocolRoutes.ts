import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { cancelAgentRun, executeAgentRun } from './agentOs.ts';
import { ALLOWLISTED_COMMANDS } from './codeAgent.ts';
import { IntelligenceError, createOrchestratedTask } from './intelligenceService.ts';
import { enqueueJob, kickJobProcessing } from './jobs.ts';
import { appendAudit, loadState, saveState } from './store.ts';
import type { AgentRecord, AgentRunRecord, GatewayDatabaseState, ToolRecord } from './types.ts';

type AuthMiddleware = (req: Request, res: Response, next: NextFunction) => void;
type RouteHandler = (req: Request, res: Response) => Promise<void> | void;

class ProtocolError extends Error {
  statusCode: number;
  code: string;
  rpcCode: number;
  data?: Record<string, unknown>;
  constructor(statusCode: number, code: string, message: string, rpcCode = -32000, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ProtocolError';
    this.statusCode = statusCode;
    this.code = code;
    this.rpcCode = rpcCode;
    this.data = data;
  }
}

function asyncHandler(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

function route(handler: RouteHandler) {
  return asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      sendError(req, res, error);
    }
  });
}

function sendError(req: Request, res: Response, error: unknown): void {
  if (res.headersSent) return;
  const known = error instanceof ProtocolError;
  const status = known ? error.statusCode : 503;
  const message = error instanceof Error ? error.message.slice(0, 500) : 'Protocol request failed.';
  const body = req.body as { jsonrpc?: string; id?: string | number | null } | undefined;
  if (body?.jsonrpc === '2.0') {
    res.status(status).json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      error: {
        code: known ? error.rpcCode : -32603,
        message,
        data: known ? { code: error.code, ...error.data } : { code: 'protocol_internal_error' },
      },
    });
    return;
  }
  res.status(status).json({ error: { code: known ? error.code : 'protocol_internal_error', message } });
}

function contextOf(res: Response): { isAdmin: boolean; actor: string; tenantId: string } {
  return {
    isAdmin: res.locals.protocolIsAdmin === true,
    actor: String(res.locals.protocolActor || 'admin'),
    tenantId: String(res.locals.protocolTenantId || 'default'),
  };
}

function requestedAgentId(req: Request): string | null {
  const header = req.headers['x-alo-agent-id'];
  const raw = typeof header === 'string' ? header : req.body?.agentId ?? req.body?.params?.agentId ?? req.query.agentId;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function resolveAgent(state: GatewayDatabaseState, req: Request, res: Response, required: boolean): AgentRecord | null {
  const context = contextOf(res);
  const agentId = requestedAgentId(req);
  if (!agentId) {
    if (required && !context.isAdmin) throw new ProtocolError(400, 'agent_required', 'An active agent ID is required for this caller.', -32602);
    return null;
  }
  const agent = state.agents.find((candidate) => candidate.id === agentId && candidate.status === 'active');
  if (!agent) throw new ProtocolError(404, 'agent_not_active', 'Agent not found or is not active.', -32602);
  if (!context.isAdmin && (agent.tenantId || 'default') !== context.tenantId) {
    throw new ProtocolError(403, 'agent_tenant_denied', 'The agent belongs to a different tenant.', -32603);
  }
  if (!context.isAdmin) {
    if (!agent.capabilities?.length) {
      throw new ProtocolError(422, 'capability_declaration_unknown', 'Agent capabilities are UNKNOWN; declare them before running this task.', -32602);
    }
    if (!agent.capabilities.includes('tools')) {
      throw new ProtocolError(422, 'task_incompatible', 'Agent lacks required capabilities: tools.', -32602);
    }
  }
  return agent;
}

interface ToolSchema {
  description: string;
  inputSchema: Record<string, unknown>;
}

const objectSchema = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({
  type: 'object', properties, required, additionalProperties: false,
});

const TOOL_SCHEMAS: Record<string, ToolSchema> = {
  'workspace.write': {
    description: 'Write a bounded file inside a Code Agent workspace.',
    inputSchema: objectSchema({
      workspaceId: { type: 'string' }, path: { type: 'string' }, content: { type: 'string', maxLength: 1_048_576 },
    }, ['workspaceId', 'path', 'content']),
  },
  'workspace.verify': {
    description: 'Run the workspace test and lint verification commands.',
    inputSchema: objectSchema({ workspaceId: { type: 'string' } }, ['workspaceId']),
  },
  'codeagent.run': {
    description: 'Run one fixed-argv allowlisted command in a Code Agent workspace.',
    inputSchema: objectSchema({
      workspaceId: { type: 'string' }, command: { type: 'string', enum: ALLOWLISTED_COMMANDS },
    }, ['workspaceId', 'command']),
  },
  'integration.healthcheck': {
    description: 'Probe a registered integration endpoint and record the result.',
    inputSchema: objectSchema({ integrationId: { type: 'string' } }, ['integrationId']),
  },
  'agentos.delegate': {
    description: 'Create a depth-bounded child AgentOS run; approvals still apply.',
    inputSchema: objectSchema({
      task: { type: 'string' }, agentId: { type: 'string' }, depth: { type: 'number', maximum: 2 },
      steps: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object' } },
    }, ['task', 'steps']),
  },
};

function toolList(state: GatewayDatabaseState, agent: AgentRecord | null, isAdmin: boolean): Array<Record<string, unknown>> {
  return state.tools
    .filter((tool) => tool.enabled && TOOL_SCHEMAS[tool.name])
    .filter((tool) => isAdmin || tool.name !== 'agentos.delegate')
    .filter((tool) => !agent || (agent.toolIds.length > 0 && agent.toolIds.includes(tool.id)))
    .map((tool) => ({
      name: tool.name,
      description: TOOL_SCHEMAS[tool.name].description,
      inputSchema: TOOL_SCHEMAS[tool.name].inputSchema,
      _meta: { toolId: tool.id, requiresApproval: tool.requiresApproval },
    }));
}

function authorizeTool(state: GatewayDatabaseState, res: Response, agent: AgentRecord | null, name: string): ToolRecord {
  const context = contextOf(res);
  const tool = state.tools.find((candidate) => candidate.name === name && candidate.enabled && TOOL_SCHEMAS[name]);
  const allowed = Boolean(tool) && (context.isAdmin || Boolean(agent)) &&
    (context.isAdmin || name !== 'agentos.delegate') &&
    (!agent || (agent.toolIds.length > 0 && agent.toolIds.includes(tool!.id)));
  if (!allowed) {
    appendAudit(state, context.actor, 'protocol_tool_denied', name, `agent=${agent?.id || 'none'}`);
    saveState(state);
    throw new ProtocolError(403, 'tool_not_allowed', 'The requested tool is not enabled or allowed for this agent.', -32603);
  }
  return tool!;
}

async function createProtocolRun(
  state: GatewayDatabaseState,
  input: { agentId?: string | null; task: string; steps: Array<{ tool: string; args: Record<string, unknown> }> },
  res: Response,
): Promise<Awaited<ReturnType<typeof createOrchestratedTask>>> {
  const context = contextOf(res);
  try {
    return await createOrchestratedTask(state, {
      agentId: input.agentId ?? null,
      task: input.task,
      steps: input.steps,
      requiredCapabilities: context.isAdmin ? [] : ['tools'],
      execute: false,
      forceApproval: !context.isAdmin,
    }, context.actor);
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    if (error instanceof IntelligenceError) {
      throw new ProtocolError(
        error.statusCode,
        error.code,
        error.message,
        error.statusCode === 422 ? -32602 : -32000,
      );
    }
    throw new ProtocolError(400, 'run_rejected', error instanceof Error ? error.message : 'Run creation failed.', -32602);
  }
}

function rpcResult(res: Response, id: string | number | null | undefined, result: unknown, status = 200): void {
  res.status(status).json({ jsonrpc: '2.0', id: id ?? null, result });
}

const rpcSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

async function handleMcp(req: Request, res: Response): Promise<void> {
  const parsed = rpcSchema.safeParse(req.body);
  if (!parsed.success) throw new ProtocolError(400, 'invalid_json_rpc', 'Invalid JSON-RPC 2.0 request.', -32600);
  const { method, params = {}, id } = parsed.data;
  if (method === 'notifications/initialized') {
    res.status(202).end();
    return;
  }
  if (method === 'ping') {
    rpcResult(res, id, {});
    return;
  }
  if (method === 'initialize') {
    rpcResult(res, id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'alo-agentos', version: '1.0.0' },
    });
    return;
  }

  const state = loadState();
  if (method === 'tools/list') {
    const agent = resolveAgent(state, req, res, !contextOf(res).isAdmin);
    rpcResult(res, id, { tools: toolList(state, agent, contextOf(res).isAdmin) });
    return;
  }
  if (method !== 'tools/call') throw new ProtocolError(404, 'method_not_found', `MCP method ${method} is not implemented.`, -32601);

  const agent = resolveAgent(state, req, res, true);
  const name = typeof params.name === 'string' ? params.name : '';
  const args = params.arguments;
  if (!name || !args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ProtocolError(400, 'invalid_tool_call', 'tools/call requires a tool name and an arguments object.', -32602);
  }
  authorizeTool(state, res, agent, name);
  const created = await createProtocolRun(state, {
    agentId: agent?.id ?? null,
    task: `MCP ${name}`,
    steps: [{ tool: name, args: args as Record<string, unknown> }],
  }, res);

  if (created.approvalRequired) {
    saveState(state);
    rpcResult(res, id, {
      content: [{ type: 'text', text: 'Approval required before this tool can execute.' }],
      isError: true,
      _meta: { runId: created.run.id, status: created.run.status, approvalId: created.run.approvalId },
    }, 202);
    return;
  }

  try {
    const run = await executeAgentRun(state, created.run.id);
    const step = run.steps[0];
    const succeeded = run.status === 'succeeded';
    rpcResult(res, id, {
      content: [{
        type: 'text',
        text: succeeded ? JSON.stringify(step.result || {}) : (step.error || `Agent run ${run.status}.`),
      }],
      isError: !succeeded,
      _meta: { runId: run.id, status: run.status },
    });
  } finally {
    saveState(state);
  }
}

function taskText(body: Record<string, unknown>): string {
  const source = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
    ? body.params as Record<string, unknown> : body;
  if (typeof source.task === 'string' && source.task.trim()) return source.task.trim();
  const message = source.message as { parts?: Array<{ text?: unknown }> } | undefined;
  const text = (message?.parts || []).map((part) => typeof part.text === 'string' ? part.text : '').join('\n').trim();
  if (!text) throw new ProtocolError(400, 'task_text_required', 'An A2A text message or task is required.', -32602);
  return text.slice(0, 1000);
}

function taskSteps(body: Record<string, unknown>): Array<{ tool: string; args: Record<string, unknown> }> {
  const source = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
    ? body.params as Record<string, unknown> : body;
  const metadata = source.metadata as { steps?: unknown } | undefined;
  const raw = source.steps ?? metadata?.steps;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) {
    throw new ProtocolError(400, 'a2a_steps_required', 'A2A execution requires 1–20 explicit tool steps in steps or metadata.steps.', -32602);
  }
  const parsed = z.array(z.object({
    tool: z.string().min(1), args: z.record(z.string(), z.unknown()).optional(),
  })).safeParse(raw);
  if (!parsed.success) throw new ProtocolError(400, 'invalid_a2a_steps', 'Invalid A2A tool steps.', -32602);
  return parsed.data.map((step) => ({ tool: step.tool, args: step.args || {} }));
}

function a2aStatus(run: AgentRunRecord): string {
  switch (run.status) {
    case 'queued': return 'submitted';
    case 'running': return 'working';
    case 'succeeded': return 'completed';
    case 'failed': case 'rejected': return 'failed';
    case 'cancelled': return 'canceled';
    case 'awaiting_approval': return 'input-required';
    default: return 'unknown';
  }
}

function a2aTask(run: AgentRunRecord): Record<string, unknown> {
  const statusText = run.status === 'awaiting_approval'
    ? 'Administrator approval is required before execution.'
    : run.error || `Agent run ${run.status}.`;
  return {
    id: run.id,
    contextId: run.agentId || 'platform',
    kind: 'task',
    status: {
      state: a2aStatus(run),
      message: { role: 'agent', parts: [{ kind: 'text', text: statusText }] },
      timestamp: run.updatedAt,
    },
    history: [{ role: 'user', parts: [{ kind: 'text', text: run.task }], messageId: `msg_${run.id}` }],
    artifacts: run.steps.filter((step) => step.status === 'succeeded').map((step, index) => ({
      artifactId: `${run.id}-step-${index + 1}`,
      parts: [{ kind: 'text', text: JSON.stringify(step.result || {}) }],
    })),
    metadata: { agentRunId: run.id, approvalId: run.approvalId },
  };
}

function canAccessRun(state: GatewayDatabaseState, run: AgentRunRecord, res: Response): boolean {
  const context = contextOf(res);
  if (context.isAdmin) return true;
  if (run.actor !== context.actor) return false;
  if (!run.agentId) return false;
  const agent = state.agents.find((candidate) => candidate.id === run.agentId);
  return Boolean(agent && (agent.tenantId || 'default') === context.tenantId);
}

function findAccessibleRun(state: GatewayDatabaseState, id: string, res: Response): AgentRunRecord {
  const run = state.agentRuns.find((candidate) => candidate.id === id);
  if (!run || !canAccessRun(state, run, res)) throw new ProtocolError(404, 'task_not_found', 'A2A task not found in this caller scope.', -32601);
  return run;
}

type TaskResponder = (task: Record<string, unknown>, status: number) => void;

async function createA2aTask(req: Request, res: Response, respond: TaskResponder = (task, status) => res.status(status).json(task)): Promise<void> {
  const body = req.body as Record<string, unknown>;
  const state = loadState();
  const agent = resolveAgent(state, req, res, true);
  const context = contextOf(res);
  const task = taskText(body);
  const steps = taskSteps(body);
  for (const step of steps) authorizeTool(state, res, agent, step.tool);
  const created = await createProtocolRun(state, {
    agentId: agent?.id ?? null,
    task,
    steps,
  }, res);
  if (!created.approvalRequired) enqueueJob(state, 'agentos-run', { runId: created.run.id }, context.actor);
  saveState(state);
  if (!created.approvalRequired) kickJobProcessing();
  respond(a2aTask(created.run), 202);
}

function getA2aTask(req: Request, res: Response): void {
  const state = loadState();
  const run = findAccessibleRun(state, req.params.id, res);
  res.json(a2aTask(run));
}

function cancelA2aTask(req: Request, res: Response): void {
  const state = loadState();
  const run = findAccessibleRun(state, req.params.id, res);
  try {
    cancelAgentRun(state, run.id, contextOf(res).actor);
  } catch (error) {
    throw new ProtocolError(409, 'task_cancellation_failed', error instanceof Error ? error.message : 'Cancellation failed.', -32602);
  }
  saveState(state);
  res.json(a2aTask(run));
}

async function handleA2aRpc(req: Request, res: Response): Promise<void> {
  const parsed = rpcSchema.safeParse(req.body);
  if (!parsed.success) throw new ProtocolError(400, 'invalid_json_rpc', 'Invalid JSON-RPC 2.0 request.', -32600);
  const { method, params = {}, id } = parsed.data;
  const respond: TaskResponder = (task, status) => rpcResult(res, id, task, status);
  if (method === 'message/send' || method === 'tasks/send') {
    await createA2aTask(req, res, respond);
    return;
  }
  if (method === 'tasks/get' || method === 'tasks/cancel') {
    const taskId = params.id ?? params.taskId;
    if (typeof taskId !== 'string' || !taskId) {
      throw new ProtocolError(400, 'task_id_required', 'A2A task id is required.', -32602);
    }
    const state = loadState();
    const run = findAccessibleRun(state, taskId, res);
    if (method === 'tasks/cancel') {
      try {
        cancelAgentRun(state, run.id, contextOf(res).actor);
      } catch (error) {
        throw new ProtocolError(409, 'task_cancellation_failed', error instanceof Error ? error.message : 'Cancellation failed.', -32602);
      }
      saveState(state);
    }
    respond(a2aTask(run), 200);
    return;
  }
  throw new ProtocolError(404, 'method_not_found', `A2A method ${method} is not implemented.`, -32601);
}

async function handleA2aPost(req: Request, res: Response): Promise<void> {
  if (req.body?.jsonrpc === '2.0') {
    await handleA2aRpc(req, res);
    return;
  }
  await createA2aTask(req, res);
}

function agentCard(req: Request, res: Response): void {
  const state = loadState();
  const context = contextOf(res);
  const requested = requestedAgentId(req);
  const agent = requested ? resolveAgent(state, req, res, true) : null;
  const agents = agent ? [agent] : state.agents.filter((candidate) =>
    candidate.status === 'active' && (context.isAdmin || (candidate.tenantId || 'default') === context.tenantId)
  );
  let baseUrl = process.env.ALO_A2A_BASE_URL?.trim() || 'https://api.alolabs.net/a2a';
  try { baseUrl = new URL(baseUrl).toString(); } catch { baseUrl = 'https://api.alolabs.net/a2a'; }
  res.json({
    name: 'ALO AgentOS',
    description: 'Authenticated ALO agent tasks with persisted approvals and tool audit.',
    url: baseUrl,
    version: '1.0.0',
    capabilities: { tasks: true },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: agents.map((entry) => ({
      id: entry.id, name: entry.name, description: `ALO agent ${entry.name}`,
      tags: entry.capabilities || [], examples: [],
    })),
  });
}

export function registerProtocolRoutes(app: Express, requireProtocolAuth: AuthMiddleware): void {
  app.post('/mcp', requireProtocolAuth, route(handleMcp));
  app.get('/mcp', requireProtocolAuth, (_req, res) => {
    res.status(405).json({ error: { code: 'mcp_streaming_not_enabled', message: 'MCP GET streaming is not enabled; use JSON-RPC POST.' } });
  });
  app.get('/.well-known/agent-card.json', requireProtocolAuth, route(agentCard));
  app.get('/a2a/.well-known/agent-card.json', requireProtocolAuth, route(agentCard));
  app.post('/a2a', requireProtocolAuth, route(handleA2aPost));
  app.post('/a2a/tasks', requireProtocolAuth, route(handleA2aPost));
  app.post('/a2a/tasks/send', requireProtocolAuth, route(handleA2aPost));
  app.get('/a2a/tasks/:id', requireProtocolAuth, route(getA2aTask));
  app.post('/a2a/tasks/:id/cancel', requireProtocolAuth, route(cancelA2aTask));
}
