import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-alerts-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'alerts-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';
process.env.ALO_ALERT_EVAL_INTERVAL_SECONDS = '0';

const { app } = await import('../server.ts');
const { loadState, saveState, appendAudit } = await import('../src/server/store.ts');
const { recordSignal, resetSignals, countSignals } = await import('../src/server/signals.ts');
const {
  DEFAULT_ALERT_RULES,
  MIN_SAMPLE,
  evaluateAlertConditions,
  mergeAlertRules,
  validateAlertRulesPatch,
} = await import('../src/server/alertRules.ts');
const { runAlertEvaluation, createWebhookChannel, RENOTIFY_COOLDOWN_MS, MAX_ALERT_EVENTS } = await import('../src/server/alerts.ts');
const { getStateFilePath } = await import('../src/server/store.ts');

const NOW = Date.parse('2026-12-27T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

function freshState() {
  const state = loadState();
  state.providers = [];
  state.circuitBreakers = [];
  state.requestLogs = [];
  state.agentRuns = [];
  state.platformJobs = [];
  state.alertEvents = [];
  state.alertRules = { ...DEFAULT_ALERT_RULES };
  return state;
}

function logAt(ms: number, httpStatus: number, latencyMs = 100) {
  return {
    id: `req_${ms}_${httpStatus}_${latencyMs}`, requestId: 'r', timestamp: iso(ms), protocol: 'openai', keyId: 'k',
    keyPrefix: 'sk', requestedModel: 'm', resolvedAlias: null, selectedProviderId: null, selectedModelId: null,
    routingDecision: 'x', fallbackAttempts: [], fallbackReason: null, classification: 'free_hosted', isLocal: false,
    streamed: false, httpStatus, latencyMs, inputTokens: 1, outputTokens: 1, tokenAccounting: 'estimated',
    estimatedCostUsd: 0, stopReason: 'stop',
  } as never;
}

before(() => resetSignals());
after(() => fs.rmSync(tmpDataDir, { recursive: true, force: true }));

// ------------------------------------------------------- pure rule evaluation

test('a healthy state produces no alert conditions', () => {
  const state = freshState();
  for (let i = 0; i < 50; i++) state.requestLogs.push(logAt(NOW - 1000 * i, 200, 500));
  assert.deepEqual(evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW), []);
});

test('error-rate alert requires a minimum sample and a ratio at or above the threshold', () => {
  const state = freshState();
  // 4 of 9 are 5xx (44%) but the sample (9) is below MIN_SAMPLE -> no alert.
  for (let i = 0; i < MIN_SAMPLE - 5; i++) state.requestLogs.push(logAt(NOW - 1000, 200));
  for (let i = 0; i < 4; i++) state.requestLogs.push(logAt(NOW - 1000, 500));
  assert.equal(MIN_SAMPLE - 5 + 4 < MIN_SAMPLE, true);
  assert.equal(evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'error_rate').length, 0);

  // Now 10 requests with 3 server errors (30%) >= 20% -> alert.
  const s2 = freshState();
  for (let i = 0; i < 7; i++) s2.requestLogs.push(logAt(NOW - 1000, 200));
  for (let i = 0; i < 3; i++) s2.requestLogs.push(logAt(NOW - 1000, 502));
  const conds = evaluateAlertConditions(s2, DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'error_rate');
  assert.equal(conds.length, 1);
  assert.match(conds[0].detail, /3\/10/);
});

test('503 capability/no-model responses and 499 disconnects do not count as server errors', () => {
  const state = freshState();
  for (let i = 0; i < 20; i++) state.requestLogs.push(logAt(NOW - 1000, i % 2 ? 503 : 499));
  assert.equal(evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'error_rate').length, 0);
});

test('latency alert uses p95 and ignores logs outside the window', () => {
  const state = freshState();
  for (let i = 0; i < 20; i++) state.requestLogs.push(logAt(NOW - 1000, 200, 20000));
  // Old slow traffic far outside the 15-minute window must not count.
  for (let i = 0; i < 50; i++) state.requestLogs.push(logAt(NOW - 3 * 3600_000, 200, 1));
  const conds = evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'latency');
  assert.equal(conds.length, 1);
  assert.match(conds[0].detail, /p95 latency 20000 ms/);
});

