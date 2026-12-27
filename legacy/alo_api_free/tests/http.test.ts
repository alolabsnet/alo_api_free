import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state + deterministic secrets BEFORE importing the server module
// (store.ts resolves the data dir from env at loadState() time).
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-gateway-http-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'test-admin-passcode-12345';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

async function req(pathname: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${pathname}`, init);
}

test('GET /health is a liveness probe with security headers', async () => {
  const resp = await req('/health');
  assert.equal(resp.status, 200);
  const body = (await resp.json()) as { status: string; service: string };
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'alo-ai-gateway');
  assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(resp.headers.get('x-frame-options'), 'DENY');
  assert.match(resp.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(resp.headers.get('x-powered-by'), null);
});

test('GET /ready reports provider readiness separately from liveness', async () => {
  const resp = await req('/ready');
  const body = (await resp.json()) as { ready: boolean; providersConfigured: number };
  assert.equal(typeof body.ready, 'boolean');
  assert.equal(typeof body.providersConfigured, 'number');
  // No upstream keys configured in this isolated test state.
  assert.equal(resp.status, body.ready ? 200 : 503);
});

test('CORS allows exact configured origins and rejects prefix lookalikes', async () => {
  const good = await req('/health', { headers: { Origin: 'https://ai.alolabs.net' } });
  assert.equal(good.headers.get('access-control-allow-origin'), 'https://ai.alolabs.net');

  const evil = await req('/health', { headers: { Origin: 'https://ai.alolabs.net.evil.example.com' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);

  const preflight = await req('/v1/chat/completions', {
    method: 'OPTIONS',
    headers: { Origin: 'https://ai.alolabs.net.evil.example.com', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
});

test('console quota endpoints require admin auth (401 when anonymous)', async () => {
  for (const pathname of ['/api/playground/run', '/api/decisions/classify', '/api/thinking/analyze']) {
    const resp = await req(pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'hello', protocol: 'anthropic', payload: {} }),
    });
    assert.equal(resp.status, 401, `${pathname} should require admin`);
    const body = (await resp.json()) as { error?: { type?: string } };
    assert.equal(body.error?.type, 'authentication_error');
  }
});

test('public overview contains no sensitive collections or env fingerprint', async () => {
  const resp = await req('/api/public/overview');
  assert.equal(resp.status, 200);
  const body = (await resp.json()) as Record<string, unknown>;
  assert.equal(body.access, 'public');
  assert.equal(body.isAdmin, false);
  assert.deepEqual(body.apiKeys, []);
  assert.deepEqual(body.credentialPool, []);
  assert.deepEqual(body.recentLogs, []);
  assert.deepEqual(body.auditEvents, []);
  const routing = body.routingPolicy as { aliasBindings: Record<string, string[]> };
  assert.deepEqual(routing.aliasBindings['alo-auto'], []);
  const envStatus = body.envStatus as { detailedEnvStatusAvailable?: boolean; encryptionKeyConfigured?: boolean };
  assert.equal(envStatus.detailedEnvStatusAvailable, false);
  assert.equal(envStatus.encryptionKeyConfigured, false);
  const providers = body.providers as Array<Record<string, unknown>>;
  assert.ok(providers.length >= 1);
  assert.equal(providers[0].baseUrl, undefined, 'public providers must not expose baseUrl');
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes('keyHash'), 'public payload must not contain key hashes');
  assert.ok(!serialized.includes('passwordHash'), 'public payload must not contain password hashes');
});

test('admin login flow: wrong password 401, env passcode issues session, admin overview is full', async () => {
  const wrong = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-password' }),
  });
  assert.equal(wrong.status, 401);

  const ok = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-admin-passcode-12345' }),
  });
  assert.equal(ok.status, 200);
  const session = (await ok.json()) as { token: string; actor: string };
  assert.ok(session.token.startsWith('alo_sess_'));
  adminToken = session.token;

  const anon = await req('/admin/overview');
  assert.equal(anon.status, 401);

  const full = await req('/admin/overview', { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(full.status, 200);
  const body = (await full.json()) as Record<string, unknown>;
  assert.equal(body.access, 'admin');
  assert.equal(body.isAdmin, true);
  assert.ok(Array.isArray(body.apiKeys));
  const envStatus = body.envStatus as { detailedEnvStatusAvailable?: boolean };
  assert.equal(envStatus.detailedEnvStatusAvailable, true);
});

test('authenticated playground reaches routing (503 no eligible target, not 401)', async () => {
  const resp = await req('/api/playground/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      protocol: 'anthropic',
      payload: { model: 'alo-auto', messages: [{ role: 'user', content: 'hi' }] },
    }),
  });
  assert.equal(resp.status, 503);
  const body = (await resp.json()) as { error?: { message?: string } };
  assert.match(body.error?.message || '', /No compatible available model/);
});

test('/v1/chat/completions without an API key returns structured 401', async () => {
  const resp = await req('/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'alo-auto', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(resp.status, 401);
  const body = (await resp.json()) as { error?: { type?: string } };
  assert.equal(body.error?.type, 'authentication_error');
});

test('unknown API routes return JSON 404 (not SPA HTML)', async () => {
  for (const pathname of ['/api/does-not-exist', '/v1/does-not-exist', '/admin/does-not-exist']) {
    const resp = await req(pathname);
    assert.equal(resp.status, 404, pathname);
    const body = (await resp.json()) as { error?: { type?: string } };
    assert.equal(body.error?.type, 'not_found_error', pathname);
  }
});

test('malformed JSON returns 400 JSON error and server stays alive', async () => {
  const resp = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not valid json',
  });
  assert.equal(resp.status, 400);
  const body = (await resp.json()) as { error?: { type?: string } };
  assert.equal(body.error?.type, 'invalid_request_error');

  const alive = await req('/health');
  assert.equal(alive.status, 200);
});

test('docs endpoint serves allowlisted docs and rejects unknown ids', async () => {
  const ok = await req('/api/docs/readme');
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { id: string; content: string };
  assert.equal(body.id, 'readme');
  assert.ok(body.content.length > 0);

  const missing = await req('/api/docs/no-such-doc');
  assert.equal(missing.status, 404);
});

test('admin login is rate limited per IP', async () => {
  let saw429 = false;
  for (let i = 0; i < 15; i++) {
    const resp = await req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: `brute-force-${i}` }),
    });
    if (resp.status === 429) saw429 = true;
    await resp.text().catch(() => '');
  }
  assert.equal(saw429, true, 'expected a 429 after repeated failed admin logins');
});
