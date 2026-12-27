import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  formatAnthropicResponse,
  formatOpenAIResponse,
  parseAnthropicRequest,
  parseOpenAIRequest,
} from '../src/server/protocols.ts';
import { normalizeProviderError } from '../src/server/providers.ts';
import {
  fetchWithTimeout,
  isPrivateOrLoopbackAddress,
} from '../src/server/httpClient.ts';
import {
  performDummyPasswordVerify,
  validateProviderBaseUrl,
  validateProviderBaseUrlResolved,
} from '../src/server/security.ts';
import { getGeminiTimeoutMs } from '../src/server/gemini.ts';
import type { ProviderRecord, UnifiedInferenceResponse } from '../src/server/types.ts';

function makeProvider(overrides: Partial<ProviderRecord> = {}): ProviderRecord {
  const now = new Date().toISOString();
  return {
    id: 'prov_test',
    name: 'Test Provider',
    type: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    enabled: true,
    priority: 10,
    isLocal: false,
    requiresApiKey: true,
    hasEnvKey: false,
    hasStoredCredential: false,
    healthStatus: 'unknown',
    healthMessage: '',
    lastHealthCheckAt: null,
    quotaStatus: { tier: 'test', note: '', remainingRequests: null, resetAt: null, source: 'policy_note' },
    maxConcurrentRequests: 2,
    cooldownSeconds: 30,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeResponse(overrides: Partial<UnifiedInferenceResponse> = {}): UnifiedInferenceResponse {
  return {
    id: 'msg_test_1',
    modelId: 'gemini:gemini-helium',
    providerId: 'prov_gemini',
    providerModelId: 'gemini-helium',
    classification: 'free_restricted',
    isLocal: false,
    text: 'hello',
    thoughts: [],
    toolCalls: [],
    stopReason: 'end_turn',
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, source: 'provider_reported' },
    estimatedCostUsd: 0,
    ...overrides,
  };
}

// --- Protocol formatters (previously untested) ---

test('formatAnthropicResponse emits thinking, text, and tool_use blocks in order', () => {
  const out = formatAnthropicResponse(
    makeResponse({
      text: 'done',
      thoughts: ['reasoning trace'],
      toolCalls: [{ id: 'toolu_1', name: 'read_file', arguments: { path: '/tmp/x' } }],
      stopReason: 'tool_use',
    }),
    'alo-coding'
  );
  assert.equal(out.type, 'message');
  assert.equal(out.stop_reason, 'tool_use');
  assert.deepEqual(
    out.content.map((c) => c.type),
    ['thinking', 'text', 'tool_use']
  );
  const toolBlock = out.content[2] as { name: string; input: Record<string, unknown> };
  assert.equal(toolBlock.name, 'read_file');
  assert.deepEqual(toolBlock.input, { path: '/tmp/x' });
});

test('formatAnthropicResponse always emits at least one content block', () => {
  const out = formatAnthropicResponse(makeResponse({ text: '', thoughts: [], toolCalls: [] }), 'alo-auto');
  assert.equal(out.content.length, 1);
  assert.equal((out.content[0] as { text: string }).text, '');
});

test('formatOpenAIResponse maps tool calls and finish_reason', () => {
  const out = formatOpenAIResponse(
    makeResponse({
      text: '',
      toolCalls: [{ id: 'call_1', name: 'search', arguments: { q: 'x' } }],
      stopReason: 'tool_use',
    }),
    'alo-auto'
  );
  assert.equal(out.object, 'chat.completion');
  assert.equal(out.choices[0].finish_reason, 'tool_calls');
  assert.equal(out.choices[0].message.content, null);
  const tcs = out.choices[0].message.tool_calls as Array<{ function: { name: string; arguments: string } }>;
  assert.equal(tcs[0].function.name, 'search');
  assert.deepEqual(JSON.parse(tcs[0].function.arguments), { q: 'x' });
});

test('protocol parsers preserve tool_result and assistant tool_use history', () => {
  const anth = parseAnthropicRequest({
    model: 'alo-coding',
    messages: [
      { role: 'user', content: 'run it' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_9', name: 'shell', input: { cmd: 'ls' } }],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: 'file.txt' }],
      },
    ],
  });
  assert.equal(anth.messages[1].parts[0].type, 'tool_use');
  const toolResult = anth.messages[2].parts[0];
  assert.equal(toolResult.type, 'tool_result');
  if (toolResult.type === 'tool_result') assert.equal(toolResult.toolResultContent, 'file.txt');

  const oai = parseOpenAIRequest({
    model: 'alo-auto',
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'tool', tool_call_id: 'call_7', content: 'result-body' },
    ],
  });
  assert.equal(oai.messages[1].role, 'tool');
  const oaiResult = oai.messages[1].parts[0];
  assert.equal(oaiResult.type, 'tool_result');
  if (oaiResult.type === 'tool_result') assert.equal(oaiResult.toolUseId, 'call_7');
});

