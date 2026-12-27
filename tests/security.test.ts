import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-security-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'security-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { isPrivateOrLoopbackIp } = await import('../src/server/security.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

async function login(): Promise<string> {
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'security-test-admin-passcode' }),
  });
  assert.equal(resp.status, 200);
  return ((await resp.json()) as { token: string }).token;
}

test('oversized JSON bodies are rejected with 413 (request-size abuse)', async () => {
  const bigBody = JSON.stringify({ password: 'x'.repeat(5_000_000) });
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bigBody,
  });
  assert.equal(resp.status, 413);
});

test('logout invalidates the admin session token', async () => {
  const token = await login();
  const okResp = await fetch(`${baseUrl}/admin/overview`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(okResp.status, 200);

  const logoutResp = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(logoutResp.status, 200);

  const afterResp = await fetch(`${baseUrl}/admin/overview`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(afterResp.status, 401);
});

test('new platform/metrics surfaces are admin-gated', async () => {
  for (const path of ['/admin/platform/metrics', '/admin/platform/runs', '/admin/platform/jobs']) {
    const resp = await fetch(`${baseUrl}${path}`);
    assert.equal(resp.status, 401, `${path} must require admin`);
  }
});

test('private/loopback IP classification covers IPv4, IPv6, mapped, CGNAT, link-local', () => {
  const blocked = [
    '127.0.0.1', '10.0.0.1', '192.168.1.1', '172.16.0.1', '172.31.255.255',
    '100.64.1.1', '169.254.169.254', '0.0.0.0',
    '::1', 'fe80::1', 'fd00::1', 'fc00::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1',
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrLoopbackIp(ip), true, `${ip} must be classified private/loopback`);
  }
  const allowed = [
    '8.8.8.8', '1.1.1.1', '93.184.216.34',
    '2606:4700:4700::1111', '::ffff:8.8.8.8',
  ];
  for (const ip of allowed) {
    assert.equal(isPrivateOrLoopbackIp(ip), false, `${ip} must be classified public`);
  }
});
