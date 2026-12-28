import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildSeedEcosystemResources } from '../src/server/ecosystemSeed.ts';
import {
  addSectorSlot,
  buildPublicBrandedSectors,
  recordSlotUsage,
  resetSectorLoopsForTests,
  runQuotaAccountantTick,
  scanRecentOpenSourceRepos,
  selectNextActiveSlot,
  setBrandShieldEnabled,
} from '../src/server/sectorLoops.ts';
import { app } from '../server.ts';

test('Ecosystem seed includes all submitted developer links and recent 90-day OSS additions with zero duplicates', () => {
  const resources = buildSeedEcosystemResources(new Date().toISOString());
  const urls = new Set(resources.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase()));
  assert.equal(urls.size, resources.length, 'Expected zero duplicate URLs');

  const expected = [
    'https://github.com/prince-mendiratta/botsapp',
    'https://github.com/orgs/openipc/repositories',
    'https://github.com/wb14123?tab=repositories',
    'https://github.com/lipis?tab=repositories',
    'https://github.com/orgs/minimax-ai/repositories',
    'https://github.com/anil-matcha?tab=repositories',
    'https://github.com/anil-matcha/open-agent-email',
    'https://github.com/erictechpro?tab=repositories',
    'https://github.com/elie222?tab=repositories',
    'https://github.com/agentgateway/agentgateway',
    'https://github.com/kalmantic/kalgateway',
    'https://github.com/lianluo-esign/ferrogate',
    'https://github.com/anomalyco/opencode',
    'https://github.com/launchcoreup/email-connector',
  ];
  for (const url of expected) {
    assert.ok(urls.has(url), `Missing expected ecosystem URL: ${url}`);
  }
});

test('Sector loop engine auto-fails over on exhaustion and auto-resets after weekly/monthly window', () => {
  resetSectorLoopsForTests();

  const s1 = addSectorSlot({
    sector: 'free_email',
    label: 'Primary Weekly Mail',
    cycle: 'weekly',
    unit: 'emails',
    allowanceLimit: 100,
    priority: 1,
    requiresKey: false,
  });
  const s2 = addSectorSlot({
    sector: 'free_email',
    label: 'Backup Monthly Mail',
    cycle: 'monthly',
    unit: 'emails',
    allowanceLimit: 500,
    priority: 2,
    requiresKey: false,
  });

  assert.equal(selectNextActiveSlot('free_email')?.id, s1.id);

  // Exhaust s1 -> automatically switches to s2
  const { failedOverTo } = recordSlotUsage(s1.id, 100);
  assert.equal(s1.status, 'EXHAUSTED');
  assert.equal(failedOverTo?.id, s2.id);
  assert.equal(selectNextActiveSlot('free_email')?.id, s2.id);

  // Public sector output must never leak internal labels
  const publicJson = JSON.stringify(buildPublicBrandedSectors());
  assert.ok(!publicJson.includes('Primary Weekly Mail'));
  assert.ok(!publicJson.includes('Backup Monthly Mail'));

  // Advance clock past 7 days -> weekly slot s1 auto-resets and becomes primary again!
  const tick = runQuotaAccountantTick(undefined, Date.now() + 8 * 86_400_000);
  assert.ok(tick.resetCount >= 1);
  assert.equal(s1.usedAmount, 0);
  assert.equal(s1.status, 'ACTIVE');
  assert.equal(selectNextActiveSlot('free_email')?.id, s1.id);
});

test('OSS Radar filters unsafe repos and classifies clean recent GitHub repos', async () => {
  resetSectorLoopsForTests();
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        items: [
          {
            full_name: 'example/super-agent-email',
            html_url: 'https://github.com/example/super-agent-email',
            description: 'Open-source transactional email MCP server',
            stargazers_count: 420,
            language: 'TypeScript',
            created_at: new Date().toISOString(),
          },
          {
            full_name: 'bad/adult-nsfw-scraper',
            html_url: 'https://github.com/bad/adult-nsfw-scraper',
            description: 'NSFW porn crawler',
            stargazers_count: 99,
            language: 'Python',
            created_at: new Date().toISOString(),
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const res = await scanRecentOpenSourceRepos({ days: 90, fetchImpl: mockFetch });
  assert.equal(res.error, undefined);
  assert.equal(res.found.length, 1);
  assert.equal(res.found[0].fullName, 'example/super-agent-email');
  assert.equal(res.found[0].suggestedSector, 'free_email');
});

test('Public /v1/models and /v1/sectors enforce single-brand masking and admin routes require auth', async () => {
  setBrandShieldEnabled(true);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    const modelsRes = await fetch(`http://127.0.0.1:${port}/v1/models`);
    assert.equal(modelsRes.status, 200);
    const modelsJson = (await modelsRes.json()) as {
      gateway: string;
      brand_shield: boolean;
      data: Array<{ owned_by: string; provider_model_id?: string }>;
      aliases: Array<{ targets: string[] }>;
    };
    assert.equal(modelsJson.gateway, 'https://api.alolabs.net/v1');
    assert.equal(modelsJson.brand_shield, true);
    for (const m of modelsJson.data) {
      assert.equal(m.owned_by, 'alolabs');
      assert.equal(m.provider_model_id, undefined);
    }
    for (const a of modelsJson.aliases) {
      assert.deepEqual(a.targets, ['alolabs-auto-loop']);
    }

    const sectorsRes = await fetch(`http://127.0.0.1:${port}/v1/sectors`);
    assert.equal(sectorsRes.status, 200);
    const rawSectors = await sectorsRes.text();
    assert.ok(rawSectors.includes('alo-free'));
    assert.ok(rawSectors.includes('alo-email'));
    assert.ok(rawSectors.includes('alo-sms'));
    assert.ok(!rawSectors.includes('Pollinations'));
    assert.ok(!rawSectors.includes('Groq'));

    for (const [method, path] of [
      ['GET', '/admin/virtual-office/status'],
      ['POST', '/admin/virtual-office/tick'],
      ['POST', '/admin/virtual-office/slots'],
      ['PATCH', '/admin/virtual-office/shield'],
      ['POST', '/admin/virtual-office/oss-radar/scan'],
    ] as const) {
      const resp = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'PATCH' ? JSON.stringify({ enabled: true }) : undefined,
      });
      assert.equal(resp.status, 401, `${method} ${path} must require admin auth`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
