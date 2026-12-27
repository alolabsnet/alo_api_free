import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Isolated state BEFORE importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-media-test-'));
process.env.ALO_GATEWAY_DATA_DIR = tmpDataDir;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ALO_ADMIN_PASSCODE = 'media-test-admin-passcode';
process.env.APP_URL = 'https://ai.alolabs.net';

const { app } = await import('../server.ts');
const { loadState, saveState } = await import('../src/server/store.ts');
const { selectRoutingCandidates } = await import('../src/server/router.ts');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
let adminToken = '';
let apiKeySecret = '';
let upstream: http.Server;
let upstreamBase = '';
const seen: { path: string; body: Record<string, unknown> | null; auth?: string }[] = [];

function registerProviderAndModel(kind: string, providerModelId: string): void {
  const state = loadState();
  if (!state.providers.some((p) => p.id === 'prov_media_test')) {
    state.providers.push({
      id: 'prov_media_test', name: 'Media Test Upstream', type: 'openai',
      baseUrl: upstreamBase, enabled: true, priority: 1, isLocal: true,
      requiresApiKey: false, hasEnvKey: false, hasStoredCredential: false,
      healthStatus: 'unknown', healthMessage: 'test double', lastHealthCheckAt: null,
    } as never);
  }
  const id = `media:${providerModelId}`;
  if (!state.models.some((m) => m.id === id)) {
    state.models.push({
      id, providerId: 'prov_media_test', providerModelId, kind,
      enabled: true, classification: 'free_hosted', aliases: [],
      capabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
      contextWindow: 8192, maxOutputTokens: 1024,
      displayName: providerModelId, description: 'test double',
    } as never);
  }
  saveState(state);
}

before(async () => {
  upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> | null = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      seen.push({ path: req.url || '', body, auth: req.headers.authorization });
      if (req.url === '/audio/speech') {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.end(Buffer.from('FAKEAUDIO'));
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/embeddings') {
        res.end(JSON.stringify({
          object: 'list', model: body?.model,
          data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }],
          usage: { prompt_tokens: 3, total_tokens: 3 },
        }));
      } else if (req.url === '/images/generations') {
        res.end(JSON.stringify({ created: 1700000000, data: [{ b64_json: 'aW1n' }] }));
      } else if (req.url === '/video/generations') {
        res.end(JSON.stringify({ id: 'vid_test_1', status: 'queued' }));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { message: 'unknown upstream path' } }));
      }
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'media-test-admin-passcode' }),
  });
  assert.equal(login.status, 200);
  adminToken = ((await login.json()) as { token: string }).token;

  const keyResp = await fetch(`${baseUrl}/admin/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ name: 'media-test-key', ownerLabel: 'Media Tests' }),
  });
  assert.equal(keyResp.status, 201);
  apiKeySecret = ((await keyResp.json()) as { secret: string }).secret;
  assert.ok(apiKeySecret.startsWith('sk-alo-ai-'));

  // Embeddings/image/tts models exist from the start; video is registered
  // mid-suite to prove the honest-503 → registered → success transition.
  registerProviderAndModel('embeddings', 'embed-test-model');
  registerProviderAndModel('image-generation', 'image-test-model');
  registerProviderAndModel('tts', 'tts-test-model');
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

async function mediaReq(pathname: string, body: unknown, withKey = true) {
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(withKey ? { Authorization: `Bearer ${apiKeySecret}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await resp.text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: resp.status, body: parsed, text, contentType: resp.headers.get('content-type') };
}

test('capability endpoints require an API key', async () => {
  const resp = await mediaReq('/v1/embeddings', { input: 'hello' }, false);
  assert.equal(resp.status, 401);
});