test('provider failure fires for offline providers and for OPEN circuit breakers', () => {
  const state = freshState();
  state.providers.push({ id: 'p1', name: 'Alpha', enabled: true, healthStatus: 'offline', healthMessage: 'down' } as never);
  state.providers.push({ id: 'p2', name: 'Beta', enabled: true, healthStatus: 'healthy', healthMessage: '' } as never);
  state.circuitBreakers.push({ providerId: 'p2', state: 'OPEN' } as never);
  const names = evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW)
    .filter((c) => c.category === 'provider_failure').map((c) => c.title).sort();
  assert.deepEqual(names, ['Provider unhealthy: Alpha', 'Provider unhealthy: Beta']);
});

test('rate-limit abuse is per API key and counts only the noisiest key', () => {
  resetSignals();
  for (let i = 0; i < 49; i++) recordSignal('rate_limited', 'key_a', NOW - 1000);
  assert.equal(evaluateAlertConditions(freshState(), DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'rate_limit_abuse').length, 0);
  for (let i = 0; i < 2; i++) recordSignal('rate_limited', 'key_a', NOW - 1000);
  recordSignal('rate_limited', 'key_b', NOW - 1000);
  const conds = evaluateAlertConditions(freshState(), DEFAULT_ALERT_RULES, NOW).filter((c) => c.category === 'rate_limit_abuse');
  assert.equal(conds.length, 1);
  assert.equal(conds[0].fingerprint, 'rate_limit_abuse:key_a');
  resetSignals();
});

test('quota exhaustion, storage failure and security incidents fire from signals within their windows', () => {
  resetSignals();
  recordSignal('daily_quota_exhausted', 'key_q', NOW - 1000);
  recordSignal('storage_failure', 'state-file', NOW - 1000);
  for (let i = 0; i < 20; i++) recordSignal('login_failed', '203.0.113.9', NOW - 1000);
  // Outside the 60-minute quota window: must not count.
  recordSignal('daily_quota_exhausted', 'key_old', NOW - 5 * 3600_000);
  const cats = evaluateAlertConditions(freshState(), DEFAULT_ALERT_RULES, NOW).map((c) => c.category);
  assert.ok(cats.includes('quota_exhaustion'));
  assert.ok(cats.includes('storage_failure'));
  assert.ok(cats.includes('security_incident'));
  resetSignals();
});

test('agent and job failures only count recent failed records', () => {
  const state = freshState();
  state.agentRuns.push({ id: 'run1', status: 'failed', updatedAt: iso(NOW - 60_000) } as never);
  state.agentRuns.push({ id: 'run2', status: 'failed', updatedAt: iso(NOW - 10 * 3600_000) } as never);
  state.platformJobs.push({ id: 'j1', status: 'failed', createdAt: iso(NOW - 2 * 3600_000), finishedAt: iso(NOW - 60_000) } as never);
  state.platformJobs.push({ id: 'j2', status: 'failed', createdAt: iso(NOW - 9 * 3600_000), finishedAt: null } as never);
  const conds = evaluateAlertConditions(state, DEFAULT_ALERT_RULES, NOW);
  assert.match(conds.find((c) => c.category === 'agent_failure')!.detail, /^1 agent run/);
  assert.match(conds.find((c) => c.category === 'job_failure')!.detail, /^1 background job/);
});

test('disabled rules never fire', () => {
  resetSignals();
  recordSignal('storage_failure', 'state-file', NOW - 1000);
  const rules = { ...DEFAULT_ALERT_RULES, storage_failure: { ...DEFAULT_ALERT_RULES.storage_failure, enabled: false } };
  assert.equal(evaluateAlertConditions(freshState(), rules, NOW).some((c) => c.category === 'storage_failure'), false);
  resetSignals();
});

// ------------------------------------------------------------- rule validation

test('rule patches are validated strictly', () => {
  assert.equal(validateAlertRulesPatch({ latency: { threshold: 5000 } }).ok, true);
  assert.equal(validateAlertRulesPatch({ nonsense: { threshold: 1 } }).ok, false);
  assert.equal(validateAlertRulesPatch({ latency: { severity: 'apocalyptic' } }).ok, false);
  assert.equal(validateAlertRulesPatch({ error_rate: { threshold: 5 } }).ok, false, 'error_rate threshold is a ratio');
  assert.equal(validateAlertRulesPatch({ latency: { windowMinutes: 0 } }).ok, false);
  assert.equal(validateAlertRulesPatch({ latency: { threshold: -1 } }).ok, false);
});