// --- Provider error normalization (previously untested) ---

test('normalizeProviderError classifies quota, credentials, timeout, and local network errors', () => {
  const remote = makeProvider();
  const local = makeProvider({ isLocal: true, type: 'ollama' });

  const quota = normalizeProviderError(Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 }), remote);
  assert.equal(quota.category, 'provider_quota');
  assert.equal(quota.quotaExhausted, true);
  assert.equal(quota.retryable, true);

  const creds = normalizeProviderError(Object.assign(new Error('API_KEY_INVALID'), { status: 401 }), remote);
  assert.equal(creds.category, 'provider_credentials');
  assert.equal(creds.retryable, false);

  const timeout = normalizeProviderError(new Error('Request timed out after 120000ms'), remote);
  assert.equal(timeout.status, 504);
  assert.equal(timeout.retryable, true);

  const localDown = normalizeProviderError(new Error('fetch failed ECONNREFUSED 127.0.0.1:11434'), local);
  assert.equal(localDown.category, 'local_inference');
  assert.equal(localDown.status, 503);
});

// --- HTTP client: timeouts, DNS rebinding, redirect safety (new module) ---

test('isPrivateOrLoopbackAddress covers mapped IPv6, CGNAT, and link-local ranges', () => {
  assert.equal(isPrivateOrLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackAddress('100.64.0.1'), true);
  assert.equal(isPrivateOrLoopbackAddress('fe80::1'), true);
  assert.equal(isPrivateOrLoopbackAddress('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackAddress('8.8.8.8'), false);
  assert.equal(isPrivateOrLoopbackAddress('2606:4700:4700::1111'), false);
});

test('fetchWithTimeout aborts a hung upstream at the deadline', async () => {
  const hangFetch = (async (_url: unknown, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason instanceof Error ? init.signal.reason : new Error('aborted'));
      });
    });
  }) as typeof fetch;

  await assert.rejects(
    fetchWithTimeout('https://api.openai.com/v1/models', { timeoutMs: 25, fetchImpl: hangFetch }),
    /timed out/i
  );
});

