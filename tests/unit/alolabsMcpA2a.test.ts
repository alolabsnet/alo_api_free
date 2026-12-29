import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createA2aServer } from '../../services/alolabs-mcp-a2a/src/a2aHub.ts';
import { createAloMcpServer } from '../../services/alolabs-mcp-a2a/src/mcpServer.ts';
import { redactSecrets } from '../../services/alolabs-mcp-a2a/src/auth.ts';
import {
  FREE_LOOP_PROVIDERS,
  buildComboConfig,
  resolveProviderBaseUrl,
} from '../../scripts/setup-free-loop.ts';

function listenServer(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve(addr.port);
    });
  });
}

function listenTcp(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve(addr.port);
    });
  });
}

describe('alolabs-mcp-a2a & free-loop integration', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const fn = closers.pop()!;
      await fn();
    }
  });

  it('redacts bearer, API key, and Telegram bot tokens', () => {
    const out = redactSecrets(
      'Authorization: Bearer super_secret_token sk-abcdefghijklmno AIzaSyA12345678901234567890 https://api.telegram.org/bot123456:ABCDEFGHijklmnopQRSTUVwx/sendMessage',
    );
    assert.equal(out.includes('super_secret_token'), false);
    assert.equal(out.includes('sk-abcdefghijklmno'), false);
    assert.equal(out.includes('AIzaSyA12345678901234567890'), false);
    assert.equal(out.includes('ABCDEFGHijklmnopQRSTUVwx'), false);
    assert.match(out, /\[REDACTED\]/);
  });

  it('resolves Cloudflare Workers AI URL safely and builds 3-layer combo manifest', () => {
    const cf = FREE_LOOP_PROVIDERS.find((p) => p.id === 'cloudflare_workers_ai')!;
    assert.equal(resolveProviderBaseUrl(cf, { CLOUDFLARE_ACCOUNT_ID: 'bad!' }), '');
    assert.equal(
      resolveProviderBaseUrl(cf, { CLOUDFLARE_ACCOUNT_ID: 'abc123456789' }),
      'https://api.cloudflare.com/client/v4/accounts/abc123456789/ai/v1',
    );
    const combo = buildComboConfig([]);
    assert.equal(combo.combo, 'alolabs-free');
    assert.equal(combo.internalOnly, true);
  });

  it('enforces Bearer auth, runs Monitor cycle, persists Uteke room memory, and streams AG-UI SSE', async () => {
    const storedNotes: Array<{ room: string; text: string; tags: string[] }> = [];

    // Local gateway test server (mimics OmniRoute /api/health, /v1/models, /v1/chat/completions)
    const gwServer = http.createServer((req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'alolabs-free' }, { id: 'groq/gpt-oss-120b' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-OmniRoute-Decision': 'layer1:groq_free',
        });
        res.end(
          JSON.stringify({
            model: 'openai/gpt-oss-120b',
            choices: [{ message: { content: 'ALO_OK' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
          }),
        );
        return;
      }
      if (req.url === '/v1/rag/ingest' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              docId: 'rag_test_1',
              room: 'room:alolabs-code',
              chunksIndexed: 1,
              embeddingMode: 'bm25_keyword_only',
            }),
          );
        });
        return;
      }
      if (req.url === '/v1/rag/query' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            query: 'sse',
            room: 'room:alolabs-code',
            embeddingMode: 'bm25_keyword_only',
            totalChunksSearched: 1,
            results: [{ title: 'Nginx SSE', score: 0.8 }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const gwPort = await listenServer(gwServer);
    closers.push(() => new Promise((r) => gwServer.close(() => r())));

    // Local Uteke test server
    const utekeServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (req.url === '/api/memory/remember') {
          storedNotes.push(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, id: storedNotes.length }));
          return;
        }
        if (req.url === '/api/memory/recall') {
          const matches = storedNotes.filter(
            (n) =>
              n.room === body.room &&
              n.text.toLowerCase().includes(String(body.query || '').toLowerCase()),
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, results: matches }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    const utekePort = await listenServer(utekeServer);
    closers.push(() => new Promise((r) => utekeServer.close(() => r())));

    // Local Redis TCP RESP responder (PING, SCAN, SET)
    const redisServer = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        const txt = chunk.toString('utf8').toUpperCase();
        if (txt.includes('\r\nSCAN\r\n')) {
          socket.write('*2\r\n$1\r\n0\r\n*1\r\n$20\r\nalo:gw:cooldown:groq\r\n');
        } else if (txt.includes('\r\nSET\r\n')) {
          socket.write('+OK\r\n');
        } else {
          socket.write('+PONG\r\n');
        }
      });
    });
    const redisPort = await listenTcp(redisServer);
    closers.push(() => new Promise((r) => redisServer.close(() => r())));

    // Real fail-closed check when token is unset
    const unsetHub = createA2aServer({
      gatewayUrl: `http://127.0.0.1:${gwPort}`,
      gatewayApiKey: 'test-gw-key',
      utekeUrl: `http://127.0.0.1:${utekePort}`,
      redisHost: '127.0.0.1',
      redisPort,
      defaultModel: 'alolabs-free',
      internalAuthToken: '',
    });
    const unsetPort = await listenServer(unsetHub.server);
    closers.push(() => new Promise((r) => unsetHub.server.close(() => r())));
    const failClosed = await fetch(`http://127.0.0.1:${unsetPort}/a2a/status`);
    assert.equal(failClosed.status, 503);

    // Real authenticated A2A hub
    const token = 'test-internal-bearer-token-32chars';
    const cfg = {
      gatewayUrl: `http://127.0.0.1:${gwPort}`,
      gatewayApiKey: 'test-gw-key',
      utekeUrl: `http://127.0.0.1:${utekePort}`,
      redisHost: '127.0.0.1',
      redisPort,
      defaultModel: 'alolabs-free',
      internalAuthToken: token,
    };
    // Verify real McpServer instantiation succeeds
    const mcp = createAloMcpServer(cfg);
    assert.ok(mcp);

    const hub = createA2aServer(cfg);
    const hubPort = await listenServer(hub.server);
    closers.push(() => new Promise((r) => hub.server.close(() => r())));

    // Liveness check works unauthenticated
    const healthz = await fetch(`http://127.0.0.1:${hubPort}/healthz`);
    assert.equal(healthz.status, 200);

    // Auth rejection checks
    assert.equal((await fetch(`http://127.0.0.1:${hubPort}/a2a/status`)).status, 401);
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${hubPort}/a2a/status`, {
          headers: { Authorization: 'Bearer wrong-token' },
        })
      ).status,
      401,
    );

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Authorized Monitor cycle checks gateway + Redis + logs to Uteke room:quota-ops
    const monitorRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/monitor/run`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(monitorRes.status, 200);
    const monitorJson = (await monitorRes.json()) as {
      healthy: boolean;
      gatewayOk: boolean;
      redisOk: boolean;
      memoryLogged: boolean;
    };
    assert.equal(monitorJson.healthy, true);
    assert.equal(monitorJson.gatewayOk, true);
    assert.equal(monitorJson.redisOk, true);
    assert.equal(monitorJson.memoryLogged, true);

    // Authorized MCP tool call: recall monitor note
    const recallRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tool: 'memory_recall',
        arguments: { room: 'room:quota-ops', query: 'PONG' },
      }),
    });
    assert.equal(recallRes.status, 200);
    const recallData = (await recallRes.json()) as { results: unknown[] };
    assert.equal(recallData.results.length, 1);

    // Authorized MCP tool call: reject non-allowlisted room
    const badRoomRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tool: 'memory_remember',
        arguments: { room: 'room:evil', text: 'nope' },
      }),
    });
    assert.equal(badRoomRes.status, 400);

    // Authorized MCP tool call: live completion returns X-OmniRoute-Decision header
    const compRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'gateway_test_completion', arguments: {} }),
    });
    assert.equal(compRes.status, 200);
    const compData = (await compRes.json()) as { content: string; routingDecision: string };
    assert.equal(compData.content, 'ALO_OK');
    assert.equal(compData.routingDecision, 'layer1:groq_free');

    // Authorized AG-UI SSE worker stream
    const sseRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/worker/stream`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ prompt: 'ping' }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await sseRes.text();
    assert.match(sseText, /event: RUN_STARTED/);
    assert.match(sseText, /event: TEXT_MESSAGE_CONTENT/);
    assert.match(sseText, /layer1:groq_free/);
    assert.match(sseText, /event: RUN_FINISHED/);

    const healthRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'gateway_health', arguments: {} }),
    });
    assert.equal(healthRes.status, 200);
    const healthData = (await healthRes.json()) as {
      gateway: { ok: boolean };
      redis: { ok: boolean };
      ollama: { ok: boolean };
      uteke: { ok: boolean };
    };
    assert.equal(healthData.gateway.ok, true);
    assert.equal(healthData.redis.ok, true);
    assert.equal(typeof healthData.ollama.ok, 'boolean');
    assert.equal(typeof healthData.uteke.ok, 'boolean');

    // Authorized MCP tool calls: gateway_quota_status, gateway_switch_combo, rag_ingest, rag_query, system_status
    const quotaRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'gateway_quota_status', arguments: {} }),
    });
    assert.equal(quotaRes.status, 200);
    const quotaData = (await quotaRes.json()) as {
      ok: boolean;
      ledgerFound: boolean;
      redisCooldowns: { reachable: boolean; keys: string[] };
    };
    assert.equal(typeof quotaData.ledgerFound, 'boolean');
    assert.equal(quotaData.redisCooldowns.reachable, true);
    assert.ok(quotaData.redisCooldowns.keys.includes('alo:gw:cooldown:groq'));

    const switchOkRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'gateway_switch_combo', arguments: { combo: 'alo-free-coding' } }),
    });
    assert.equal(switchOkRes.status, 200);
    const switchOk = (await switchOkRes.json()) as { ok: boolean; activeCombo: string; backend: string };
    assert.equal(switchOk.ok, true);
    assert.equal(switchOk.activeCombo, 'alo-free-coding');
    assert.equal(switchOk.backend, 'redis');

    const switchBadRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'gateway_switch_combo', arguments: { combo: 'evil-combo' } }),
    });
    assert.equal(switchBadRes.status, 400);

    const ragIngestRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tool: 'rag_ingest',
        arguments: { room: 'room:alolabs-code', title: 'Nginx SSE', content: 'proxy_buffering off' },
      }),
    });
    assert.equal(ragIngestRes.status, 200);
    const ragIngestData = (await ragIngestRes.json()) as { docId: string };
    assert.equal(ragIngestData.docId, 'rag_test_1');

    const ragBadRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tool: 'rag_ingest',
        arguments: { room: 'room:alolabs-code', title: 'Empty', content: '   ' },
      }),
    });
    assert.equal(ragBadRes.status, 400);

    const ragQueryRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'rag_query', arguments: { query: 'sse', room: 'room:alolabs-code' } }),
    });
    assert.equal(ragQueryRes.status, 200);
    const ragQueryData = (await ragQueryRes.json()) as { results: unknown[] };
    assert.equal(ragQueryData.results.length, 1);

    const sysRes = await fetch(`http://127.0.0.1:${hubPort}/a2a/mcp/call`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tool: 'system_status', arguments: {} }),
    });
    assert.equal(sysRes.status, 200);
    const sysData = (await sysRes.json()) as { pm2: { available: boolean } };
    assert.equal(typeof sysData.pm2.available, 'boolean');
  });
});
