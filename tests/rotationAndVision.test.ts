import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-rotation-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = 'fedcba9876543210'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'rotation-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { loadState, saveState } = await import('../src/server/store.ts');
const { encryptToBlob, decryptFromBlob } = await import('../src/server/credentialPool.ts');
const { encryptCredential, decryptCredential, parseEncryptionKey } = await import('../src/server/security.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';
let apiKeySecret = '';
let upstream: http.Server;
let upstreamBase = '';
const authSeen: string[] = [];
let slowAbortedAt: number | null = null;

const CAPS_FULL = { toolCalling: true, vision: true, streaming: true, reasoning: false, structuredOutput: true };
const CAPS_TEXT = { toolCalling: true, vision: false, streaming: true, reasoning: false, structuredOutput: true };

function seedProviderAndModels(): void {
  const state = loadState();
  if (!state.providers.some((p) => p.id === 'prov_rot_test')) {
    state.providers.push({
      id: 'prov_rot_test', name: 'Rotation Test Upstream', type: 'openai',
      baseUrl: upstreamBase, enabled: true, priority: 1, isLocal: true,
      requiresApiKey: true, hasEnvKey: false, hasStoredCredential: false,
      healthStatus: 'unknown', healthMessage: 'test double', lastHealthCheckAt: null,
    } as never);
  }
  const mk = (id: string, capabilities: object, aliases: string[]) => {
    if (!state.models.some((m) => m.id === id)) {
      state.models.push({
        id, providerId: 'prov_rot_test', providerModelId: id.split(':')[1], kind: 'chat',
        enabled: true, classification: 'local', aliases, capabilities,
        contextWindow: 32768, maxOutputTokens: 1024,
        pricing: { inputPerMillionUsd: 0, outputPerMillionUsd: 0, note: 'test double', source: 'policy_note' },
        displayName: id, description: 'test double',
      } as never);
    }
  };
  mk('rot:vision-model', CAPS_FULL, ['alo-vision']);
  mk('rot:text-model', CAPS_TEXT, ['alo-vision', 'alo-auto']);
  // Two pool credentials: A is selected first (lower priority number),
  // its token is rejected upstream; B must take over on retry.
  const baseCred = {
    providerId: 'prov_rot_test', providerType: 'openai',
    accountHint: 'acct-a@example.com', ownerId: 'platform', ownership: 'platform',
    sharedAcrossAuthorizedUsers: true, authMethod: 'api_key',
    encryptedRefreshToken: null, hasRefreshToken: false, scopes: [],
    tokenEndpoint: null, accessTokenExpiresAt: null, enabled: true,
    priority: 1, weight: 1,
    quota: {
      state: 'AVAILABLE', remainingRequests: 100, remainingTokens: 100000,
      dailyLimit: null, monthlyLimit: null, resetAt: null, rateLimitWindowSec: null,
      reservedTokens: 0, source: 'unknown', lastVerifiedAt: null,
    },
    cooldownUntil: null, lastUsedAt: null, lastSuccessAt: null, lastFailureAt: null,
    lastError: '', totalRequests: 0, totalErrors: 0, consecutiveFailures: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  state.credentialPool = state.credentialPool.filter((c) => c.providerId !== 'prov_rot_test');
  state.credentialPool.push(
    { ...baseCred, quota: { ...baseCred.quota }, id: 'cred_rot_a', label: 'Account A', encryptedAccessToken: encryptToBlob('token-A') } as never,
    { ...baseCred, quota: { ...baseCred.quota }, id: 'cred_rot_b', label: 'Account B', encryptedAccessToken: encryptToBlob('token-B'), accountHint: 'acct-b@example.com' } as never,
  );
  saveState(state);
}

async function chat(model: string, content: unknown, apiKey = apiKeySecret): Promise<Response> {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content }] }),
  });
}

