import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildSeedEcosystemResources } from '../src/server/ecosystemSeed.ts';
import {
  commitQuotaReservation,
  getQuotaLedgerSnapshot,
  loadQuotaLedger,
  recordAccountOutcome,
  registerProviderAccount,
  registerQuotaBucket,
  reserveQuota,
  resetExpiredLedgerBuckets,
  resetQuotaLedgerForTests,
  selectBestAccountForTask,
} from '../src/server/quotaLedger.ts';
import {
  buildDepartmentsSummary,
  buildEcosystemOsStatus,
  enqueueDepartmentTask,
  resetResourceEcosystemForTests,
  runAutomatedHarvestAndHealthLoop,
  TOTAL_AI_EMPLOYEES,
} from '../src/server/resourceEcosystem.ts';
import type { GatewayDatabaseState, ProviderRecord } from '../src/server/types.ts';
import { app } from '../server.ts';

function makeMinimalState(providers: ProviderRecord[] = []): GatewayDatabaseState {
  return {
    providers,
    models: [],
    routingPolicy: {
      defaultAlias: 'alo-auto',
      aliasBindings: {},
      fallbackChain: [],
      rotationStrategy: 'priority',
      cooldownSeconds: 60,
      maxRetries: 2,
      enableStreaming: true,
    },
    apiKeys: [],
    requestLogs: [],
    auditEvents: [],
    providerCredentials: [],
    credentialPool: [],
    ecosystemResources: buildSeedEcosystemResources(new Date().toISOString()),
    ecosystemSubmissions: [],
    circuitBreakers: {},
    alertRules: [],
    alertEvents: [],
  } as unknown as GatewayDatabaseState;
}

function makeProvider(overrides: Partial<ProviderRecord>): ProviderRecord {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'prov_test',
    name: overrides.name || 'Test Provider',
    baseUrl: overrides.baseUrl || 'https://example.com/v1',
    type: overrides.type || 'openai',
    enabled: overrides.enabled ?? true,
    isLocal: overrides.isLocal ?? false,
    requiresApiKey: overrides.requiresApiKey ?? false,
    accessClass: overrides.accessClass || 'FREE_NO_AUTH',
    healthStatus: 'unknown',
    healthMessage: '',
    lastHealthCheckAt: null,
    createdAt: now,
    updatedAt: now,
    priority: 1,
    weight: 1,
    tags: [],
    ...overrides,
  } as ProviderRecord;
}

test('Ecosystem seed includes all 17 Upwind and discovery candidate URLs with 327 unique entries', () => {
  const resources = buildSeedEcosystemResources(new Date().toISOString());
  assert.equal(resources.length, 327, 'Expected exactly 327 ecosystem resources');
  const urls = new Set(resources.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase()));
  assert.equal(urls.size, 327, 'Expected zero duplicate URLs');

  const expected = [
    'https://www.upwind.io',
    'https://docs.upwind.io/public/introduction/upwind-cloud-security-platform',
    'https://github.com/pingdotgg/t3code',
    'https://github.com/ccch1mneyyy/dsh-go',
    'https://github.com/googlechrome/modern-web-guidance',
    'https://github.com/cloudflare/security-audit-skill',
    'https://github.com/alibaba/open-code-review',
    'https://github.com/future-agi/future-agi',
    'https://github.com/thesysdev/openui',
    'https://github.com/thysrael/horizon',
    'https://github.com/0x0funky/agent-sprite-forge',
    'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill',
    'https://github.com/kalil0321/reverse-api-engineer',
    'https://github.com/google-gemini/demolab',
    'https://github.com/opendatalab/mineru',
    'https://github.com/mlflow/mlflow',
    'https://github.com/prefecthq/fastmcp',
  ];
  for (const url of expected) {
    assert.ok(urls.has(url), `Missing expected URL: ${url}`);
  }
});