test('unregistered capability kind returns an honest 503, then works after registration', async () => {
  const beforeVideo = await mediaReq('/v1/video/generations', { model: 'alo-video', prompt: 'a cat' });
  assert.equal(beforeVideo.status, 503);
  const err = (beforeVideo.body as { error: { message: string; type: string } }).error;
  assert.equal(err.type, 'service_unavailable');
  assert.match(err.message, /video/);

  registerProviderAndModel('video-generation', 'video-test-model');
  seen.length = 0;
  const afterVideo = await mediaReq('/v1/video/generations', { model: 'alo-video', prompt: 'a cat surfing' });
  assert.equal(afterVideo.status, 200);
  assert.equal(((afterVideo.body as { id: string }).id), 'vid_test_1');
  assert.equal(seen[0]?.path, '/video/generations');
  assert.equal(seen[0]?.body?.model, 'video-test-model');
});

test('embeddings pass through to the registered upstream with model substitution', async () => {
  seen.length = 0;
  const resp = await mediaReq('/v1/embeddings', { model: 'media:embed-test-model', input: 'hello world' });
  assert.equal(resp.status, 200);
  const body = resp.body as { data: { embedding: number[] }[]; model: string };
  assert.deepEqual(body.data[0].embedding, [0.1, 0.2, 0.3]);
  assert.equal(body.model, 'embed-test-model');
  assert.equal(seen[0]?.path, '/embeddings');
  assert.equal(seen[0]?.body?.model, 'embed-test-model');
  assert.equal(seen[0]?.body?.input, 'hello world');
});

test('images generations resolves the alo-image alias to an image-kind model', async () => {
  seen.length = 0;
  const resp = await mediaReq('/v1/images/generations', { model: 'alo-image', prompt: 'a lighthouse' });
  assert.equal(resp.status, 200);
  assert.equal(seen[0]?.path, '/images/generations');
  assert.equal(seen[0]?.body?.model, 'image-test-model');
  assert.equal(seen[0]?.body?.prompt, 'a lighthouse');
});

test('audio speech resolves alo-audio and streams upstream audio bytes', async () => {
  seen.length = 0;
  const resp = await mediaReq('/v1/audio/speech', { model: 'alo-audio', input: 'say hello', voice: 'alloy' });
  assert.equal(resp.status, 200);
  assert.equal(resp.contentType, 'audio/mpeg');
  assert.equal(resp.text, 'FAKEAUDIO');
  assert.equal(seen[0]?.path, '/audio/speech');
  assert.equal(seen[0]?.body?.model, 'tts-test-model');
});

test('transcriptions refuses honestly with 501 instead of faking support', async () => {
  const resp = await mediaReq('/v1/audio/transcriptions', { model: 'media:embed-test-model' });
  assert.equal(resp.status, 501);
  assert.equal((resp.body as { error: { type: string } }).error.type, 'not_implemented');
});

test('router: capability aliases are rejected from chat with an actionable reason; alo/* resolves', () => {
  const state = loadState();
  const baseReq = {
    estimatedInputTokens: 10,
    requiredCapabilities: { toolCalling: false, vision: false, streaming: false, structuredOutput: false, reasoning: false },
  };
  const image = selectRoutingCandidates(state, { ...baseReq, requestedModel: 'alo-image' } as never);
  assert.equal(image.resolvedAlias, 'alo-image');
  assert.equal(image.candidates.length, 0);
  assert.equal(image.diagnosticCategory, 'capability_filtering');
  assert.match(image.rejectedReasons[0]?.reason || '', /\/v1\/images\/generations/);

  const slashed = selectRoutingCandidates(state, { ...baseReq, requestedModel: 'alo/video' } as never);
  assert.equal(slashed.resolvedAlias, 'alo-video');
  assert.equal(slashed.diagnosticCategory, 'capability_filtering');

  const auto = selectRoutingCandidates(state, { ...baseReq, requestedModel: 'alo/auto' } as never);
  assert.equal(auto.resolvedAlias, 'alo-auto');

  const bogus = selectRoutingCandidates(state, { ...baseReq, requestedModel: 'alo/bogus' } as never);
  assert.equal(bogus.resolvedAlias, null);
  assert.equal(bogus.diagnosticCategory, 'model_discovery');
  assert.equal(bogus.candidates.length, 0);
});
