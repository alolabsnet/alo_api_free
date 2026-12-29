import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AloRedisStore, namespaceKey, REDIS_PREFIX } from '../../src/server/redisStore.ts';
import {
  chunkText,
  ingestRagDocument,
  loadRagStore,
  queryRagStore,
  redactForMemory,
} from '../../src/server/ragEngine.ts';

function parseRespCommand(buf: Buffer): string[] {
  const lines = buf.toString('utf8').split('\r\n');
  if (!lines[0]?.startsWith('*')) return [];
  const count = Number(lines[0].slice(1));
  const args: string[] = [];
  let idx = 1;
  for (let i = 0; i < count && idx + 1 < lines.length; i++) {
    if (lines[idx].startsWith('$')) {
      args.push(lines[idx + 1]);
      idx += 2;
    }
  }
  return args;
}

function startMiniRedisServer() {
  const store = new Map<string, string>();
  const seenKeys: string[] = [];
  const server = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      const cmd = parseRespCommand(chunk);
      const op = (cmd[0] || '').toUpperCase();
      if (op === 'PING') {
        socket.write('+PONG\r\n');
      } else if (op === 'SETEX') {
        const key = cmd[1] || '';
        const val = cmd[3] || '';
        seenKeys.push(key);
        store.set(key, val);
        socket.write('+OK\r\n');
      } else if (op === 'GET') {
        const key = cmd[1] || '';
        seenKeys.push(key);
        const val = store.get(key);
        if (val === undefined) {
          socket.write('$-1\r\n');
        } else {
          socket.write(`$${Buffer.byteLength(val, 'utf8')}\r\n${val}\r\n`);
        }
      } else if (op === 'INCR') {
        const key = cmd[1] || '';
        seenKeys.push(key);
        const next = Number(store.get(key) || '0') + 1;
        store.set(key, String(next));
        socket.write(`:${next}\r\n`);
      } else if (op === 'EXPIRE') {
        socket.write(':1\r\n');
      } else {
        socket.write('-ERR unsupported\r\n');
      }
    });
  });

  return new Promise<{
    port: number;
    seenKeys: string[];
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        seenKeys,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

describe('AloRedisStore (namespaced RESP client)', () => {
  it('namespaces every key strictly under alo:gw:', () => {
    assert.equal(namespaceKey('cooldown:groq'), `${REDIS_PREFIX}cooldown:groq`);
    assert.equal(namespaceKey(`${REDIS_PREFIX}cache:x`), `${REDIS_PREFIX}cache:x`);
  });

  it('talks real RESP over TCP for PING, SETEX/GET (UTF-8 safe), and INCR/EXPIRE', async () => {
    const mock = await startMiniRedisServer();
    try {
      const redis = new AloRedisStore({ host: '127.0.0.1', port: mock.port, timeoutMs: 1000 });
      const ping = await redis.ping();
      assert.equal(ping.ok, true);
      assert.equal(ping.backend, 'redis');

      const cacheBackend = await redis.setCached('greeting', 'ALO ✅ gateway', 30);
      assert.equal(cacheBackend, 'redis');
      const cached = await redis.getCached('greeting');
      assert.equal(cached, 'ALO ✅ gateway');

      const cdBackend = await redis.setCooldown('openrouter:1', 60, '429 rate limited');
      assert.equal(cdBackend, 'redis');
      const cd = await redis.getCooldown('openrouter:1');
      assert.equal(cd.active, true);
      assert.equal(cd.backend, 'redis');

      const r1 = await redis.incrementRateLimit('key:abc', 60);
      const r2 = await redis.incrementRateLimit('key:abc', 60);
      assert.equal(r1.count, 1);
      assert.equal(r2.count, 2);
      assert.equal(r2.backend, 'redis');

      assert.ok(mock.seenKeys.length > 0);
      for (const k of mock.seenKeys) {
        assert.ok(k.startsWith(REDIS_PREFIX), `Expected key ${k} to start with ${REDIS_PREFIX}`);
      }
    } finally {
      await mock.close();
    }
  });

  it('falls back cleanly to in-memory TTL store when Redis is unreachable', async () => {
    const redis = new AloRedisStore({ host: '127.0.0.1', port: 1, timeoutMs: 250 });
    const ping = await redis.ping();
    assert.equal(ping.ok, false);
    assert.equal(ping.backend, 'memory_fallback');

    assert.equal(await redis.setCooldown('p1', 30, 'down'), 'memory_fallback');
    const cd = await redis.getCooldown('p1');
    assert.equal(cd.active, true);
    assert.equal(cd.backend, 'memory_fallback');

    const rl = await redis.incrementRateLimit('ip:1', 30);
    assert.equal(rl.count, 1);
    assert.equal(rl.backend, 'memory_fallback');
  });
});

describe('Local Hybrid RAG Engine', () => {
  it('redacts credentials and chunks long text with overlap', () => {
    const secretText = 'Token Bearer abc.def.ghi and key sk-1234567890abcdef';
    const redacted = redactForMemory(secretText);
    assert.equal(redacted.includes('abc.def.ghi'), false);
    assert.equal(redacted.includes('sk-1234567890abcdef'), false);

    const long = 'sentence '.repeat(180);
    const chunks = chunkText(long, 400, 80);
    assert.ok(chunks.length >= 3);
  });

  it('persists redacted chunks, isolates rooms, and recalls via BM25 when Ollama is disabled', async () => {
    const prev = process.env.ALO_RAG_DISABLE_OLLAMA;
    process.env.ALO_RAG_DISABLE_OLLAMA = 'true';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-rag-test-'));
    const storePath = path.join(tmpDir, 'rag-store.json');

    try {
      const ing1 = await ingestRagDocument({
        room: 'room:alolabs-code',
        title: 'Nginx SSE Config',
        content: 'Disable proxy_buffering and set Connection empty for SSE streaming. Secret sk-secretvalue1234567890',
        tags: ['nginx', 'sse'],
        storePath,
      });
      assert.equal(ing1.chunksIndexed, 1);
      assert.equal(ing1.embeddingMode, 'bm25_keyword_only');

      await ingestRagDocument({
        room: 'room:quota-ops',
        title: 'Redis Prefix Policy',
        content: 'All gateway Redis keys must use the alo:gw: namespace prefix.',
        tags: ['redis'],
        storePath,
      });

      const persisted = loadRagStore(storePath);
      assert.equal(persisted.chunks.length, 2);
      assert.equal(JSON.stringify(persisted).includes('sk-secretvalue1234567890'), false);

      const hitCode = await queryRagStore({
        query: 'nginx proxy_buffering SSE',
        room: 'room:alolabs-code',
        topK: 3,
        storePath,
      });
      assert.equal(hitCode.embeddingMode, 'bm25_keyword_only');
      assert.equal(hitCode.results.length, 1);
      assert.equal(hitCode.results[0].title, 'Nginx SSE Config');

      const isolated = await queryRagStore({
        query: 'alo:gw namespace prefix',
        room: 'room:alolabs-code',
        topK: 3,
        storePath,
      });
      assert.equal(isolated.results.length, 0);

      await assert.rejects(
        () =>
          ingestRagDocument({
            room: 'room:alolabs-code',
            title: 'Empty',
            content: '   ',
            storePath,
          }),
        /cannot be empty/i,
      );
    } finally {
      if (prev === undefined) delete process.env.ALO_RAG_DISABLE_OLLAMA;
      else process.env.ALO_RAG_DISABLE_OLLAMA = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
