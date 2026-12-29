import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { adminHeaders, startTestServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

before(async () => {
  server = await startTestServer({
    ALO_FEATURE_INTELLIGENCE: 'true',
    ALO_FEATURE_MESSAGING_ADAPTERS: 'true',
  });
});

after(async () => { await server.stop(); });

test('intelligence routes require an administrator', async () => {
  const response = await fetch(`${server.baseUrl}/admin/intelligence/overview`);
  assert.equal(response.status, 401);
});

test('knowledge and skill workflows persist through authenticated HTTP routes', async () => {
  const headers = adminHeaders(server);
  const overview = await fetch(`${server.baseUrl}/admin/intelligence/overview`, { headers });
  assert.equal(overview.status, 200);
  const overviewBody = await overview.json() as { canonicalIdentity: string; discoverySources: number };
  assert.equal(overviewBody.canonicalIdentity, 'https://api.alolabs.net/v1');
  assert.equal(overviewBody.discoverySources, 28);

  const documentResponse = await fetch(`${server.baseUrl}/admin/intelligence/knowledge`, {
    method: 'POST', headers,
    body: JSON.stringify({ title: 'HTTP runbook', content: 'Reserve quota and reconcile reset responses.', sourceUrl: 'https://example.com/runbook' }),
  });
  assert.equal(documentResponse.status, 201, await documentResponse.text());
  const search = await fetch(`${server.baseUrl}/admin/intelligence/knowledge/search?q=quota`, { headers });
  assert.equal(search.status, 200);
  assert.ok(((await search.json()) as { results: unknown[] }).results.length >= 1);

  const skillResponse = await fetch(`${server.baseUrl}/admin/intelligence/skills`, {
    method: 'POST', headers,
    body: JSON.stringify({ name: 'HTTP contract skill', version: '1.0.0', description: 'Contract-only skill', sourceUrl: 'https://example.com/skill', license: 'MIT', capabilities: ['chat'] }),
  });
  assert.equal(skillResponse.status, 201);
  const skill = (await skillResponse.json()) as { skill: { id: string } };
  const evaluation = await fetch(`${server.baseUrl}/admin/intelligence/skills/${skill.skill.id}/evaluate`, { method: 'POST', headers });
  assert.equal(evaluation.status, 200);
  assert.equal(((await evaluation.json()) as { evaluation: { status: string } }).evaluation.status, 'passed');
  const review = await fetch(`${server.baseUrl}/admin/intelligence/skills/${skill.skill.id}/review`, { method: 'POST', headers, body: JSON.stringify({ decision: 'approved' }) });
  assert.equal(review.status, 200);
  assert.equal(((await review.json()) as { skill: { status: string } }).skill.status, 'approved');
});

test('messaging routes fail closed without credentials and never send unsolicited messages', async () => {
  const created = await fetch(`${server.baseUrl}/admin/keys`, {
    method: 'POST', headers: adminHeaders(server),
    body: JSON.stringify({ name: 'messaging-contract', scopes: ['chat'] }),
  });
  assert.equal(created.status, 201);
  const key = ((await created.json()) as { secret: string }).secret;
  const auth = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const models = await fetch(`${server.baseUrl}/v1/models`, { headers: auth });
  assert.equal(models.status, 200);
  assert.equal(((await models.json()) as { gateway: string }).gateway, 'https://api.alolabs.net/v1');
  const anonymousModels = await fetch(`${server.baseUrl}/v1/models`);
  assert.equal(anonymousModels.status, 401);
  const sms = await fetch(`${server.baseUrl}/v1/sms`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ to: '+15551234567', message: 'contract only', consentConfirmed: true, idempotencyKey: 'sms-http-contract-1' }),
  });
  assert.equal(sms.status, 503);
  assert.equal(((await sms.json()) as { error: { type: string } }).error.type, 'provider_not_configured');
  const email = await fetch(`${server.baseUrl}/v1/email`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ to: 'recipient@example.com', subject: 'Contract', text: 'Contract only', consentConfirmed: true, idempotencyKey: 'email-http-contract-1' }),
  });
  assert.equal(email.status, 503);
  assert.equal(((await email.json()) as { error: { type: string } }).error.type, 'provider_not_configured');
  const denied = await fetch(`${server.baseUrl}/v1/email`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ to: 'recipient@example.com', subject: 'Contract', text: 'Contract only', consentConfirmed: false, idempotencyKey: 'email-http-contract-2' }),
  });
  assert.equal(denied.status, 403);
});