test('persisted rules are merged over defaults; invalid persisted values are ignored', () => {
  const merged = mergeAlertRules({ latency: { enabled: false, threshold: 1, windowMinutes: 5, severity: 'info' }, error_rate: 'garbage' });
  assert.equal(merged.latency.enabled, false);
  assert.deepEqual(merged.error_rate, DEFAULT_ALERT_RULES.error_rate);
  assert.deepEqual(merged.job_failure, DEFAULT_ALERT_RULES.job_failure);
});

// ------------------------------------------------------- stateful runner

test('a firing condition opens one event, dedupes repeats, and re-notifies only after cooldown', async () => {
  resetSignals();
  const sent: string[] = [];
  const channel = { name: 'test', async send(n: { kind: string }) { sent.push(n.kind); return { ok: true as const }; } };
  const state = freshState();
  recordSignal('storage_failure', 'state-file', NOW);

  await runAlertEvaluation(state, { now: NOW, channels: [channel] });
  await runAlertEvaluation(state, { now: NOW + 1000, channels: [channel] });
  await runAlertEvaluation(state, { now: NOW + 2000, channels: [channel] });

  const events = state.alertEvents.filter((e) => e.fingerprint === 'storage_failure:state-file');
  assert.equal(events.length, 1, 'repeats must not create duplicate events');
  assert.equal(events[0].occurrences, 3);
  assert.deepEqual(sent, ['opened'], 'no re-notification inside the cooldown');

  await runAlertEvaluation(state, { now: NOW + RENOTIFY_COOLDOWN_MS + 5000, channels: [channel] });
  assert.deepEqual(sent, ['opened', 'reminder'], 're-notify after cooldown');
  resetSignals();
});

test('an alert resolves when its condition clears and resolution is delivered and audited', async () => {
  resetSignals();
  const sent: string[] = [];
  const channel = { name: 'test', async send(n: { kind: string }) { sent.push(n.kind); return { ok: true as const }; } };
  const state = freshState();
  recordSignal('storage_failure', 'state-file', NOW);
  await runAlertEvaluation(state, { now: NOW, channels: [channel] });
  // Signal ages out of the 60-minute window.
  await runAlertEvaluation(state, { now: NOW + 2 * 3600_000, channels: [channel] });
  const ev = state.alertEvents.find((e) => e.fingerprint === 'storage_failure:state-file')!;
  assert.equal(ev.status, 'resolved');
  assert.ok(ev.resolvedAt);
  assert.deepEqual(sent, ['opened', 'resolved']);
  assert.ok(state.auditEvents.some((a) => a.action === 'alert_resolved' && a.target === 'storage_failure:state-file'));
  resetSignals();
});

test('delivery failures are recorded on the event and never throw out of the evaluator', async () => {
  resetSignals();
  const failing = { name: 'flaky', async send() { throw new Error('boom https://hooks.example.com/secret'); } };
  const state = freshState();
  recordSignal('storage_failure', 'state-file', NOW);
  const { summary } = await runAlertEvaluation(state, { now: NOW, channels: [failing] });
  assert.equal(summary.failedDeliveries, 1);
  const ev = state.alertEvents[0];
  assert.equal(ev.deliveries[0].ok, false);
  assert.ok(!String(ev.deliveries[0].error).includes('hooks.example.com'), 'delivery errors must not leak URLs');
  resetSignals();
});

test('history trimming never drops a firing alert', async () => {
  const state = freshState();
  state.alertEvents = Array.from({ length: MAX_ALERT_EVENTS + 20 }, (_, i) => ({
    id: `old_${i}`, category: 'latency', severity: 'info', fingerprint: `old:${i}`, title: 't', detail: 'd',
    status: 'resolved', openedAt: iso(NOW), lastSeenAt: iso(NOW), lastNotifiedAt: null, resolvedAt: iso(NOW),
    occurrences: 1, deliveries: [],
  })) as never;
  // A firing event whose condition is still active must survive trimming.
  recordSignal('storage_failure', 'state-file', NOW);
  state.alertEvents.push({
    id: 'live', category: 'storage_failure', severity: 'critical', fingerprint: 'storage_failure:state-file',
    title: 't', detail: 'd', status: 'firing', openedAt: iso(NOW), lastSeenAt: iso(NOW), lastNotifiedAt: iso(NOW),
    resolvedAt: null, occurrences: 1, deliveries: [],
  } as never);
  await runAlertEvaluation(state, { now: NOW, channels: [] });
  assert.ok(state.alertEvents.length <= MAX_ALERT_EVENTS);
  assert.ok(state.alertEvents.some((e) => e.id === 'live' && e.status === 'firing'));
  resetSignals();
});

