import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listMessagingEvents, sendEmail, sendSms } from '../../src/server/messagingAdapters.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-messaging-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return {
    filePath: path.join(directory, 'events.json'),
    env: {
      TWILIO_ACCOUNT_SID: 'contract-sid',
      TWILIO_AUTH_TOKEN: 'contract-token',
      TWILIO_FROM_NUMBER: '+15550000000',
      RESEND_API_KEY: 'contract-resend-key',
      EMAIL_FROM: 'alerts@example.com',
    },
  };
}

test('SMS adapter requires consent and does not call a provider when credentials are absent', async (t) => {
  const { filePath } = setup(t);
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return new Response('{}', { status: 200 }); };
  const denied = await sendSms({ to: '+15551234567', message: 'contract only', consentConfirmed: false, idempotencyKey: 'sms-denied' }, { filePath, fetchImpl, env: {} });
  assert.equal(denied.statusCode, 403);
  const unconfigured = await sendSms({ to: '+15551234567', message: 'contract only', consentConfirmed: true, idempotencyKey: 'sms-unconfigured' }, { filePath, fetchImpl, env: {} });
  assert.equal(unconfigured.statusCode, 503);
  assert.equal(unconfigured.error?.code, 'provider_not_configured');
  assert.equal(calls, 0);
});

test('SMS contract adapter persists hashed events and deduplicates retries', async (t) => {
  const { filePath, env } = setup(t);
  let calls = 0;
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls += 1;
    assert.match(String(input), /^https:\/\/api\.twilio\.com\//);
    assert.equal(init?.redirect, 'error');
    assert.match(String(init?.body), /To=%2B15551234567/);
    return new Response(JSON.stringify({ sid: 'SM-contract-1' }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  const input = { to: '+15551234567', message: 'Contract test only', consentConfirmed: true, idempotencyKey: 'sms-contract-1' };
  const first = await sendSms(input, { filePath, env, fetchImpl, verificationMode: 'contract' });
  assert.equal(first.ok, true);
  assert.equal(first.verification, 'contract_test');
  assert.equal(first.providerMessageId, 'SM-contract-1');
  const second = await sendSms(input, { filePath, env, fetchImpl, verificationMode: 'contract' });
  assert.equal(second.duplicate, true);
  assert.equal(calls, 1);
  const events = listMessagingEvents(filePath);
  assert.equal(events.length, 1);
  const raw = fs.readFileSync(filePath, 'utf8');
  assert.ok(!raw.includes('Contract test only'));
  assert.ok(!raw.includes('+15551234567'));
  assert.ok(!raw.includes('contract-token'));
});

test('email adapter uses its independent Resend configuration and idempotency header', async (t) => {
  const { filePath, env } = setup(t);
  let calls = 0;
  const fetchImpl = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls += 1;
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('idempotency-key'), 'email-contract-1');
    assert.equal(headers.get('authorization'), 'Bearer contract-resend-key');
    return new Response(JSON.stringify({ id: 'email-contract-id' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await sendEmail({ to: 'recipient@example.com', subject: 'Contract subject', text: 'Contract body', consentConfirmed: true, idempotencyKey: 'email-contract-1' }, { filePath, env, fetchImpl, verificationMode: 'contract' });
  assert.equal(result.ok, true);
  assert.equal(result.provider, 'resend');
  assert.equal(result.verification, 'contract_test');
  assert.equal(calls, 1);
});

test('network uncertainty is not retried automatically as a duplicate send', async (t) => {
  const { filePath, env } = setup(t);
  const fetchImpl = async (): Promise<Response> => { throw new Error('contract network failure'); };
  const input = { to: '+15551234567', message: 'Contract uncertainty', consentConfirmed: true, idempotencyKey: 'sms-uncertain' };
  const first = await sendSms(input, { filePath, env, fetchImpl, verificationMode: 'contract' });
  assert.equal(first.statusCode, 503);
  assert.equal(first.error?.code, 'delivery_unknown');
  const second = await sendSms(input, { filePath, env, fetchImpl, verificationMode: 'contract' });
  assert.equal(second.statusCode, 409);
  assert.equal(second.error?.code, 'delivery_requires_reconciliation');
});
