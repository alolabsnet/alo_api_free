import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-websec-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'websec-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';
delete process.env.ALO_CORS_ORIGINS;

const { app } = await import('../server.ts');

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

test('CORS: allowlisted origin is reflected exactly', async () => {
  const resp = await fetch(`${baseUrl}/health`, { headers: { Origin: 'https://ai.alolabs.net' } });
  assert.equal(resp.headers.get('access-control-allow-origin'), 'https://ai.alolabs.net');
  assert.match(resp.headers.get('vary') || '', /Origin/);
});

test('CORS: look-alike and suffix-attack origins are never reflected', async () => {
  for (const origin of [
    'https://ai.alolabs.net.evil.example',
    'https://evil.example',
    'https://ai.alolabs.net:8443',
    'http://ai.alolabs.net',
    'null',
  ]) {
    const resp = await fetch(`${baseUrl}/health`, { headers: { Origin: origin } });
    assert.equal(resp.headers.get('access-control-allow-origin'), null, `origin ${origin} must not be allowed`);
    assert.match(resp.headers.get('vary') || '', /Origin/, 'Vary: Origin must be present on every response');
  }
});

test('CORS: preflight from an unknown origin gets no allow headers', async () => {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(resp.status, 204);
  assert.equal(resp.headers.get('access-control-allow-origin'), null);
});

test('security headers: production CSP forbids framing and inline scripts; nosniff and frame denial present', async () => {
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const resp = await fetch(`${baseUrl}/health`);
    const csp = resp.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.doesNotMatch(csp, /connect-src[^;]*ws:/);
    assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resp.headers.get('x-frame-options'), 'DENY');
  } finally {
    process.env.NODE_ENV = original;
  }
});

test('development CSP relaxes only what Vite HMR needs (inline preamble and ws:)', async () => {
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';
    const resp = await fetch(`${baseUrl}/health`);
    const csp = resp.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self' 'unsafe-inline'/);
    assert.match(csp, /connect-src 'self' ws: wss:/);
    assert.match(csp, /frame-ancestors 'none'/);
  } finally {
    process.env.NODE_ENV = original;
  }
});

test('HSTS is sent only in production mode', async () => {
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';
    let resp = await fetch(`${baseUrl}/health`);
    assert.equal(resp.headers.get('strict-transport-security'), null);
    process.env.NODE_ENV = 'production';
    resp = await fetch(`${baseUrl}/health`);
    assert.match(resp.headers.get('strict-transport-security') || '', /max-age=31536000/);
  } finally {
    process.env.NODE_ENV = original;
  }
});

test('request body over the 4 MB limit is rejected with a JSON error, not HTML or a crash', async () => {
  const big = JSON.stringify({ input: 'x'.repeat(5 * 1024 * 1024) });
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big,
  });
  assert.equal(resp.status, 413);
  assert.match(resp.headers.get('content-type') || '', /application\/json/);
});

test('malformed JSON returns a JSON 400, never an HTML stack trace', async () => {
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password": ',
  });
  assert.equal(resp.status, 400);
  assert.match(resp.headers.get('content-type') || '', /application\/json/);
  const text = await resp.text();
  assert.doesNotMatch(text, /<html|at Object\.|node_modules/);
});

test('unknown API paths return JSON 404, never the SPA HTML', async () => {
  const resp = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(resp.status, 404);
  assert.match(resp.headers.get('content-type') || '', /application\/json/);
});
