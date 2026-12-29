import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { adminHeaders, startTestServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

before(async () => { server = await startTestServer(); });
after(async () => { await server.stop(); });

async function createKey(name: string, scopes?: string[]) {
  const response = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST',
    headers: adminHeaders(server),
    body: JSON.stringify({ name, ...(scopes ? { scopes } : {}) }),
  });
  if (response.status !== 201) assert.fail(`key creation returned ${response.status}: ${await response.text()}`);
  return response.json() as Promise<{ secret: string; apiKey: { id: string; scopes: string[] } }>;
}

function keyHeaders(secret: string) {
  return { authorization: `Bearer ${secret}`, 'content-type': 'application/json' };
}

test('admin keys persist scopes and enforce capability boundaries', async () => {
  const chat = await createKey('chat-scope-contract', ['chat']);
  assert.deepEqual(chat.apiKey.scopes, ['chat']);
  const headers = keyHeaders(chat.secret);

  const models = await fetch(`${server.baseUrl}/v1/models`, { headers });
  assert.equal(models.status, 200);
  const usage = await fetch(`${server.baseUrl}/v1/usage`, { headers });
  assert.equal(usage.status, 403);
  const image = await fetch(`${server.baseUrl}/v1/images/generations`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-image', prompt: 'test' }),
  });
  assert.equal(image.status, 403);
  const imageTrailingSlash = await fetch(`${server.baseUrl}/v1/images/generations/`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-image', prompt: 'test' }),
  });
  assert.equal(imageTrailingSlash.status, 403);
  const videoJob = await fetch(`${server.baseUrl}/v1/videos/video_missing`, { headers });
  assert.equal(videoJob.status, 403);
  const audioTranslation = await fetch(`${server.baseUrl}/v1/audio/translations`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-audio' }),
  });
  assert.equal(audioTranslation.status, 403);

  const updated = await fetch(`${server.baseUrl}/admin/keys/${chat.apiKey.id}`, {
    method: 'PATCH', headers: adminHeaders(server), body: JSON.stringify({ scopes: ['embeddings'] }),
  });
  assert.equal(updated.status, 200);
  assert.deepEqual(((await updated.json()) as { apiKey: { scopes: string[] } }).apiKey.scopes, ['embeddings']);
  const invalidUpdate = await fetch(`${server.baseUrl}/admin/keys/${chat.apiKey.id}`, {
    method: 'PATCH', headers: adminHeaders(server), body: JSON.stringify({ tenantId: 'tenant-b', scopes: ['not-a-scope'] }),
  });
  assert.equal(invalidUpdate.status, 400);
  const keysAfterInvalidUpdate = await fetch(`${server.baseUrl}/admin/keys`, { headers: adminHeaders(server) });
  const keyList = await keysAfterInvalidUpdate.json() as { apiKeys: Array<{ id: string; scopes: string[]; tenantId: string }> };
  const persistedChatKey = keyList.apiKeys.find((entry) => entry.id === chat.apiKey.id);
  assert.ok(persistedChatKey);
  assert.deepEqual(persistedChatKey.scopes, ['embeddings']);
  assert.equal(persistedChatKey.tenantId, 'default');
  const chatAfterPatch = await fetch(`${server.baseUrl}/v1/chat/completions`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-auto', messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(chatAfterPatch.status, 403);

  const invalid = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'invalid-scope-contract', scopes: ['not-a-scope'] }),
  });
  assert.equal(invalid.status, 400);
});

test('explicit empty scopes do not inherit legacy inference access', async () => {
  const empty = await createKey('empty-scope-contract', []);
  assert.deepEqual(empty.apiKey.scopes, []);
  const headers = keyHeaders(empty.secret);
  const usage = await fetch(`${server.baseUrl}/v1/usage`, { headers });
  assert.equal(usage.status, 403);
  const chat = await fetch(`${server.baseUrl}/v1/chat/completions`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-auto', messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(chat.status, 403);
});

test('keys created without scopes retain legacy inference and usage access', async () => {
  const legacy = await createKey('legacy-default-scope-contract');
  assert.deepEqual(legacy.apiKey.scopes, ['inference', 'models:read', 'usage:read']);
  const headers = keyHeaders(legacy.secret);
  const usage = await fetch(`${server.baseUrl}/v1/usage`, { headers });
  assert.equal(usage.status, 200);
  const embeddings = await fetch(`${server.baseUrl}/v1/embeddings`, {
    method: 'POST', headers, body: JSON.stringify({ model: 'alo-embedding', input: 'hello' }),
  });
  assert.notEqual(embeddings.status, 403, 'legacy inference scope must not be rejected by capability authorization');
});