test('Quota ledger prevents concurrent overspend via atomic reservation and keeps UNKNOWN limits null', async () => {
  resetQuotaLedgerForTests();

  const initial = getQuotaLedgerSnapshot();
  assert.ok(initial.summary.unknownLimitBuckets >= 5, 'Expected unknown upstream buckets to stay UNKNOWN');
  const unknownBucket = initial.buckets.find((b) => b.id === 'bkt_pollinations_req');
  assert.equal(unknownBucket?.limit, null);
  assert.equal(unknownBucket?.remaining, null);
  assert.equal(unknownBucket?.confidence, 'UNKNOWN');

  const acct = registerProviderAccount({
    id: 'acct_race_test',
    providerId: 'race_prov',
    accountLabel: 'Race Test Account',
    credentialReference: 'vault:test',
    accountType: 'free_key',
    status: 'ACTIVE',
  });
  registerQuotaBucket({
    id: 'bkt_race_test',
    providerAccountId: acct.id,
    resourceType: 'tokens',
    limit: 100,
    windowType: 'daily',
    confidence: 'authoritative',
  });

  const attempts = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      Promise.resolve().then(() => reserveQuota(acct.id, 'tokens', 10, `race_${i}`))
    )
  );
  const succeeded = attempts.filter((a) => a.ok);
  const failed = attempts.filter((a) => !a.ok);
  assert.equal(succeeded.length, 10, 'Exactly 10 reservations of 10 units must succeed against a 100-unit bucket');
  assert.equal(failed.length, 10, 'Remaining 10 concurrent reservations must be rejected');

  for (const s of succeeded) {
    if (s.ok) commitQuotaReservation(s.reservationId, 10);
  }
  const snap = getQuotaLedgerSnapshot();
  const updated = snap.buckets.find((b) => b.id === 'bkt_race_test');
  assert.equal(updated?.used, 100);
  assert.equal(updated?.reserved, 0);
  assert.equal(updated?.remaining, 0);
});

test('Quota ledger distinguishes 401 AUTH_ERROR from 429 RATE_LIMITED and resets expired windows', () => {
  resetQuotaLedgerForTests();
  const pastIso = new Date(Date.now() - 60_000).toISOString();

  const a1 = registerProviderAccount({
    id: 'acct_auth_test',
    providerId: 'p_auth',
    accountLabel: 'Auth Test',
    credentialReference: 'vault:auth',
    accountType: 'free_key',
    status: 'ACTIVE',
    priority: 1,
  });
  registerQuotaBucket({
    id: 'bkt_auth_test',
    providerAccountId: a1.id,
    resourceType: 'requests',
    limit: 100,
    windowType: 'weekly',
    resetAt: pastIso,
    confidence: 'authoritative',
  });

  const status401 = recordAccountOutcome(a1.id, 401);
  assert.equal(status401, 'AUTH_ERROR');
  const blocked = selectBestAccountForTask({ resourceType: 'requests', mode: 'priority' });
  assert.notEqual(blocked.account?.id, a1.id, 'AUTH_ERROR account must be excluded from rotation');

  const a2 = registerProviderAccount({
    id: 'acct_rl_test',
    providerId: 'p_rl',
    accountLabel: 'Rate Limit Test',
    credentialReference: 'vault:rl',
    accountType: 'free_key',
    status: 'ACTIVE',
    priority: 1,
  });
  const b2 = registerQuotaBucket({
    id: 'bkt_rl_test',
    providerAccountId: a2.id,
    resourceType: 'requests',
    limit: 50,
    windowType: 'monthly',
    resetAt: pastIso,
    confidence: 'authoritative',
  });
  b2.used = 50;
  b2.remaining = 0;

  const status429 = recordAccountOutcome(a2.id, 429, { retryAfterSeconds: 30 });
  assert.equal(status429, 'RATE_LIMITED');
  const rlAcct = getQuotaLedgerSnapshot().accounts.find((a) => a.id === a2.id);
  assert.ok(rlAcct?.cooldownUntil && Date.parse(rlAcct.cooldownUntil) > Date.now());

  const resetRes = resetExpiredLedgerBuckets(Date.now() + 60_000);
  assert.ok(resetRes.resetCount >= 2);
  assert.ok(resetRes.clearedCooldowns >= 1);
  const b2After = getQuotaLedgerSnapshot().buckets.find((b) => b.id === 'bkt_rl_test');
  assert.equal(b2After?.used, 0);
  assert.equal(b2After?.remaining, 50);
});

