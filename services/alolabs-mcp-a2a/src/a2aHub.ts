import http from 'node:http';
import crypto from 'node:crypto';
import { checkBearerAuth, redactSecrets } from './auth.ts';
import {
  checkGatewayHealth,
  getQuotaStatus,
  getWorkspaceStatus,
  listGatewayModels,
  memoryRecall,
  memoryRemember,
  ragIngest,
  ragQuery,
  sendTelegramAlert,
  switchGatewayCombo,
  testGatewayCompletion,
  type ServiceConfig,
} from './clients.ts';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

export interface MonitorSnapshot {
  lastRunAt: string | null;
  healthy: boolean;
  gatewayOk: boolean;
  redisOk: boolean;
  memoryLogged: boolean;
  telegramSent: boolean;
  summary: string;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function emitSse(res: http.ServerResponse, eventType: string, payload: Record<string, unknown>) {
  res.write(`event: ${eventType}\ndata: ${JSON.stringify({ type: eventType, ...payload })}\n\n`);
}

export function createA2aServer(cfg: ServiceConfig) {
  const monitorState: MonitorSnapshot = {
    lastRunAt: null,
    healthy: false,
    gatewayOk: false,
    redisOk: false,
    memoryLogged: false,
    telegramSent: false,
    summary: 'Not run yet',
  };

  async function runMonitorCycle(): Promise<MonitorSnapshot> {
    const health = await checkGatewayHealth(cfg);
    const healthy = health.gateway.ok && health.redis.ok;
    const summary = `[Monitor] gateway=${health.gateway.ok ? 'OK' : 'DOWN'} (${health.gateway.detail}) redis=${health.redis.ok ? 'PONG' : 'DOWN'} (${health.redis.latencyMs}ms)`;

    let memoryLogged = false;
    try {
      await memoryRemember(cfg, 'room:quota-ops', summary, ['monitor', healthy ? 'healthy' : 'alert']);
      memoryLogged = true;
    } catch {
      memoryLogged = false;
    }

    let telegramSent = false;
    if (!healthy) {
      try {
        telegramSent = await sendTelegramAlert(cfg, `ALO Labs Gateway Alert\n${summary}`);
      } catch {
        telegramSent = false;
      }
    }

    monitorState.lastRunAt = health.checkedAt;
    monitorState.healthy = healthy;
    monitorState.gatewayOk = health.gateway.ok;
    monitorState.redisOk = health.redis.ok;
    monitorState.memoryLogged = memoryLogged;
    monitorState.telegramSent = telegramSent;
    monitorState.summary = summary;
    return { ...monitorState };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // Minimal unauthenticated liveness endpoint for Docker healthcheck
    if (method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, service: 'alolabs-a2a' });
    }

    // All operational A2A & MCP HTTP routes strictly require Bearer auth
    const auth = checkBearerAuth(req, cfg.internalAuthToken);
    if ('status' in auth) {
      return sendJson(res, auth.status, { error: auth.error });
    }

