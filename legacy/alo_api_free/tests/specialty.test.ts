import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-specialty-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'specialty-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { loadState, saveState } = await import('../src/server/store.ts');
const { encryptCredential } = await import('../src/server/security.ts');
const { validateProviderBaseUrl } = await import('../src/server/security.ts');
const { checkProviderHealth, executeProviderModelRequest, discoverModelsFromProvider } = await import('../src/server/providers.ts');
const {
  buildTavilySearchBody,
  elevenLabsDiscoverTtsModels,
  validateElevenLabsSpeechInput,
  SpecialtyValidationError,
} = await import('../src/server/specialtyAdapters.ts');

interface Seen { method?: string; path: string; headers: http.IncomingHttpHeaders; body: string; }
const seen: Seen[] = [];
let upstream: http.Server;
let upstreamBase = '';
let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let apiKeySecret = '';

const ELEVEN_KEY = 'xi-test-key-123';
const TAVILY_KEY = 'tvly-test-key-456';

// Mock upstream serving both ElevenLabs- and Tavily-shaped endpoints.
function startUpstream(): Promise<void> {
  upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method, path: req.url || '', headers: req.headers, body });
      const url = req.url || '';
      if (url.startsWith('/v1/text-to-speech/HTMLVOICE')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end('<html>not audio</html>');
      } else if (url.startsWith('/v1/text-to-speech/')) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.end(Buffer.from('ID3FAKEMP3'));
      } else if (url === '/v1/models') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify([
          { model_id: 'eleven_multilingual_v2', name: 'Multilingual v2', can_do_text_to_speech: true, maximum_text_length_per_request: 10000 },
          { model_id: 'eleven_sts_v2', name: 'Speech to speech', can_do_text_to_speech: false },
        ]));
      } else if (url === '/search') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ query: 'q', results: [{ title: 't', url: 'https://example.com', content: 'c', score: 0.9 }], response_time: 0.1 }));
      } else {
        res.statusCode = 404;
        res.end('{"error":"unknown"}');
      }
    });
  });
  return new Promise((resolve) => upstream.listen(0, '127.0.0.1', () => {
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    resolve();
  }));
}

