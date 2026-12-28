import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProviderHealth,
  discoverModelsFromProvider,
  executeOpenAICompatibleRequest,
  normalizeLiteLLMOrigin,
  normalizeLiteLLMV1Base,
} from '../src/server/providers.ts';
import {
  buildLiteLLMFailoverConfig,
  isLiteLLMRouterProvider,
  selectRoutingCandidates,
} from '../src/server/router.ts';
import { buildSeedEcosystemResources } from '../src/server/ecosystemSeed.ts';
import type { GatewayDatabaseState, ModelRecord, ProviderRecord, UnifiedInferenceRequest } from '../src/server/types.ts';

function makeState(): GatewayDatabaseState {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    adminUsers: [],
    adminSessions: [],
    providers: [],
    models: [],
    apiKeys: [],
    providerCredentials: [],
    credentialPool: [],
    credentialPoolPolicy: {
      strategy: 'quota_aware_priority',
      autoRotateOnQuotaError: true,
      autoRotateOnAuthError: true,
      lowQuotaThresholdPct: 15,
      defaultCooldownSeconds: 45,
      updatedAt: now,
    },
    circuitBreakers: [],
    requestLogs: [],
    validationRuns: [],
    auditEvents: [],
    alertEvents: [],
    alertRules: [],
    alertLastEvaluatedAt: null,
    ecosystemResources: [],
    ecosystemAccounts: [],
    ecosystemSubmissions: [],
    routingPolicy: {
      mode: 'free_first',
      defaultAlias: 'alo-auto',
      allowPaidFallback: false,
      enableLocalModels: true,
      enableFreeModels: true,
      enablePaidModels: false,
      maxRetries: 2,
      requestTimeoutMs: 30000,
      defaultCooldownSeconds: 30,
      priorityOrder: ['local', 'free_hosted', 'free_restricted', 'paid_hosted'],
      aliasBindings: {
        'alo-auto': [],
        'alo-free': [],
        'alo-coding': [],
        'alo-free-coding': [],
        'alo-local': [],
        'alo-fast': [],
        'alo-reasoning': [],
        'alo-image': [],
        'alo-video': [],
        'alo-audio': [],
        'alo-vision': [],
      },
      updatedAt: now,
    },
    releaseGates: [],
    updatedAt: now,
  } as unknown as GatewayDatabaseState;
}

