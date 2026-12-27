import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-p0-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '00112233445566778899aabbccddeeff'.repeat(2);
process.env.ALO_ADMIN_PASSCODE = 'p0-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');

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
    body: JSON.stringify({ password: 'p0-test-admin-passcode' }),
  });
  assert.equal(login.status, 200);
  adminToken = ((await login.json()) as { token: string }).token;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

test('P0: sensitive endpoints reject unauthenticated requests', async () => {
  const probes: Array<[string, string, Record<string, unknown> | undefined]> = [
    ['POST', '/api/decisions/classify', {}],
    ['POST', '/api/thinking/analyze', {}],
    ['POST', '/api/playground/run', {}],
    ['GET', '/admin/overview', undefined],
    ['GET', '/admin/keys', undefined],
    ['GET', '/admin/providers', undefined],
    ['GET', '/admin/usage', undefined],
    ['GET', '/admin/logs', undefined],
    ['GET', '/admin/audit', undefined],
    ['GET', '/admin/credentials', undefined],
    ['GET', '/admin/backup/export', undefined],
  ];
  for (const [method, urlPath, body] of probes) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    assert.ok(res.status === 401 || res.status === 403, `${method} ${urlPath} unauthenticated -> HTTP ${res.status}, expected 401/403`);
    await res.text();
  }
});

test('P0: admin token still works (positive control)', async () => {
  const res = await fetch(`${baseUrl}/admin/overview`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(res.status, 200);
  await res.text();
});

test('P0: public catalogs contain no secret or config-status fields', async () => {
  for (const urlPath of ['/v1/models', '/v1/providers']) {
    const res = await fetch(`${baseUrl}${urlPath}`);
    assert.equal(res.status, 200, `${urlPath} should be a public catalog`);
    const raw = await res.text();
    for (const leaked of ['accountHint', 'encryptedAccessToken', 'encryptedRefreshToken', 'hasEnvKey', 'hasStoredCredential', 'ownerEmail', 'ciphertext', 'authTag']) {
      assert.ok(!raw.includes(`"${leaked}"`), `${urlPath} must not expose "${leaked}"`);
    }
  }
});

test('P0: security headers present on public responses', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('content-security-policy'), 'CSP header expected');
  await res.text();
});

test('P0: login rejects wrong passcode', async () => {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-passcode-value' }),
  });
  assert.ok(res.status === 401 || res.status === 403, `expected 401/403, got ${res.status}`);
  await res.text();
});
