import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PROVIDER_PRESETS, presetAccessClass } from '../src/server/providerPresets.ts';
import { validateProviderBaseUrl } from '../src/server/security.ts';
import {
  buildFreeApiAgentStatus,
  resetFreeApiAgentForTests,
  runFreeApiDiscoveryLoop,
  updateFreeApiAgentConfig,
} from '../src/server/freeApiAgent.ts';
import { loadState } from '../src/server/store.ts';
import { app } from '../server.ts';
import type { GatewayDatabaseState } from '../src/server/types.ts';

function cloneState(): GatewayDatabaseState {
  const fresh = structuredClone(loadState());
  fresh.providers = [];
  fresh.models = [];
  fresh.providerCredentials = [];
  fresh.credentialPool = [];
  fresh.circuitBreakers = [];
  fresh.auditEvents = [];
  fresh.routingPolicy.aliasBindings['alo-free'] = [];
  fresh.routingPolicy.aliasBindings['alo-free-coding'] = [];
  return fresh;
}

test('PROVIDER_PRESETS are deduplicated and pass SSRF base URL validation', () => {
  const seen = new Set<string>();
  for (const preset of PROVIDER_PRESETS) {
    assert.ok(!seen.has(preset.presetId), `Duplicate presetId: ${preset.presetId}`);
    seen.add(preset.presetId);

    const check = validateProviderBaseUrl(preset.baseUrl, preset.adapterType, {
      isLocal: preset.isLocal,
      allowCustomHost: preset.presetId === 'custom_openai',
    });
    assert.ok(
      check.valid,
      `Preset ${preset.presetId} failed validateProviderBaseUrl(${preset.baseUrl}): ${check.reason}`
    );
  }
  assert.ok(PROVIDER_PRESETS.length >= 55, `Expected expanded preset catalog (>=55), got ${PROVIDER_PRESETS.length}`);

  const noAuthIds = PROVIDER_PRESETS.filter((p) => presetAccessClass(p) === 'FREE_NO_AUTH').map((p) => p.presetId);
  assert.ok(noAuthIds.includes('pollinations'));
  assert.ok(noAuthIds.includes('llm7'));
  assert.ok(noAuthIds.includes('ai_horde'));

  for (const id of ['electronhub', 'inferbase', 'jamai_base', 'aclide', 'waterfall', 'tokenreply', 'moondream', 'typhoon']) {
    const found = PROVIDER_PRESETS.find((p) => p.presetId === id);
    assert.ok(found, `Missing expected preset ${id}`);
    assert.equal(presetAccessClass(found), 'FREE_API_KEY');
    assert.equal(found.requiresApiKey, true);
  }
});

test('SSRF protection continues blocking private and metadata URLs for remote OpenAI providers', () => {
  assert.equal(
    validateProviderBaseUrl('http://169.254.169.254/latest/meta-data', 'openai', { isLocal: false }).valid,
    false
  );
  assert.equal(
    validateProviderBaseUrl('https://127.0.0.1:8080/v1', 'openai', { isLocal: false }).valid,
    false
  );
  assert.equal(
    validateProviderBaseUrl('https://10.0.0.5/v1', 'openai', { isLocal: false }).valid,
    false
  );
  assert.equal(
    validateProviderBaseUrl('http://api.electronhub.ai/v1', 'openai', { isLocal: false }).valid,
    false
  );
});

