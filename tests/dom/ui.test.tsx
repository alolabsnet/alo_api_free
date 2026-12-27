import './setup.ts';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { AdminAuthModal } from '../../src/components/AdminAuthModal.tsx';
import { AlertsPanel } from '../../src/components/AlertsPanel.tsx';
import { getAdminToken, setAdminToken } from '../../src/api.ts';
import { render, settle, byText, buttonByName, typeInto, click, submit, type Rendered } from './helpers.tsx';

type Route = (url: string, init: RequestInit) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

const realFetch = globalThis.fetch;
const calls: { url: string; method: string; body: string | null }[] = [];
let mounted: Rendered | null = null;

function mockFetch(route: Route) {
  calls.length = 0;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: typeof init.body === 'string' ? init.body : null });
    const { status = 200, body } = await route(url, init);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

beforeEach(() => {
  setAdminToken(null);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(async () => {
  if (mounted) await mounted.unmount();
  mounted = null;
  globalThis.fetch = realFetch;
});

// ------------------------------------------------------------ admin login

test('login modal renders nothing when closed and makes no network call', async () => {
  mockFetch(() => ({ body: {} }));
  mounted = await render(<AdminAuthModal open={false} onClose={() => {}} onAuthenticated={() => {}} />);
  assert.equal(mounted.container.innerHTML, '');
  assert.equal(calls.length, 0);
});

test('login modal shows sign-in for an already-claimed gateway', async () => {
  mockFetch((url) => (url === '/api/auth/status' ? { body: { needsClaim: false, hasEnvPasscode: false } } : { body: {} }));
  mounted = await render(<AdminAuthModal open onClose={() => {}} onAuthenticated={() => {}} />);
  await settle();
  assert.ok(byText(mounted.container, 'Admin Sign In'));
  assert.ok(mounted.container.querySelector('input[type="password"]'));
});

test('wrong password shows the server error and keeps the token out of browser storage', async () => {
  mockFetch((url) => {
    if (url === '/api/auth/status') return { body: { needsClaim: false, hasEnvPasscode: true } };
    return { status: 401, body: { error: 'Invalid admin credentials.' } };
  });
  let authed = false;
  mounted = await render(<AdminAuthModal open onClose={() => {}} onAuthenticated={() => { authed = true; }} />);
  await settle();
  const input = mounted.container.querySelector('input[type="password"]') as HTMLInputElement;
  await typeInto(input, 'nope');
  await submit(input.closest('form') as HTMLFormElement);
  await settle();
  assert.ok(byText(mounted.container, 'Invalid admin credentials.'), 'server error must be visible to the user');
  assert.equal(authed, false);
  assert.equal(getAdminToken(), null);
  assert.equal(window.localStorage.length, 0);
  assert.equal(window.sessionStorage.length, 0);
});

test('successful sign-in keeps the session token in memory only and closes the modal', async () => {
  mockFetch((url) => {
    if (url === '/api/auth/status') return { body: { needsClaim: false, hasEnvPasscode: true } };
    return { body: { token: 'session-token-abc', actor: 'super-admin' } };
  });
  let actor = '';
  let closed = false;
  mounted = await render(
    <AdminAuthModal open onClose={() => { closed = true; }} onAuthenticated={(a) => { actor = a; }} />,
  );
  await settle();
  const input = mounted.container.querySelector('input[type="password"]') as HTMLInputElement;
  await typeInto(input, 'the-passcode');
  await submit(input.closest('form') as HTMLFormElement);
  await settle();
  assert.equal(actor, 'super-admin');
  assert.equal(closed, true);
  assert.equal(getAdminToken(), 'session-token-abc');
  assert.equal(window.localStorage.length, 0, 'token must never be persisted to localStorage');
  const login = calls.find((c) => c.url === '/api/auth/login');
  assert.ok(login);
  assert.equal(JSON.parse(login!.body!).password, 'the-passcode');
});

test('first-run claim rejects a short password and mismatched confirmation before any request', async () => {
  mockFetch((url) => (url === '/api/auth/status' ? { body: { needsClaim: true, hasEnvPasscode: false } } : { body: {} }));
  mounted = await render(<AdminAuthModal open onClose={() => {}} onAuthenticated={() => {}} />);
  await settle();
  assert.ok(byText(mounted.container, 'Set Up Admin Access'));
  const [pw, confirm] = Array.from(mounted.container.querySelectorAll('input[type="password"]')) as HTMLInputElement[];
  await typeInto(pw, 'short');
  await typeInto(confirm, 'short');
  await submit(pw.closest('form') as HTMLFormElement);
  await settle();
  assert.ok(byText(mounted.container, 'Use at least 8 characters for the admin password.'));

  await typeInto(pw, 'long-enough-1');
  await typeInto(confirm, 'different-2');
  await submit(pw.closest('form') as HTMLFormElement);
  await settle();
  assert.ok(byText(mounted.container, 'Passwords do not match.'));
  assert.equal(calls.some((c) => c.url === '/api/auth/claim-admin'), false, 'no claim request on client-side validation failure');
});

test('the close control calls onClose', async () => {
  mockFetch(() => ({ body: { needsClaim: false, hasEnvPasscode: false } }));
  let closed = false;
  mounted = await render(<AdminAuthModal open onClose={() => { closed = true; }} onAuthenticated={() => {}} />);
  await settle();
  await click(buttonByName(mounted.container, 'Close') as HTMLButtonElement);
  assert.equal(closed, true);
});

// ------------------------------------------------------------ alerts panel

const ALERTS_PAYLOAD = {
  rules: {
    storage_failure: { enabled: true, threshold: 1, windowMinutes: 60, severity: 'critical' },
    latency: { enabled: true, threshold: 15000, windowMinutes: 15, severity: 'warning' },
  },
  events: [],
  firing: 0,
  currentConditions: [],
  lastEvaluatedAt: null,
  channels: [],
  evaluationIntervalSeconds: 60,
  note: 'Gateway downtime is detected by an external probe against GET /health, not in-process.',
};

test('alerts panel asks for sign-in and makes no admin request when unauthenticated', async () => {
  mockFetch(() => ({ body: {} }));
  let prompted = 0;
  mounted = await render(<AlertsPanel isAdmin={false} onRequireAdmin={() => { prompted += 1; }} />);
  await settle();
  assert.ok(byText(mounted.container, 'Admin sign-in is required to view alert history and conditions.'));
  assert.equal(calls.length, 0, 'no request may be made without an admin session');
  await click(buttonByName(mounted.container, 'Sign in as admin') as HTMLButtonElement);
  assert.equal(prompted, 1);
});

test('alerts panel shows a loading state while the request is in flight', async () => {
  setAdminToken('tok');
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  mockFetch(async () => { await gate; return { body: ALERTS_PAYLOAD }; });
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  assert.ok(byText(mounted.container, 'Loading alerts…'));
  release();
  await settle();
  assert.equal(byText(mounted.container, 'Loading alerts…'), null);
});

test('alerts panel shows a clear error when the admin request fails', async () => {
  setAdminToken('expired');
  mockFetch(() => ({ status: 401, body: { error: 'Admin session expired.' } }));
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  await settle();
  const alert = mounted.container.querySelector('[role="alert"]');
  assert.ok(alert && /Could not load alerts: Admin session expired\./.test(alert.textContent || ''));
});

test('alerts panel renders explicit empty states for a healthy gateway', async () => {
  setAdminToken('tok');
  mockFetch(() => ({ body: ALERTS_PAYLOAD }));
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  await settle();
  assert.ok(byText(mounted.container, 'No active alert conditions.'));
  assert.ok(byText(mounted.container, 'No alert events recorded yet.'));
  assert.ok(mounted.container.textContent?.includes('None configured'));
  assert.ok(byText(mounted.container, 'storage_failure'), 'rules table lists configured categories');
});

test('alerts panel renders active conditions and history rows from the API', async () => {
  setAdminToken('tok');
  mockFetch(() => ({
    body: {
      ...ALERTS_PAYLOAD,
      firing: 1,
      lastEvaluatedAt: '2026-12-27T12:00:00.000Z',
      currentConditions: [{ category: 'storage_failure', severity: 'critical', title: 'State persistence failure', detail: '3 state write(s) failed.' }],
      events: [{
        id: 'alert_1', category: 'storage_failure', severity: 'critical', title: 'State persistence failure',
        detail: '3 state write(s) failed.', status: 'firing', openedAt: '2026-12-27T11:50:00.000Z',
        lastSeenAt: '2026-12-27T12:00:00.000Z', occurrences: 4,
      }],
      channels: [{ name: 'webhook', configured: true }],
    },
  }));
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  await settle();
  assert.ok(byText(mounted.container, 'State persistence failure:'), 'condition title is rendered');
  assert.ok(mounted.container.textContent?.includes('3 state write(s) failed.'));
  assert.ok(mounted.container.textContent?.includes('Firing now'));
  assert.ok(mounted.container.textContent?.includes('webhook'));
  const row = Array.from(mounted.container.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('alert_1') || tr.textContent?.includes('firing'));
  assert.ok(row, 'history row rendered');
  assert.ok(row!.textContent?.includes('4'), 'occurrence count shown');
});

test('Evaluate now calls the real endpoint and shows the run summary', async () => {
  setAdminToken('tok');
  let evaluated = false;
  mockFetch((url, init) => {
    if (url === '/admin/alerts/evaluate' && (init.method || '') === 'POST') {
      evaluated = true;
      return { body: { summary: { evaluatedAt: '2026-12-27T12:01:00.000Z', conditions: 1, opened: 1, reminded: 0, resolved: 0, deliveries: 0, failedDeliveries: 0, firing: 1 } } };
    }
    return { body: ALERTS_PAYLOAD };
  });
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  await settle();
  await click(buttonByName(mounted.container, 'Evaluate now') as HTMLButtonElement);
  await settle();
  assert.equal(evaluated, true);
  assert.ok(mounted.container.textContent?.includes('1 opened'));
});

test('a failed evaluation surfaces an error instead of failing silently', async () => {
  setAdminToken('tok');
  mockFetch((url, init) => {
    if (url === '/admin/alerts/evaluate' && (init.method || '') === 'POST') return { status: 500, body: { error: 'Storage unavailable.' } };
    return { body: ALERTS_PAYLOAD };
  });
  mounted = await render(<AlertsPanel isAdmin onRequireAdmin={() => {}} />);
  await settle();
  await click(buttonByName(mounted.container, 'Evaluate now') as HTMLButtonElement);
  await settle();
  const alerts = Array.from(mounted.container.querySelectorAll('[role="alert"]')).map((a) => a.textContent || '');
  assert.ok(alerts.some((t) => t.includes('Evaluation failed: Storage unavailable.')));
});
