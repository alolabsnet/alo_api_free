import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { adminHeaders, startTestServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

before(async () => { server = await startTestServer(); });
after(async () => { await server.stop(); });

async function register(email: string) {
  const response = await fetch(`${server.baseUrl}/api/account/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, displayName: email.split('@')[0], password: 'test-password-123' }),
  });
  if (response.status !== 201) assert.fail(`registration returned ${response.status}: ${await response.text()}`);
  return (await response.json()) as { token: string; account: { id: string } };
}

function userHeaders(token: string) {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

test('memory HTTP routes enforce authentication and account isolation', async () => {
  const anonymous = await fetch(`${server.baseUrl}/api/memory`);
  assert.equal(anonymous.status, 401);

  const alpha = await register(`alpha-${Date.now()}@example.com`);
  const beta = await register(`beta-${Date.now()}@example.com`);
  const alphaHeaders = userHeaders(alpha.token);
  const betaHeaders = userHeaders(beta.token);

  const created = await fetch(`${server.baseUrl}/api/memory`, {
    method: 'POST', headers: alphaHeaders,
    body: JSON.stringify({ text: 'Alpha quota runbook', category: 'fact', tags: ['Quota'] }),
  });
  if (created.status !== 201) assert.fail(`memory creation returned ${created.status}: ${await created.text()}`);
  const createdBody = await created.json() as { entry: { id: string }; facts: Array<{ text: string }> };
  assert.equal(createdBody.facts[0]?.text, 'Alpha quota runbook');

  const betaCreated = await fetch(`${server.baseUrl}/api/memory`, {
    method: 'POST', headers: betaHeaders, body: JSON.stringify({ text: 'Beta private runbook' }),
  });
  assert.equal(betaCreated.status, 201);
  const betaEntry = ((await betaCreated.json()) as { entry: { id: string } }).entry;

  const alphaList = await fetch(`${server.baseUrl}/api/memory`, { headers: alphaHeaders });
  assert.equal(alphaList.status, 200);
  const alphaFacts = ((await alphaList.json()) as { facts: Array<{ text: string }> }).facts;
  assert.deepEqual(alphaFacts.map((fact) => fact.text), ['Alpha quota runbook']);
  const betaList = await fetch(`${server.baseUrl}/api/memory`, { headers: betaHeaders });
  assert.deepEqual(((await betaList.json()) as { facts: Array<{ text: string }> }).facts.map((fact) => fact.text), ['Beta private runbook']);

  const search = await fetch(`${server.baseUrl}/api/memory/search?q=quota`, { headers: alphaHeaders });
  assert.equal(search.status, 200);
  assert.equal(((await search.json()) as { results: unknown[] }).results.length, 1);
  const crossSearch = await fetch(`${server.baseUrl}/api/memory/search?q=alpha`, { headers: betaHeaders });
  assert.equal(((await crossSearch.json()) as { results: unknown[] }).results.length, 0);

  const crossDelete = await fetch(`${server.baseUrl}/api/memory/remove`, {
    method: 'POST', headers: alphaHeaders, body: JSON.stringify({ id: betaEntry.id }),
  });
  assert.equal(crossDelete.status, 404);
  const betaAfter = await fetch(`${server.baseUrl}/api/memory`, { headers: betaHeaders });
  assert.equal(((await betaAfter.json()) as { facts: unknown[] }).facts.length, 1);

  const secret = await fetch(`${server.baseUrl}/api/memory`, {
    method: 'POST', headers: alphaHeaders, body: JSON.stringify({ text: 'apiKey=sk-alo-ai-secret-value' }),
  });
  assert.equal(secret.status, 400);

  const adminList = await fetch(`${server.baseUrl}/admin/memory`, { headers: adminHeaders(server) });
  assert.equal(adminList.status, 200);
  assert.equal(((await adminList.json()) as { entries: unknown[] }).entries.length, 2);
});