test('runFreeApiDiscoveryLoop seeds presets, syncs OpenRouter $0 only, skips unconfigured keys honestly, and manages alo-free loop', async () => {
  resetFreeApiAgentForTests();
  const state = cloneState();

  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          {
            id: 'qwen/qwen3.8-max:free',
            name: 'Qwen 3.8 Max (Free)',
            context_length: 262144,
            pricing: { prompt: '0', completion: '0' },
            supported_parameters: ['tools', 'reasoning'],
          },
          {
            id: 'openai/gpt-5-paid',
            name: 'Paid Model',
            context_length: 128000,
            pricing: { prompt: '0.00001', completion: '0.00003' },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  let pollinationsOnline = true;

  const healthChecker = async (_s: GatewayDatabaseState, p: { baseUrl: string; name: string; requiresApiKey: boolean }) => {
    if (p.baseUrl.includes('pollinations')) {
      return pollinationsOnline
        ? { status: 'healthy' as const, message: 'OK', latencyMs: 42, httpStatus: 200 }
        : { status: 'offline' as const, message: 'Upstream 503 with key sk-1234567890abcdefghijklmnop', latencyMs: 120, httpStatus: 503 };
    }
    return { status: 'offline' as const, message: 'Unreachable in test', latencyMs: 5, httpStatus: 503 };
  };

  const modelDiscoverer = async (_s: GatewayDatabaseState, p: { id: string; baseUrl: string }) => {
    if (p.baseUrl.includes('pollinations')) {
      return {
        discovered: [
          {
            id: `${p.id}:free-chat`,
            providerId: p.id,
            providerModelId: 'free-chat',
            displayName: 'Pollinations Free Chat',
            classification: 'free_hosted' as const,
            validationStatus: 'pending' as const,
            enabled: false,
            contextWindow: 128000,
            inputModalities: ['text'],
            outputModalities: ['text'],
            capabilities: {
              toolCalling: true,
              vision: false,
              streaming: true,
              reasoning: false,
              structuredOutput: true,
            },
            pricing: { inputPerMillionUsd: 0, outputPerMillionUsd: 0, note: 'Free', source: 'policy_note' as const },
            rateLimitNote: 'Public tier',
            availability: 'unverified' as const,
            priority: 10,
            lastHealthCheckAt: new Date().toISOString(),
            lastSuccessfulInferenceAt: null,
            aliases: [],
            notes: 'Mocked no-auth free model',
          },
          {
            id: `${p.id}:should-not-auto-enable-paid`,
            providerId: p.id,
            providerModelId: 'paid-chat',
            displayName: 'Paid Chat',
            classification: 'paid_hosted' as const,
            validationStatus: 'pending' as const,
            enabled: false,
            contextWindow: 128000,
            inputModalities: ['text'],
            outputModalities: ['text'],
            capabilities: { toolCalling: true, vision: false, streaming: true, reasoning: false, structuredOutput: true },
            pricing: { inputPerMillionUsd: 5, outputPerMillionUsd: 15, note: 'Paid', source: 'policy_note' as const },
            rateLimitNote: 'Paid',
            availability: 'unverified' as const,
            priority: 90,
            lastHealthCheckAt: new Date().toISOString(),
            lastSuccessfulInferenceAt: null,
            aliases: [],
            notes: 'Must be excluded',
          },
        ],
        message: 'ok',
      };
    }
    return { discovered: [], message: 'none' };
  };

  // Run 1: Pollinations healthy -> auto-added & promoted into alo-free & alo-free-coding
  const run1 = await runFreeApiDiscoveryLoop(state, {
    trigger: 'manual',
    fetchImpl: mockFetch,
    healthChecker,
    modelDiscoverer,
    skipPersist: true,
  });

  assert.ok(run1.metrics.presetsSeeded > 30);
  assert.equal(run1.metrics.openRouterZeroModels, 1);
  assert.ok(run1.metrics.providersNeedsKey > 20);
  assert.equal(state.models.some((m) => m.providerModelId === 'openai/gpt-5-paid'), false);
  assert.equal(state.models.some((m) => m.providerModelId === 'paid-chat'), false);

  const orModel = state.models.find((m) => m.providerModelId === 'qwen/qwen3.8-max:free');
  assert.ok(orModel);
  assert.equal(orModel.enabled, false, 'OpenRouter model stays disabled until key is configured');

  const electron = state.providers.find((p) => p.baseUrl.includes('electronhub'));
  assert.ok(electron);
  assert.equal(electron.healthStatus, 'unconfigured');

  const freeModel = state.models.find((m) => m.providerModelId === 'free-chat');
  assert.ok(freeModel);
  assert.equal(freeModel.enabled, true);
  assert.ok(state.routingPolicy.aliasBindings['alo-free'].includes(freeModel.id));
  assert.ok(state.routingPolicy.aliasBindings['alo-free-coding'].includes(freeModel.id));

  // Run 2: Pollinations goes offline -> auto-paused & secret redacted in healthMessage
  pollinationsOnline = false;
  const run2 = await runFreeApiDiscoveryLoop(state, {
    trigger: 'scheduled',
    fetchImpl: mockFetch,
    healthChecker,
    modelDiscoverer,
    skipPersist: true,
  });

  assert.equal(run2.metrics.modelsDisabled, 1);
  assert.equal(freeModel.enabled, false);
  assert.equal(freeModel.availability, 'offline');
  const polProvider = state.providers.find((p) => p.baseUrl.includes('pollinations'));
  assert.ok(polProvider);
  assert.ok(!polProvider.healthMessage.includes('sk-1234567890abcdefghijklmnop'));
  assert.ok(polProvider.healthMessage.includes('[REDACTED]'));

  // Run 3: Pollinations recovers -> auto-re-enabled!
  pollinationsOnline = true;
  await runFreeApiDiscoveryLoop(state, {
    trigger: 'scheduled',
    fetchImpl: mockFetch,
    healthChecker,
    modelDiscoverer,
    skipPersist: true,
  });
  assert.equal(freeModel.enabled, true);
  assert.equal(freeModel.availability, 'available');

  updateFreeApiAgentConfig({ intervalMinutes: 2 }); // clamped to min 5
  const status = buildFreeApiAgentStatus(state);
  assert.equal(status.config.intervalMinutes, 5);
  assert.equal(status.history.length, 3);
  assert.ok(status.referenceFamilies.length >= 6);
});

test('Admin endpoints for jobs and free-api loop agent require authentication', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    for (const [method, path] of [
      ['GET', '/admin/jobs'],
      ['GET', '/admin/free-agent/status'],
      ['POST', '/admin/free-agent/run'],
      ['PATCH', '/admin/free-agent/config'],
    ] as const) {
      const resp = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'PATCH' ? JSON.stringify({ enabled: false }) : undefined,
      });
      assert.equal(resp.status, 401, `${method} ${path} should return 401 unauthenticated`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