before(async () => {
  await startUpstream();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'specialty-test-admin-passcode' }),
  });
  const adminToken = ((await login.json()) as { token: string }).token;
  const keyResp = await fetch(`${baseUrl}/admin/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ name: 'specialty-test-key', ownerLabel: 'Specialty Tests' }),
  });
  apiKeySecret = ((await keyResp.json()) as { secret: string }).secret;

  // Loopback test providers use isLocal so the SSRF guard permits 127.0.0.1;
  // the production hostnames are covered by the validateProviderBaseUrl tests below.
  const state = loadState();
  const now = new Date().toISOString();
  state.providers.push({
    id: 'prov_eleven_test', name: 'ElevenLabs Test', type: 'elevenlabs', baseUrl: upstreamBase,
    enabled: true, priority: 1, isLocal: true, requiresApiKey: true, hasEnvKey: false, hasStoredCredential: true,
    healthStatus: 'unknown', healthMessage: '', lastHealthCheckAt: null,
  } as never);
  state.providers.push({
    id: 'prov_tavily_test', name: 'Tavily Test', type: 'tavily', baseUrl: upstreamBase,
    enabled: true, priority: 1, isLocal: true, requiresApiKey: true, hasEnvKey: false, hasStoredCredential: true,
    healthStatus: 'unknown', healthMessage: '', lastHealthCheckAt: null,
  } as never);
  state.providerCredentials.push({ id: 'cred_eleven', providerId: 'prov_eleven_test', ...encryptCredential(ELEVEN_KEY), createdAt: now, updatedAt: now } as never);
  state.providerCredentials.push({ id: 'cred_tavily', providerId: 'prov_tavily_test', ...encryptCredential(TAVILY_KEY), createdAt: now, updatedAt: now } as never);
  state.models.push({
    id: 'tts:eleven-test', providerId: 'prov_eleven_test', providerModelId: 'eleven_multilingual_v2', kind: 'tts',
    enabled: true, classification: 'paid_hosted', aliases: ['alo-audio'],
    capabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
    contextWindow: 5000, maxOutputTokens: 0, displayName: 'Eleven', description: 'test',
  } as never);
  state.models.push({
    id: 'search:tavily-test', providerId: 'prov_tavily_test', providerModelId: 'tavily-search', kind: 'search',
    enabled: true, classification: 'free_hosted', aliases: [],
    capabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
    contextWindow: 0, maxOutputTokens: 0, displayName: 'Tavily', description: 'test',
  } as never);
  // ElevenLabs models are paid_hosted: explicitly permit paid routing for this test
  // key (the free-first default correctly rejects them otherwise; see the 503 test).
  state.routingPolicy.enablePaidModels = true;
  for (const k of state.apiKeys) if (k.name === 'specialty-test-key') k.allowPaidModels = true;
  saveState(state);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

async function postJson(pathname: string, body: unknown, withKey = true) {
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(withKey ? { Authorization: `Bearer ${apiKeySecret}` } : {}) },
    body: JSON.stringify(body),
  });
  const buf = Buffer.from(await resp.arrayBuffer());
  let parsed: unknown = null;
  try { parsed = JSON.parse(buf.toString('utf8')); } catch { parsed = null; }
  return { status: resp.status, body: parsed, buf, contentType: resp.headers.get('content-type') };
}

// ---------------------------------------------------------------- ElevenLabs

test('ElevenLabs speech: calls /v1/text-to-speech/{voice} with xi-api-key and returns audio bytes', async () => {
  seen.length = 0;
  const resp = await postJson('/v1/audio/speech', { model: 'alo-audio', input: 'hello there', voice: 'JBFqnCBsd6RMkjVDRZzb', response_format: 'mp3' });
  assert.equal(resp.status, 200);
  assert.equal(resp.contentType, 'audio/mpeg');
  assert.equal(resp.buf.toString('utf8'), 'ID3FAKEMP3');
  const hit = seen[0];
  assert.equal(hit.path.split('?')[0], '/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb');
  assert.match(hit.path, /output_format=mp3_44100_128/);
  assert.equal(hit.headers['xi-api-key'], ELEVEN_KEY);
  assert.equal(hit.headers.authorization, undefined, 'must not send Bearer auth to ElevenLabs');
  const sent = JSON.parse(hit.body);
  assert.equal(sent.text, 'hello there');
  assert.equal(sent.model_id, 'eleven_multilingual_v2');
});

test('ElevenLabs speech never relays a non-audio upstream content type to clients', async () => {
  const resp = await postJson('/v1/audio/speech', { model: 'alo-audio', input: 'hi', voice: 'HTMLVOICE1' });
  assert.equal(resp.status, 200);
  assert.equal(resp.contentType, 'audio/mpeg', 'text/html upstream must be normalized to an audio type');
});

test('ElevenLabs speech rejects voice ids that could inject into the upstream path, without contacting upstream', async () => {
  seen.length = 0;
  for (const voice of ['../../admin', 'abc?x=1', 'a b', 'x'.repeat(65), '']) {
    const resp = await postJson('/v1/audio/speech', { model: 'alo-audio', input: 'hi', voice });
    assert.equal(resp.status, 400, `voice ${JSON.stringify(voice)} should be rejected`);
  }
  assert.equal(seen.length, 0);
});

test('ElevenLabs speech without a stored or env credential returns 503 and never calls upstream', async () => {
  const state = loadState();
  const creds = state.providerCredentials;
  const removed = creds.filter((c) => c.providerId === 'prov_eleven_test');
  state.providerCredentials = creds.filter((c) => c.providerId !== 'prov_eleven_test');
  saveState(state);
  try {
    seen.length = 0;
    const resp = await postJson('/v1/audio/speech', { model: 'alo-audio', input: 'hi', voice: 'abc123' });
    assert.equal(resp.status, 503);
    assert.equal(seen.length, 0);
  } finally {
    const restored = loadState();
    restored.providerCredentials.push(...removed);
    saveState(restored);
  }
});

test('ElevenLabs model discovery keeps only models that can do text-to-speech', async () => {
  const models = await elevenLabsDiscoverTtsModels(
    { id: 'p', name: 'x', type: 'elevenlabs', baseUrl: upstreamBase, isLocal: true } as never,
    ELEVEN_KEY,
  );
  assert.deepEqual(models.map((m) => m.providerModelId), ['eleven_multilingual_v2']);
  assert.equal(models[0].maxInputChars, 10000);
});

test('discoverModelsFromProvider registers ElevenLabs TTS models as kind tts, pending validation', async () => {
  const state = loadState();
  const provider = state.providers.find((p) => p.id === 'prov_eleven_test')!;
  const result = await discoverModelsFromProvider(state, provider);
  assert.equal(result.discovered.length, 1);
  assert.equal(result.discovered[0].kind, 'tts');
  assert.equal(result.discovered[0].validationStatus, 'pending');
  assert.equal(result.discovered[0].enabled, false);
  // Paid-hosted classification means the free-first policy never selects it silently.
  assert.equal(result.discovered[0].classification, 'paid_hosted');
});

test('ElevenLabs health uses GET /v1/models with xi-api-key', async () => {
  seen.length = 0;
  const state = loadState();
  const provider = state.providers.find((p) => p.id === 'prov_eleven_test')!;
  const health = await checkProviderHealth(state, provider);
  assert.equal(health.status, 'healthy');
  const hit = seen.find((s) => s.path === '/v1/models');
  assert.ok(hit, 'health probe must hit /v1/models');
  assert.equal(hit!.headers['xi-api-key'], ELEVEN_KEY);
});

test('specialty providers can never serve chat completions', async () => {
  const state = loadState();
  const provider = state.providers.find((p) => p.id === 'prov_eleven_test')!;
  const model = state.models.find((m) => m.id === 'tts:eleven-test')!;
  await assert.rejects(
    executeProviderModelRequest(state, provider, model, {
      requestedModel: model.id, messages: [], systemInstruction: undefined, estimatedInputTokens: 1,
      requiredCapabilities: { toolCalling: false, vision: false, streaming: false, structuredOutput: false, reasoning: false },
    } as never, 5000),
    (err: Error & { status?: number }) => err.status === 400 && /capability-only/.test(err.message),
  );
});

// --------------------------------------------------------------------- Tavily

test('Tavily search: forwards whitelisted fields with Bearer auth and returns upstream JSON', async () => {
  seen.length = 0;
  const resp = await postJson('/v1/search', { query: 'latest ai news', max_results: 3, search_depth: 'basic', topic: 'news' });
  assert.equal(resp.status, 200);
  assert.equal((resp.body as { results: unknown[] }).results.length, 1);
  const hit = seen.find((s) => s.path === '/search');
  assert.ok(hit);
  assert.equal(hit!.headers.authorization, `Bearer ${TAVILY_KEY}`);
  const sent = JSON.parse(hit!.body);
  assert.deepEqual(sent, { query: 'latest ai news', search_depth: 'basic', topic: 'news', max_results: 3 });
});

test('Tavily search never forwards a client-supplied api_key or unknown fields', async () => {
  seen.length = 0;
  const resp = await postJson('/v1/search', { query: 'x', api_key: 'tvly-attacker-key', include_raw_content: true, evil: 1 });
  assert.equal(resp.status, 200);
  const sent = JSON.parse(seen.find((s) => s.path === '/search')!.body);
  assert.equal(sent.api_key, undefined);
  assert.equal(sent.evil, undefined);
  assert.equal(sent.include_raw_content, undefined);
  assert.equal(seen.find((s) => s.path === '/search')!.headers.authorization, `Bearer ${TAVILY_KEY}`);
});

test('Tavily search rejects invalid inputs with 400 before contacting upstream', async () => {
  seen.length = 0;
  const bad = [
    {},
    { query: '' },
    { query: 'x'.repeat(401) },
    { query: 'x', max_results: 21 },
    { query: 'x', max_results: 1.5 },
    { query: 'x', search_depth: 'mega' },
    { query: 'x', topic: 'sports' },
    { query: 'x', exclude_domains: ['bad domain/../'] },
  ];
  for (const body of bad) {
    const resp = await postJson('/v1/search', body);
    assert.equal(resp.status, 400, JSON.stringify(body));
  }
  assert.equal(seen.length, 0);
});

test('search capability is never reachable through the generic pass-through or chat', async () => {
  const state = loadState();
  const embedsModel = state.models.find((m) => m.id === 'search:tavily-test')!;
  const { selectRoutingCandidates } = await import('../src/server/router.ts');
  const chat = selectRoutingCandidates(state, {
    requestedModel: embedsModel.id,
    estimatedInputTokens: 10,
    requiredCapabilities: { toolCalling: false, vision: false, streaming: false, structuredOutput: false, reasoning: false },
  } as never);
  assert.equal(chat.candidates.length, 0, 'search-kind model must not be chat-eligible');
});

test('Tavily health reports unknown honestly without spending credits', async () => {
  seen.length = 0;
  const state = loadState();
  const provider = state.providers.find((p) => p.id === 'prov_tavily_test')!;
  const health = await checkProviderHealth(state, provider);
  assert.equal(health.status, 'unknown');
  assert.equal(seen.length, 0);
});

test('a client disconnect cancels the upstream Tavily call', async () => {
  // Dedicated upstream that accepts the request, never responds, and records socket closure.
  let hangingClosed = false;
  let hangingHit = false;
  const hanging = http.createServer((req) => {
    hangingHit = true;
    // Observe the TCP socket, not the request: IncomingMessage 'close' fires after body consumption.
    req.socket.once('close', () => { hangingClosed = true; });
    req.resume();
  });
  await new Promise<void>((resolve) => hanging.listen(0, '127.0.0.1', resolve));
  const hangingBase = `http://127.0.0.1:${(hanging.address() as AddressInfo).port}`;
  const now = new Date().toISOString();
  const state = loadState();
  state.providers.push({
    id: 'prov_tavily_hang', name: 'Tavily Hang', type: 'tavily', baseUrl: hangingBase,
    enabled: true, priority: 0, isLocal: true, requiresApiKey: true, hasEnvKey: false, hasStoredCredential: true,
    healthStatus: 'unknown', healthMessage: '', lastHealthCheckAt: null,
  } as never);
  state.providerCredentials.push({ id: 'cred_hang', providerId: 'prov_tavily_hang', ...encryptCredential(TAVILY_KEY), createdAt: now, updatedAt: now } as never);
  state.models.push({
    id: 'search:hang', providerId: 'prov_tavily_hang', providerModelId: 'tavily-hang', kind: 'search',
    enabled: true, classification: 'free_hosted', aliases: [],
    capabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
    contextWindow: 0, maxOutputTokens: 0, displayName: 'Hang', description: 'test',
  } as never);
  // Route selection prefers the lowest provider priority; make the hanging model the only eligible search model.
  const originalModels = state.models.filter((m) => m.kind === 'search' && m.id !== 'search:hang');
  for (const m of originalModels) m.enabled = false;
  saveState(state);
  try {
    const controller = new AbortController();
    const pending = fetch(`${baseUrl}/v1/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKeySecret}` },
      body: JSON.stringify({ query: 'will be abandoned', model: 'search:hang' }),
      signal: controller.signal,
    }).catch(() => null);
    // Wait until upstream has the request, then the client walks away.
    for (let i = 0; i < 100 && !hangingHit; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hangingHit, true, 'upstream should have received the search request');
    controller.abort();
    await pending;
    for (let i = 0; i < 100 && !hangingClosed; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hangingClosed, true, 'gateway must close the upstream socket when the client disconnects');
  } finally {
    hanging.closeAllConnections?.();
    await new Promise<void>((resolve) => hanging.close(() => resolve()));
    const restored = loadState();
    restored.models = restored.models.filter((m) => m.id !== 'search:hang');
    for (const m of restored.models) if (m.kind === 'search') m.enabled = true;
    restored.providers = restored.providers.filter((p) => p.id !== 'prov_tavily_hang');
    restored.providerCredentials = restored.providerCredentials.filter((c) => c.providerId !== 'prov_tavily_hang');
    saveState(restored);
  }
  // Gateway keeps serving after the cancelled request.
  const after = await postJson('/v1/search', { query: 'still alive' });
  assert.equal(after.status, 200);
});

