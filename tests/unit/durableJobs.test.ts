import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { useTempGatewayDataDir } from '../helpers/env.ts';

let jobs: typeof import('../../src/server/jobs.ts');
let store: typeof import('../../src/server/store.ts');

before(async () => {
  useTempGatewayDataDir('alo-durable-jobs-');
  store = await import('../../src/server/store.ts');
  jobs = await import('../../src/server/jobs.ts');
});

test('idempotency keys deduplicate durable job enqueues', () => {
  const state = store.loadState();
  state.platformJobs = [];
  const first = jobs.enqueueJob(state, 'integration-healthcheck', { integrationId: 'missing', idempotencyKey: 'contract-job-0001' }, 'admin-test');
  const second = jobs.enqueueJob(state, 'integration-healthcheck', { integrationId: 'missing', idempotencyKey: 'contract-job-0001' }, 'admin-test');
  assert.equal(first.id, second.id);
  assert.equal(state.platformJobs.length, 1);
  assert.throws(() => jobs.enqueueJob(state, 'integration-healthcheck', { idempotencyKey: 'short' }, 'admin-test'));
});

test('a live job lease is not requeued by another sweep', async () => {
  const state = store.loadState();
  const timestamp = new Date().toISOString();
  state.platformJobs = [{
    id: 'job_live_lease', kind: 'integration-healthcheck', status: 'running',
    payload: { integrationId: 'missing' }, result: null, error: null, actor: 'admin-test', attempts: 1,
    createdAt: timestamp, startedAt: timestamp, finishedAt: null, scheduledAt: null,
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }];
  store.saveState(state);
  assert.equal(await jobs.processDueJobs(), 0);
  assert.equal(store.loadState().platformJobs[0].status, 'running');
});

test('an expired lease is recovered and failed honestly when its handler is missing', async () => {
  const state = store.loadState();
  const timestamp = new Date().toISOString();
  state.platformJobs = [{
    id: 'job_expired_lease', kind: 'integration-healthcheck', status: 'running',
    payload: { integrationId: 'missing' }, result: null, error: null, actor: 'admin-test', attempts: 1,
    createdAt: timestamp, startedAt: timestamp, finishedAt: null, scheduledAt: null,
    leaseExpiresAt: new Date(Date.now() - 1_000).toISOString(),
  }];
  store.saveState(state);
  assert.equal(await jobs.processDueJobs(), 1);
  const recovered = store.loadState().platformJobs[0];
  assert.equal(recovered.status, 'failed');
  assert.equal(recovered.attempts, 2);
  assert.equal(recovered.leaseExpiresAt, null);
});