before(async () => {
  upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const auth = req.headers.authorization || '';
      authSeen.push(auth);
      if (req.url === '/models') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'discovered-model-1' }] }));
        return;
      }
      if (req.url === '/chat/completions') {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        if (auth === 'Bearer token-B' && rawBody.includes('slow')) {
          const started = Date.now();
          req.on('close', () => { slowAbortedAt = Date.now() - started; });
          setTimeout(() => {
            if (!res.writableEnded) {
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({
                id: 'x', object: 'chat.completion', created: 1700000000, model: 'm',
                choices: [{ index: 0, message: { role: 'assistant', content: 'late' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
              }));
            }
          }, 4000);
          return;
        }
        if (auth === 'Bearer token-A') {
          res.statusCode = 401;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: { message: 'invalid api key', code: 'invalid_api_key' } }));
          return;
        }
        if (auth === 'Bearer token-B') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            id: 'chatcmpl-test', object: 'chat.completion', created: 1700000000, model: 'm',
            choices: [{ index: 0, message: { role: 'assistant', content: 'ok-from-B' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
          }));
          return;
        }
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: { message: 'no/invalid token' } }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'unknown upstream path' } }));
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'rotation-test-admin-passcode' }),
  });
  assert.equal(login.status, 200);
  adminToken = ((await login.json()) as { token: string }).token;

  const keyResp = await fetch(`${baseUrl}/admin/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ name: 'rotation-test-key', ownerLabel: 'Rotation Tests' }),
  });
  assert.equal(keyResp.status, 201);
  apiKeySecret = ((await keyResp.json()) as { secret: string }).secret;

  seedProviderAndModels();
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

test('pool credential rotation: failed token A is revoked/cooled and token B serves the same request', async () => {
  authSeen.length = 0;
  const res = await chat('rot:text-model', 'hello');
  const txt1 = await res.text(); assert.equal(res.status, 200, `expected 200 after rotation, got ${res.status}: ${txt1.slice(0, 400)}`); const body1 = JSON.parse(txt1);
  assert.equal(body1.choices[0].message.content, 'ok-from-B');
  assert.ok(authSeen.includes('Bearer token-A'), 'first attempt must use pool token A');
  assert.ok(authSeen.includes('Bearer token-B'), 'retry must use rotated pool token B');

  const state = loadState();
  const a = state.credentialPool.find((c) => c.id === 'cred_rot_a');
  const b = state.credentialPool.find((c) => c.id === 'cred_rot_b');
  assert.ok(a && b);
  assert.equal(a.quota.state, 'AUTH_REVOKED', '401 must mark credential A AUTH_REVOKED');
  assert.equal(b.lastSuccessAt !== null, true);
});

test('alo-vision only routes to vision-capable models (no silent downgrade)', async () => {
  const res = await chat('alo-vision', [{ type: 'text', text: 'what is in this image?' }]);
  const txt2 = await res.text(); assert.equal(res.status, 200, `expected 200, got ${res.status}: ${txt2.slice(0, 400)}`);
  const body = JSON.parse(txt2) as { model: string };
  assert.equal(body.model, 'alo-vision');
  const st = loadState();
  const log = [...st.requestLogs].reverse().find((l) => l.requestedModel === 'alo-vision');
  assert.ok(log, 'request log for alo-vision should exist');
  assert.equal(log.selectedModelId, 'rot:vision-model', 'alo-vision must resolve to the vision-capable model, never the text-only one');
});

test('encryption-key rotation re-encrypts credentials and new key decrypts them', async () => {
  const newKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'.repeat(2);
  const res = await fetch(`${baseUrl}/admin/security/rotate-encryption-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ newEncryptionKey: newKey }),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { rotatedCredentials: number; rotatedPoolTokens: number };
  assert.ok(body.rotatedPoolTokens >= 2, 'pool tokens must be re-encrypted');

  const state = loadState();
  const b = state.credentialPool.find((c) => c.id === 'cred_rot_b')!;
  assert.equal(decryptFromBlob(b.encryptedAccessToken), 'token-B', 'rotated key must decrypt in-process');
  const blob = b.encryptedAccessToken as unknown as { ciphertext: string; iv: string; authTag: string };
  assert.equal(decryptCredential(blob, parseEncryptionKey(newKey)), 'token-B');
  assert.equal(decryptCredential(blob, parseEncryptionKey('fedcba9876543210'.repeat(4))), null, 'old key must no longer decrypt');

  // Gateway still serves inference after rotation.
  const chatRes = await chat('rot:text-model', 'still works?');
  assert.equal(chatRes.status, 200);
});

test('finish-connect health-checks and registers discovered models', async () => {
  const res = await fetch(`${baseUrl}/admin/providers/prov_rot_test/finish-connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ healthCheck: true, discover: true }),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { discoveredCount: number; registeredCount: number };
  assert.ok(body.discoveredCount >= 1);
  const state = loadState();
  assert.ok(state.models.some((m) => m.id === 'prov_rot_test:discovered-model-1' || m.providerModelId === 'discovered-model-1'));
});

test('client disconnect aborts the upstream request (no burned tokens)', async () => {
  slowAbortedAt = null;
  const ac = new AbortController();
  const pending = fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKeySecret}` },
    body: JSON.stringify({ model: 'rot:text-model', messages: [{ role: 'user', content: 'slow please' }] }),
    signal: ac.signal,
  }).catch(() => null);
  await new Promise((r) => setTimeout(r, 400));
  ac.abort();
  await pending;
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(slowAbortedAt !== null, 'upstream should observe the connection closing after client disconnect');
  assert.ok(slowAbortedAt < 3500, `upstream aborted too late (${slowAbortedAt}ms; full delay is 4000ms)`);
});