    try {
      if (method === 'GET' && pathname === '/a2a/status') {
        return sendJson(res, 200, {
          service: 'alolabs-a2a',
          internalOnly: true,
          defaultModel: cfg.defaultModel,
          monitor: monitorState,
        });
      }

      if (method === 'POST' && pathname === '/a2a/monitor/run') {
        const snapshot = await runMonitorCycle();
        return sendJson(res, 200, snapshot);
      }

      if (method === 'POST' && pathname === '/a2a/mcp/call') {
        const body = await readJsonBody(req);
        const tool = String(body.tool || '');
        const args = (body.arguments && typeof body.arguments === 'object'
          ? body.arguments
          : {}) as Record<string, unknown>;

        if (tool === 'gateway_health') return sendJson(res, 200, await checkGatewayHealth(cfg));
        if (tool === 'gateway_list_models') return sendJson(res, 200, await listGatewayModels(cfg));
        if (tool === 'gateway_test_completion') {
          return sendJson(
            res,
            200,
            await testGatewayCompletion(
              cfg,
              typeof args.prompt === 'string' ? args.prompt : undefined,
              typeof args.model === 'string' ? args.model : undefined,
            ),
          );
        }
        if (tool === 'memory_remember') {
          return sendJson(
            res,
            200,
            await memoryRemember(
              cfg,
              String(args.room || ''),
              String(args.text || ''),
              Array.isArray(args.tags) ? args.tags.map(String) : [],
            ),
          );
        }
        if (tool === 'memory_recall') {
          return sendJson(
            res,
            200,
            await memoryRecall(
              cfg,
              String(args.room || ''),
              String(args.query || ''),
              typeof args.limit === 'number' ? args.limit : 10,
            ),
          );
        }
        if (tool === 'gateway_quota_status') return sendJson(res, 200, await getQuotaStatus(cfg));
        if (tool === 'gateway_switch_combo') {
          return sendJson(res, 200, await switchGatewayCombo(cfg, String(args.combo || '')));
        }
        if (tool === 'rag_ingest') {
          return sendJson(
            res,
            200,
            await ragIngest(
              cfg,
              String(args.room || ''),
              String(args.title || ''),
              String(args.content || ''),
              Array.isArray(args.tags) ? args.tags.map(String) : [],
            ),
          );
        }
        if (tool === 'rag_query') {
          return sendJson(
            res,
            200,
            await ragQuery(
              cfg,
              String(args.query || ''),
              typeof args.room === 'string' && args.room.trim() ? args.room.trim() : undefined,
              typeof args.topK === 'number' ? args.topK : 5,
            ),
          );
        }
        if (tool === 'workspace_status' || tool === 'system_status') {
          return sendJson(res, 200, getWorkspaceStatus());
        }
        return sendJson(res, 404, { error: `Unknown tool: ${tool}` });
      }

      // Worker Agent — streams AG-UI SSE events backed by real gateway inference
      if (method === 'POST' && pathname === '/a2a/worker/stream') {
        const body = await readJsonBody(req);
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          return sendJson(res, 400, { error: 'prompt is required' });
        }
        const model =
          typeof body.model === 'string' && body.model.trim()
            ? body.model.trim()
            : cfg.defaultModel;
        const runId = `run_${crypto.randomUUID()}`;
        const messageId = `msg_${crypto.randomUUID()}`;

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        emitSse(res, 'RUN_STARTED', { runId, model, timestamp: new Date().toISOString() });
        emitSse(res, 'STEP_STARTED', { runId, stepName: 'worker_inference' });

        try {
          // Lean MemGPT / Lost-in-the-Middle prompt framing
          const result = await testGatewayCompletion(
            cfg,
            `[System: Be concise, accurate, and grounded in verified facts.]\n${prompt}`,
            model,
          );
          emitSse(res, 'TEXT_MESSAGE_START', { runId, messageId, role: 'assistant' });
          emitSse(res, 'TEXT_MESSAGE_CONTENT', {
            runId,
            messageId,
            delta: result.content,
            routingDecision: result.routingDecision,
            requestId: result.requestId,
          });
          emitSse(res, 'TEXT_MESSAGE_END', { runId, messageId });
          emitSse(res, 'STEP_FINISHED', { runId, stepName: 'worker_inference', latencyMs: result.latencyMs });
          emitSse(res, 'RUN_FINISHED', {
            runId,
            resolvedModel: result.resolvedModel,
            routingDecision: result.routingDecision,
            latencyMs: result.latencyMs,
          });
        } catch (err) {
          // Reflexion-style external error capture before ending stream
          const detail = redactSecrets(err instanceof Error ? err.message : String(err));
          emitSse(res, 'RUN_ERROR', { runId, message: detail });
        } finally {
          res.end();
        }
        return;
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      const status = /Invalid room|Invalid combo|Disallowed URL scheme|cannot be empty/i.test(message) ? 400 : 502;
      return sendJson(res, status, { error: message });
    }
  });

  return { server, runMonitorCycle, getMonitorState: () => ({ ...monitorState }) };
}