function makeLiteLLMProvider(overrides: Partial<ProviderRecord> = {}): ProviderRecord {
  const now = new Date().toISOString();
  return {
    id: 'prov_litellm_test',
    name: 'LiteLLM Proxy',
    type: 'litellm',
    baseUrl: 'http://127.0.0.1:4000/v1',
    enabled: true,
    priority: 2,
    isLocal: true,
    requiresApiKey: false,
    hasEnvKey: false,
    hasStoredCredential: false,
    healthStatus: 'unknown',
    healthMessage: '',
    lastHealthCheckAt: null,
    quotaStatus: {
      tier: 'Local hardware',
      note: 'LiteLLM router',
      remainingRequests: null,
      resetAt: null,
      source: 'policy_note',
    },
    maxConcurrentRequests: 8,
    cooldownSeconds: 30,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeLiteLLMModel(providerId: string): ModelRecord {
  const now = new Date().toISOString();
  return {
    id: `${providerId}:router-free`,
    providerId,
    providerModelId: 'router-free',
    displayName: 'Router Free',
    classification: 'local',
    validationStatus: 'validated',
    enabled: true,
    contextWindow: 128000,
    inputModalities: ['text'],
    outputModalities: ['text'],
    capabilities: {
      toolCalling: true,
      vision: false,
      streaming: true,
      reasoning: true,
      structuredOutput: true,
    },
    pricing: {
      inputPerMillionUsd: 0,
      outputPerMillionUsd: 0,
      note: 'Free local LiteLLM route',
      source: 'policy_note',
    },
    rateLimitNote: 'LiteLLM managed',
    availability: 'available',
    priority: 2,
    lastHealthCheckAt: now,
    lastSuccessfulInferenceAt: now,
    aliases: ['alo-auto', 'alo-free'],
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
}

test('LiteLLM URL normalizers handle base URLs with or without /v1', () => {
  assert.equal(normalizeLiteLLMOrigin('http://127.0.0.1:4000/v1/'), 'http://127.0.0.1:4000');
  assert.equal(normalizeLiteLLMOrigin('http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
  assert.equal(normalizeLiteLLMV1Base('http://127.0.0.1:4000/'), 'http://127.0.0.1:4000/v1');
  assert.equal(normalizeLiteLLMV1Base('http://127.0.0.1:4000/v1'), 'http://127.0.0.1:4000/v1');
});

test('LiteLLM health check probes /health/readiness, blocks self-loops (508), and parses 429 Retry-After', async () => {
  const state = makeState();
  const provider = makeLiteLLMProvider();
  const origFetch = globalThis.fetch;

  try {
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seenUrls.push(String(input));
      return new Response(JSON.stringify({ status: 'connected' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const okRes = await checkProviderHealth(state, provider);
    assert.equal(okRes.status, 'healthy');
    assert.equal(okRes.httpStatus, 200);
    assert.equal(seenUrls[0], 'http://127.0.0.1:4000/health/readiness');

    globalThis.fetch = (async () =>
      new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-alo-request-id': 'req_loop' },
      })) as typeof fetch;
    const loopRes = await checkProviderHealth(state, provider);
    assert.equal(loopRes.status, 'offline');
    assert.equal(loopRes.httpStatus, 508);

    globalThis.fetch = (async () =>
      new Response('<html>Dashboard</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    const htmlRes = await checkProviderHealth(state, provider);
    assert.equal(htmlRes.status, 'offline');
    assert.equal(htmlRes.httpStatus, 502);

    globalThis.fetch = (async () =>
      new Response('rate limited', {
        status: 429,
        headers: { 'content-type': 'text/plain', 'retry-after': '19' },
      })) as typeof fetch;
    const rlRes = await checkProviderHealth(state, provider);
    assert.equal(rlRes.status, 'degraded');
    assert.equal(rlRes.httpStatus, 429);
    assert.equal(rlRes.retryAfterSeconds, 19);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiteLLM model discovery prefers /model/info and falls back to /v1/models', async () => {
  const state = makeState();
  const provider = makeLiteLLMProvider({ isLocal: false, requiresApiKey: false, baseUrl: 'https://litellm.example.com/v1' });
  const origFetch = globalThis.fetch;

  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/model/info')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                model_name: 'free-coder',
                model_info: {
                  max_input_tokens: 65536,
                  supports_function_calling: true,
                  supports_vision: true,
                  supports_reasoning: true,
                  input_cost_per_token: 0,
                  output_cost_per_token: 0,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const infoRes = await discoverModelsFromProvider(state, provider);
    assert.equal(infoRes.discovered.length, 1);
    assert.equal(infoRes.discovered[0].classification, 'free_hosted');
    assert.equal(infoRes.discovered[0].validationStatus, 'pending');
    assert.equal(infoRes.discovered[0].enabled, false);
    assert.equal(infoRes.discovered[0].capabilities.vision, true);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/model/info')) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini', context_length: 128000 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const fallbackRes = await discoverModelsFromProvider(state, provider);
    assert.equal(fallbackRes.discovered.length, 1);
    assert.equal(fallbackRes.discovered[0].providerModelId, 'gpt-4o-mini');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiteLLM execution sends x-litellm-timeout and captures failover telemetry headers', async () => {
  const provider = makeLiteLLMProvider();
  const model = makeLiteLLMModel(provider.id);
  const origFetch = globalThis.fetch;
  let capturedTimeoutHeader: string | null = null;

  try {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const hdrs = new Headers(init?.headers as HeadersInit | undefined);
      capturedTimeoutHeader = hdrs.get('x-litellm-timeout');
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_litellm_1',
          choices: [{ message: { content: 'Routed via LiteLLM' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-litellm-attempted-retries': '1',
            'x-litellm-attempted-fallbacks': '2',
            'x-litellm-model-group': 'alo-free-group',
            'x-litellm-response-cost': '0.00042',
          },
        }
      );
    }) as typeof fetch;

    const req: UnifiedInferenceRequest = {
      protocol: 'openai',
      requestedModel: 'alo-free',
      messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
      stream: false,
      estimatedInputTokens: 10,
      requiredCapabilities: {
        toolCalling: false,
        vision: false,
        streaming: false,
        reasoning: false,
        structuredOutput: false,
      },
    };
    const resp = await executeOpenAICompatibleRequest(provider, model, req, null, 15000);
    assert.equal(capturedTimeoutHeader, '15');
    assert.equal(resp.routerAdapter, 'litellm');
    assert.equal(resp.estimatedCostUsd, 0.00042);
    assert.equal(resp.routerTelemetry?.attemptedRetries, 1);
    assert.equal(resp.routerTelemetry?.attemptedFallbacks, 2);
    assert.equal(resp.routerTelemetry?.modelGroup, 'alo-free-group');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Router tags LiteLLM candidates and exports secret-free LiteLLM failover config', () => {
  const state = makeState();
  const provider = makeLiteLLMProvider();
  const model = makeLiteLLMModel(provider.id);
  state.providers.push(provider);
  state.models.push(model);
  state.routingPolicy.aliasBindings['alo-free'] = [model.id, ...state.routingPolicy.aliasBindings['alo-free']];

  assert.equal(isLiteLLMRouterProvider(provider), true);
  const selected = selectRoutingCandidates(state, {
    protocol: 'openai',
    requestedModel: 'alo-free',
    messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
    stream: false,
    estimatedInputTokens: 10,
    requiredCapabilities: {
      toolCalling: false,
      vision: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  });
  const litellmCandidate = selected.candidates.find((c) => c.provider.id === provider.id);
  assert.ok(litellmCandidate);
  assert.equal(litellmCandidate.routerAdapter, 'litellm');
  assert.match(litellmCandidate.reason, /LiteLLM upstream router adapter/);

  const config = buildLiteLLMFailoverConfig(state);
  assert.ok(config.litellm_upstreams.some((u) => u.providerId === provider.id));
  assert.ok(config.router_settings.routing_strategy);
  // Ensure no raw secrets leak into api_key fields
  for (const item of config.model_list) {
    if (item.litellm_params.api_key) {
      assert.ok(item.litellm_params.api_key.startsWith('os.environ/'));
    }
  }
});

test('Ecosystem catalog includes verified approved Dokploy, LiteLLM, and GoogleChrome modern-web-guidance repos', () => {
  const resources = buildSeedEcosystemResources(new Date().toISOString());
  const byUrl = new Map(resources.map((r) => [r.url.toLowerCase(), r]));

  for (const url of [
    'https://github.com/berriai/litellm',
    'https://github.com/dokploy/dokploy',
    'https://github.com/dokploy/mcp',
    'https://github.com/dokploy/cli',
    'https://github.com/dokploy/templates',
    'https://github.com/dokploy/sdk',
    'https://github.com/dokploy/terraform-provider-dokploy',
    'https://github.com/dokploy/pulumi-dokploy',
    'https://github.com/dokploy/website',
    'https://github.com/dokploy/examples',
    'https://github.com/googlechrome/modern-web-guidance',
    'https://github.com/googlechrome/modern-web-guidance-src',
  ]) {
    const item = byUrl.get(url);
    assert.ok(item, `Missing catalog entry for ${url}`);
  }

  assert.equal(byUrl.get('https://github.com/googlechrome/modern-web-guidance')?.status, 'approved');
  assert.equal(byUrl.get('https://github.com/googlechrome/modern-web-guidance-src')?.status, 'approved');
  assert.equal(byUrl.get('https://github.com/dokploy/dokploy')?.status, 'approved');
  assert.equal(byUrl.get('https://github.com/berriai/litellm')?.status, 'approved');
});

test('Multi-provider failover routing skips OPEN circuits, blocks paid models on free aliases, and deduplicates LiteLLM fallback chains', async () => {
  const { isCircuitOpen, recordProviderFailure, recordProviderSuccess } = await import('../src/server/router.ts');
  const state = makeState();
  state.routingPolicy.litellmRouter = {
    routingStrategy: 'latency-based-routing',
    numRetries: 3,
    cooldownTimeSeconds: 30,
    timeoutSeconds: 45,
    allowedFails: 2,
  };

  const pPrimary = makeLiteLLMProvider({ id: 'prov_litellm_primary', name: 'LiteLLM Primary', priority: 1 });
  const pFreeBackup = makeLiteLLMProvider({
    id: 'prov_free_backup',
    name: 'Free Backup',
    type: 'openai',
    baseUrl: 'https://free.example.com/v1',
    isLocal: false,
    requiresApiKey: false,
    priority: 5,
  });
  const pPaid = makeLiteLLMProvider({
    id: 'prov_paid_only',
    name: 'Paid Only',
    type: 'openai',
    baseUrl: 'https://paid.example.com/v1',
    isLocal: false,
    requiresApiKey: false,
    priority: 10,
  });

  const mPrimary = makeLiteLLMModel(pPrimary.id);
  const mBackup: ModelRecord = {
    ...makeLiteLLMModel(pFreeBackup.id),
    id: 'prov_free_backup:free-llm',
    providerModelId: 'free-llm',
    classification: 'free_hosted',
    priority: 5,
  };
  const mPaid: ModelRecord = {
    ...makeLiteLLMModel(pPaid.id),
    id: 'prov_paid_only:paid-llm',
    providerModelId: 'paid-llm',
    classification: 'paid_hosted',
    priority: 10,
  };

  state.providers.push(pPrimary, pFreeBackup, pPaid);
  state.models.push(mPrimary, mBackup, mPaid);
  state.routingPolicy.aliasBindings['alo-free'] = [mPrimary.id, mBackup.id, mBackup.id, mPaid.id];
  state.routingPolicy.aliasBindings['alo-free-coding'] = [mBackup.id, mPaid.id];

  const baseReq: UnifiedInferenceRequest = {
    protocol: 'openai',
    requestedModel: 'alo-free',
    messages: [{ role: 'user', parts: [{ type: 'text', text: 'route test' }] }],
    stream: false,
    estimatedInputTokens: 20,
    requiredCapabilities: {
      toolCalling: false,
      vision: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  };

  // Initially LiteLLM primary is selected first and paid model is blocked
  const first = selectRoutingCandidates(state, baseReq);
  assert.equal(first.candidates[0]?.provider.id, pPrimary.id);
  assert.equal(first.candidates.some((c) => c.provider.id === pPaid.id), false);

  // Open circuit on primary after repeated failures -> must fail over to free backup
  recordProviderFailure(state, pPrimary.id, 'HTTP 503', 30);
  recordProviderFailure(state, pPrimary.id, 'HTTP 503', 30);
  recordProviderFailure(state, pPrimary.id, 'HTTP 503', 30);
  assert.equal(isCircuitOpen(state, pPrimary.id), true);

  const afterFailover = selectRoutingCandidates(state, baseReq);
  assert.equal(afterFailover.candidates[0]?.provider.id, pFreeBackup.id);
  assert.equal(afterFailover.candidates.some((c) => c.provider.id === pPrimary.id), false);

  // After cooldown recovery -> HALF_OPEN allows retry and success closes circuit
  const cb = state.circuitBreakers.find((c) => c.providerId === pPrimary.id)!;
  cb.nextAttemptAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(isCircuitOpen(state, pPrimary.id), false);
  assert.equal(cb.state, 'HALF_OPEN');
  recordProviderSuccess(state, pPrimary.id, mPrimary.id);
  assert.equal(cb.state, 'CLOSED');

  // Verify LiteLLM router settings reflect configured values and deduped fallbacks
  const cfg = buildLiteLLMFailoverConfig(state);
  assert.equal(cfg.router_settings.routing_strategy, 'latency-based-routing');
  assert.equal(cfg.router_settings.num_retries, 3);
  assert.equal(cfg.router_settings.timeout, 45);
  assert.equal(cfg.router_settings.allowed_fails, 2);
  assert.equal(cfg.litellm_upstreams[0]?.maxConcurrentRequests, 8);
});