test('fetchWithTimeout blocks DNS-rebinding hosts before calling fetch', async () => {
  let fetchCalled = false;
  const spyFetch = (async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await assert.rejects(
    fetchWithTimeout('https://rebind.example.com/v1/models', {
      fetchImpl: spyFetch,
      dnsResolver: async () => ['10.0.0.5'],
    }),
    /DNSBLK|private|loopback/i
  );
  assert.equal(fetchCalled, false);
});

test('fetchWithTimeout refuses redirects into the private network and strips auth cross-origin', async () => {
  const seenAuth: Array<string | null> = [];
  let calls = 0;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    calls += 1;
    const headers = new Headers(init?.headers);
    seenAuth.push(headers.get('authorization'));
    if (calls === 1) {
      // First hop: redirect to cloud metadata — must be refused.
      return new Response(null, {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data' },
      });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await assert.rejects(
    fetchWithTimeout('https://api.openai.com/v1/models', {
      headers: { Authorization: 'Bearer secret-key' },
      fetchImpl,
      dnsResolver: async () => ['93.184.216.34'],
    }),
    /private|loopback|metadata|blocked/i
  );
  assert.equal(calls, 1, 'redirect target must never be fetched');

  // Cross-origin redirect to a PUBLIC host: allowed, but Authorization stripped.
  calls = 0;
  seenAuth.length = 0;
  const fetchImpl2 = (async (url: unknown, init?: RequestInit) => {
    calls += 1;
    const headers = new Headers(init?.headers);
    seenAuth.push(headers.get('authorization'));
    if (calls === 1) {
      return new Response(null, { status: 302, headers: { Location: 'https://cdn.example.com/models' } });
    }
    return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const resp = await fetchWithTimeout('https://api.openai.com/v1/models', {
    headers: { Authorization: 'Bearer secret-key' },
    fetchImpl: fetchImpl2,
    dnsResolver: async () => ['93.184.216.34'],
  });
  assert.equal(resp.status, 200);
  assert.equal(seenAuth[0], 'Bearer secret-key');
  assert.equal(seenAuth[1], null, 'Authorization must be stripped on cross-origin redirect');
});

// --- SSRF validation: resolved DNS + userinfo (hardened) ---

test('validateProviderBaseUrl rejects embedded credentials', () => {
  const res = validateProviderBaseUrl('https://user:pass@api.openai.com/v1', 'openai');
  assert.equal(res.valid, false);
});

test('validateProviderBaseUrlResolved rejects hosts resolving to private addresses', async () => {
  const bad = await validateProviderBaseUrlResolved('https://rebind.example.com/v1', 'openai', {
    allowCustomHost: true,
    dnsLookup: async () => ['192.168.1.10'],
  });
  assert.equal(bad.valid, false);

  const good = await validateProviderBaseUrlResolved('https://api.groq.com/openai/v1', 'openai', {
    dnsLookup: async () => ['104.21.0.1'],
  });
  assert.equal(good.valid, true);
});

test('performDummyPasswordVerify runs without throwing (timing parity helper)', () => {
  assert.doesNotThrow(() => performDummyPasswordVerify('whatever'));
});

// --- Gemini timeout clamping ---

test('getGeminiTimeoutMs clamps env/override values to [1s, 10m]', () => {
  const prev = process.env.GEMINI_TIMEOUT_MS;
  try {
    delete process.env.GEMINI_TIMEOUT_MS;
    assert.equal(getGeminiTimeoutMs(50), 1_000);
    assert.equal(getGeminiTimeoutMs(999_999_999), 600_000);
    assert.equal(getGeminiTimeoutMs(45_000), 45_000);
    process.env.GEMINI_TIMEOUT_MS = '500';
    assert.equal(getGeminiTimeoutMs(), 1_000);
    process.env.GEMINI_TIMEOUT_MS = '60000';
    assert.equal(getGeminiTimeoutMs(), 60_000);
  } finally {
    if (prev === undefined) delete process.env.GEMINI_TIMEOUT_MS;
    else process.env.GEMINI_TIMEOUT_MS = prev;
  }
});

// --- Store: corrupt-state quarantine + backup recovery (hardened) ---

test('store quarantines corrupt state and recovers from .bak; without backup it reseeds but preserves corrupt bytes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-gateway-store-test-'));
  const prevDir = process.env.ALO_GATEWAY_DATA_DIR;
  process.env.ALO_GATEWAY_DATA_DIR = dir;
  try {
    const store = await import('../src/server/store.ts');
    store.resetStateCacheForTests();

    const seeded = store.loadState();
    assert.ok(seeded.providers.length > 0);
    seeded.providers[0].name = 'MARKER_PROV';
    store.saveState(seeded);

    const stateFile = path.join(dir, 'gateway-state.json');
    // Snapshot the good file as the last-good backup.
    fs.copyFileSync(stateFile, `${stateFile}.bak`);
    // Corrupt the primary.
    fs.writeFileSync(stateFile, '{corrupt-json!!!');

    store.resetStateCacheForTests();
    const recovered = store.loadState();
    assert.equal(recovered.providers[0].name, 'MARKER_PROV', 'should recover marker state from .bak');

    // Quarantined corrupt bytes preserved.
    const quarantined = fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));
    assert.ok(quarantined.length >= 1, 'corrupt file must be quarantined, not overwritten');
    const quarantinedContent = fs.readFileSync(path.join(dir, quarantined[0]), 'utf8');
    assert.equal(quarantinedContent, '{corrupt-json!!!');

    // Corrupt again with NO backup: fresh seed, corrupt bytes still preserved.
    fs.rmSync(`${stateFile}.bak`, { force: true });
    fs.writeFileSync(stateFile, '{second-corruption');
    store.resetStateCacheForTests();
    const reseeded = store.loadState();
    assert.ok(reseeded.providers.length > 0);
    const all = fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));
    const contents = all.map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(contents.includes('{second-corruption'));
  } finally {
    if (prevDir === undefined) delete process.env.ALO_GATEWAY_DATA_DIR;
    else process.env.ALO_GATEWAY_DATA_DIR = prevDir;
    const store = await import('../src/server/store.ts');
    store.resetStateCacheForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