test('selectBestAccountForTask respects priority, least_used, free_first, local_first, and round_robin', () => {
  resetQuotaLedgerForTests();

  const localAcct = registerProviderAccount({
    id: 'acct_local_sel',
    providerId: 'loc',
    accountLabel: 'Local Sel',
    credentialReference: 'local:test',
    accountType: 'local',
    status: 'ACTIVE',
    priority: 5,
  });
  registerQuotaBucket({
    providerAccountId: localAcct.id,
    resourceType: 'tokens',
    limit: null,
    windowType: 'unlimited_local',
  });

  const paidAcct = registerProviderAccount({
    id: 'acct_paid_sel',
    providerId: 'paid',
    accountLabel: 'Paid Sel',
    credentialReference: 'vault:paid',
    accountType: 'paid',
    status: 'ACTIVE',
    priority: 1,
    costPerUnitUsd: 0.01,
  });
  const paidBkt = registerQuotaBucket({
    providerAccountId: paidAcct.id,
    resourceType: 'tokens',
    limit: 1000,
    windowType: 'monthly',
    confidence: 'authoritative',
  });
  paidBkt.used = 250;

  const freeAcct = registerProviderAccount({
    id: 'acct_free_sel',
    providerId: 'free',
    accountLabel: 'Free Sel',
    credentialReference: 'vault:free',
    accountType: 'free_key',
    status: 'ACTIVE',
    priority: 2,
    costPerUnitUsd: 0,
  });
  registerQuotaBucket({
    providerAccountId: freeAcct.id,
    resourceType: 'tokens',
    limit: 1000,
    windowType: 'daily',
    confidence: 'authoritative',
  });

  assert.equal(selectBestAccountForTask({ resourceType: 'tokens', mode: 'priority' }).account?.id, paidAcct.id);
  assert.equal(selectBestAccountForTask({ resourceType: 'tokens', mode: 'local_first' }).account?.id, localAcct.id);
  assert.equal(selectBestAccountForTask({ resourceType: 'tokens', mode: 'free_first' }).account?.id, freeAcct.id);
  assert.equal(selectBestAccountForTask({ resourceType: 'tokens', mode: 'least_used' }).account?.id, localAcct.id);

  const rr1 = selectBestAccountForTask({ resourceType: 'tokens', mode: 'round_robin' }).account?.id;
  const rr2 = selectBestAccountForTask({ resourceType: 'tokens', mode: 'round_robin' }).account?.id;
  assert.notEqual(rr1, rr2, 'round_robin should rotate across eligible accounts');
});

test('Workforce sums to exactly 2,000 employees across 16 departments with bounded concurrency and approval gate', () => {
  resetResourceEcosystemForTests();
  const depts = buildDepartmentsSummary();
  assert.equal(depts.length, 16);
  const totalHeadcount = depts.reduce((sum, d) => sum + d.headcount, 0);
  assert.equal(totalHeadcount, TOTAL_AI_EMPLOYEES);
  assert.equal(totalHeadcount, 2000);

  const approvalTask = enqueueDepartmentTask({
    departmentId: 'dept_soc',
    title: 'Approve security policy change',
    priority: 'high',
    requiresApproval: true,
  });
  assert.equal(approvalTask.status, 'awaiting_approval');

  const statuses: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const t = enqueueDepartmentTask({
      departmentId: 'dept_discovery',
      title: `Scan batch #${i + 1}`,
      priority: 'normal',
      requiresApproval: false,
    });
    statuses.push(t.status);
  }
  assert.equal(statuses.filter((s) => s === 'running').length, 8, 'Max concurrent running tasks must be capped at 8');
  assert.equal(statuses.filter((s) => s === 'queued').length, 4, 'Overflow tasks must wait in queued status');
});