test('webhook channel requires https and rejects embedded credentials', () => {
  assert.equal(createWebhookChannel('http://hooks.example.com/x'), null);
  assert.equal(createWebhookChannel('https://user:pw@hooks.example.com/x'), null);
  assert.equal(createWebhookChannel('not a url'), null);
  assert.equal(createWebhookChannel('https://hooks.example.com/x')?.name, 'webhook');
});

test('a failed evaluation save surfaces as a storage_failure signal', () => {
  resetSignals();
  // Point the data dir at a regular file so the state directory cannot be created.
  const blocker = path.join(tmpDataDir, 'not-a-dir');
  fs.writeFileSync(blocker, 'x');
  const original = process.env.ALO_GATEWAY_DATA_DIR;
  process.env.ALO_GATEWAY_DATA_DIR = path.join(blocker, 'nested');
  try {
    assert.ok(getStateFilePath().startsWith(path.join(blocker, 'nested')));
    assert.throws(() => saveState(freshState()));
    assert.equal(countSignals('storage_failure', 60 * 60_000), 1);
  } finally {
    process.env.ALO_GATEWAY_DATA_DIR = original;
    fs.rmSync(blocker, { force: true });
  }
  resetSignals();
});

// ------------------------------------------------------- admin HTTP surface

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'alerts-test-admin-passcode' }),
  });
  adminToken = ((await login.json()) as { token: string }).token;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('alert admin endpoints require an admin session', async () => {
  for (const [method, p] of [['GET', '/admin/alerts'], ['PUT', '/admin/alerts/rules'], ['POST', '/admin/alerts/evaluate']] as const) {
    const resp = await fetch(`${baseUrl}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
    assert.equal(resp.status, 401, `${method} ${p} must require admin`);
  }
});

test('admin can read alerts, update rules with validation, and run an evaluation', async () => {
  const auth = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };
  const get = await fetch(`${baseUrl}/admin/alerts`, { headers: auth });
  assert.equal(get.status, 200);
  const body = (await get.json()) as { rules: Record<string, unknown>; channels: unknown[]; note: string };
  assert.ok(body.rules.security_incident);
  assert.deepEqual(body.channels, [], 'no channel configured in tests');
  assert.match(body.note, /external probe/);

  const bad = await fetch(`${baseUrl}/admin/alerts/rules`, { method: 'PUT', headers: auth, body: JSON.stringify({ latency: { threshold: -5 } }) });
  assert.equal(bad.status, 400);

  const ok = await fetch(`${baseUrl}/admin/alerts/rules`, { method: 'PUT', headers: auth, body: JSON.stringify({ latency: { threshold: 9000 } }) });
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { rules: { latency: { threshold: number } } }).rules.latency.threshold, 9000);

  const ev = await fetch(`${baseUrl}/admin/alerts/evaluate`, { method: 'POST', headers: auth, body: '{}' });
  assert.equal(ev.status, 200);
  const evBody = (await ev.json()) as { summary: { evaluatedAt: string } };
  assert.ok(evBody.summary.evaluatedAt);

  // Restore the default threshold so later tests in this file are unaffected.
  await fetch(`${baseUrl}/admin/alerts/rules`, { method: 'PUT', headers: auth, body: JSON.stringify({ latency: { threshold: 15000 } }) });
  const audit = loadState().auditEvents.filter((a) => a.action === 'alert_rules_updated');
  assert.ok(audit.length >= 2, 'rule changes are audited');
});

test('failed admin sign-ins are recorded as signals and audited without the submitted password', async () => {
  resetSignals();
  const submitted = 'wrong-password-value-xyz';
  const resp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: submitted }),
  });
  assert.equal(resp.status, 401);
  assert.equal(countSignals('login_failed', 60_000), 1);
  const state = loadState();
  const entry = state.auditEvents.find((a) => a.action === 'admin_login_failed');
  assert.ok(entry, 'failed sign-in must be audited');
  assert.ok(!JSON.stringify(state.auditEvents).includes(submitted), 'password must never appear in audit history');
  resetSignals();
});

test('the alert endpoint never exposes webhook secrets', async () => {
  const get = await fetch(`${baseUrl}/admin/alerts`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const text = await get.text();
  assert.ok(!/hooks\.example|https:\/\//.test(text));
});

// Keep appendAudit referenced so the import is meaningful for future expansion.
void appendAudit;
void http;