// ------------------------------------------------------- pure adapter / policy

test('buildTavilySearchBody whitelists fields and enforces ranges', () => {
  const body = buildTavilySearchBody({ query: '  hi  ', api_key: 'nope', max_results: 0, include_answer: 'advanced' });
  assert.deepEqual(body, { query: 'hi', max_results: 0, include_answer: 'advanced' });
  assert.throws(() => buildTavilySearchBody({ query: 'x', chunks_per_source: 4 }), SpecialtyValidationError);
  assert.throws(() => buildTavilySearchBody({ query: 'x', include_domains: Array(21).fill('a.com') }), SpecialtyValidationError);
});

test('validateElevenLabsSpeechInput enforces text length, voice charset and output format', () => {
  assert.throws(() => validateElevenLabsSpeechInput({ text: 'x'.repeat(5001), voiceId: 'abc', modelId: 'm' }), SpecialtyValidationError);
  assert.throws(() => validateElevenLabsSpeechInput({ text: 'hi', voiceId: 'a/b', modelId: 'm' }), SpecialtyValidationError);
  assert.throws(() => validateElevenLabsSpeechInput({ text: 'hi', voiceId: 'abc', modelId: 'm', outputFormat: 'mp3;rm' }), SpecialtyValidationError);
  const ok = validateElevenLabsSpeechInput({ text: 'hi', voiceId: 'abc123', modelId: 'm', outputFormat: 'pcm_24000' });
  assert.equal(ok.outputFormat, 'pcm_24000');
});

test('production hostnames for the new providers pass the outbound allowlist; other hosts are rejected', () => {
  assert.equal(validateProviderBaseUrl('https://api.elevenlabs.io', 'elevenlabs').valid, true);
  assert.equal(validateProviderBaseUrl('https://api.tavily.com', 'tavily').valid, true);
  assert.equal(validateProviderBaseUrl('https://evil.example.com', 'elevenlabs').valid, false);
  assert.equal(validateProviderBaseUrl('https://evil.example.com', 'tavily').valid, false);
  assert.equal(validateProviderBaseUrl('https://api.tavily.com.evil.example', 'tavily').valid, false);
  assert.equal(validateProviderBaseUrl('http://api.tavily.com', 'tavily').valid, false, 'hosted providers must use HTTPS');
  assert.equal(validateProviderBaseUrl('https://user:pw@api.tavily.com', 'tavily').valid, false, 'embedded credentials rejected');
});