test('Automated harvest and health-check loop classifies 401, 429, 200, 503 and skips unconfigured key providers', async () => {
  const ledgerPath = path.resolve(process.cwd(), 'data', 'quota-ledger.json');
  const hadFile = fs.existsSync(ledgerPath);
  const prevBytes = hadFile ? fs.readFileSync(ledgerPath) : null;

  try {
    resetQuotaLedgerForTests();
    resetResourceEcosystemForTests();

    const state = makeMinimalState([
      makeProvider({ id: 'pollinations', name: 'Pollinations', requiresApiKey: false, accessClass: 'FREE_NO_AUTH' }),
      makeProvider({ id: 'llm7', name: 'LLM7', requiresApiKey: false, accessClass: 'FREE_NO_AUTH' }),
      makeProvider({ id: 'ai_horde', name: 'AI Horde', requiresApiKey: false, accessClass: 'FREE_NO_AUTH' }),
      makeProvider({ id: 'openrouter', name: 'OpenRouter', requiresApiKey: true, accessClass: 'FREE_API_KEY' }),
      makeProvider({ id: 'groq', name: 'Groq', requiresApiKey: true, accessClass: 'FREE_API_KEY' }),
      makeProvider({ id: 'p_offline', name: 'Offline Node', requiresApiKey: false, accessClass: 'FREE_NO_AUTH' }),
    ]);

    const result = await runAutomatedHarvestAndHealthLoop(state, {
      healthChecker: async (_s, p) => {
        if (p.id === 'pollinations') return { status: 'healthy', httpStatus: 200, latencyMs: 120, message: 'OK' };
        if (p.id === 'llm7') return { status: 'degraded', httpStatus: 429, latencyMs: 200, message: 'Rate limited' };
        if (p.id === 'ai_horde') return { status: 'offline', httpStatus: 401, latencyMs: 90, message: 'Invalid key' };
        return { status: 'offline', httpStatus: 503, latencyMs: 300, message: 'Unavailable' };
      },
    });

    assert.equal(result.probed, 4);
    assert.equal(result.healthy, 1);
    assert.equal(result.rateLimited, 1);
    assert.equal(result.authErrors, 1);
    assert.equal(result.offline, 1);
    assert.equal(result.needsKey, 2);

    const status = buildEcosystemOsStatus(state);
    assert.equal(status.sectorsAZ.length, 26);
    assert.ok(status.harvestLoop.activityFeed.length >= 3);
    assert.equal(status.quotaLedger.accounts.find((a) => a.providerId === 'ai_horde')?.status, 'AUTH_ERROR');
    assert.equal(status.quotaLedger.accounts.find((a) => a.providerId === 'llm7')?.status, 'RATE_LIMITED');
    assert.equal(status.quotaLedger.accounts.find((a) => a.providerId === 'pollinations')?.status, 'ACTIVE');
  } finally {
    if (hadFile && prevBytes) {
      fs.writeFileSync(ledgerPath, prevBytes);
    } else if (fs.existsSync(ledgerPath)) {
      fs.unlinkSync(ledgerPath);
    }
    loadQuotaLedger();
  }
});

test('Ecosystem HTTP endpoints enforce single-brand output, auth guards, and zero credential exposure', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const resResources = await fetch(`http://127.0.0.1:${port}/v1/resources`);
    assert.equal(resResources.status, 200);
    const resourcesText = await resResources.text();
    const resourcesJson = JSON.parse(resourcesText) as { gateway: string; brand: string; sectorCount: number; sectors: unknown[] };
    assert.equal(resourcesJson.gateway, 'https://api.alolabs.net/v1');
    assert.equal(resourcesJson.brand, 'alolabs');
    assert.equal(resourcesJson.sectorCount, 26);
    assert.ok(!resourcesText.includes('ciphertext'));
    assert.ok(!resourcesText.includes('OPENROUTER_API_KEY'));

    const resAgents = await fetch(`http://127.0.0.1:${port}/v1/agents`);
    assert.equal(resAgents.status, 200);
    const agentsText = await resAgents.text();
    const agentsJson = JSON.parse(agentsText) as { gateway: string; totalEmployees: number; departmentCount: number };
    assert.equal(agentsJson.gateway, 'https://api.alolabs.net/v1');
    assert.equal(agentsJson.totalEmployees, 2000);
    assert.equal(agentsJson.departmentCount, 16);
    assert.ok(!agentsText.includes('OPENROUTER_API_KEY'));
    assert.ok(!agentsText.includes('ciphertext'));

    // Public /api/credentials must not exist
    const resPubCreds = await fetch(`http://127.0.0.1:${port}/api/credentials`);
    assert.equal(resPubCreds.status, 404);

    // Keyed and admin routes must reject unauthenticated callers with 401
    for (const [method, endpoint] of [
      ['POST', '/v1/sms'],
      ['POST', '/v1/email'],
      ['GET', '/admin/ecosystem-os/status'],
      ['POST', '/admin/ecosystem-os/harvest-tick'],
      ['POST', '/admin/ecosystem-os/tasks'],
      ['GET', '/admin/quota-ledger'],
      ['POST', '/admin/quota-ledger/reserve-test'],
    ] as const) {
      const resp = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      assert.equal(resp.status, 401, `${method} ${endpoint} must return 401 unauthenticated`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
