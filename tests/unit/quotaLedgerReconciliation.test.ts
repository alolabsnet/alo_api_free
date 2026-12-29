import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitQuotaReservation,
  getQuotaLedgerSnapshot,
  recordAccountOutcome,
  registerProviderAccount,
  registerQuotaBucket,
  reserveQuota,
  resetExpiredLedgerBuckets,
  resetQuotaLedgerForTests,
  selectBestAccountForTask,
} from '../../src/server/quotaLedger.ts';

function account(id: string, weight = 1) {
  return registerProviderAccount({
    id,
    providerId: `provider_${id}`,
    accountLabel: `Contract account ${id}`,
    credentialReference: `vault:contract-${id}`,
    accountType: 'free_key',
    status: 'ACTIVE',
    weight,
  });
}

function bucket(accountId: string, id: string, limit = 100, resetAt?: string) {
  return registerQuotaBucket({
    id,
    providerAccountId: accountId,
    resourceType: 'storage_mb',
    limit,
    windowType: 'daily',
    resetAt,
    confidence: 'authoritative',
  });
}

test('an expired-window reset invalidates late reservations without charging the new window', () => {
  resetQuotaLedgerForTests();
  const acct = account('acct_stale_window');
  bucket(acct.id, 'bkt_stale_window', 100, new Date(Date.now() - 1_000).toISOString());
  const reservation = reserveQuota(acct.id, 'storage_mb', 40, 'stale-window-request');
  assert.equal(reservation.ok, true);
  if (!reservation.ok) return;

  const reset = resetExpiredLedgerBuckets(Date.now() + 1_000);
  assert.equal(reset.resetCount, 1);
  let snapshot = getQuotaLedgerSnapshot();
  assert.equal(snapshot.buckets.find((b) => b.id === 'bkt_stale_window')?.reserved, 0);
  assert.equal(snapshot.buckets.find((b) => b.id === 'bkt_stale_window')?.used, 0);

  commitQuotaReservation(reservation.reservationId, 40);
  snapshot = getQuotaLedgerSnapshot();
  const current = snapshot.buckets.find((b) => b.id === 'bkt_stale_window');
  assert.equal(current?.used, 0, 'late usage must not be applied to the new window');
  assert.equal(current?.reserved, 0);
  assert.ok(snapshot.usageEvents.some((e) => e.status === 'reconciled' && e.requestId === 'stale-window-request'));
});

test('provider overage is recorded explicitly instead of being hidden or clamped', () => {
  resetQuotaLedgerForTests();
  const acct = account('acct_overage');
  bucket(acct.id, 'bkt_overage', 10);
  const reservation = reserveQuota(acct.id, 'storage_mb', 10, 'overage-request');
  assert.equal(reservation.ok, true);
  if (!reservation.ok) return;
  commitQuotaReservation(reservation.reservationId, 15);
  const snapshot = getQuotaLedgerSnapshot();
  assert.equal(snapshot.buckets.find((b) => b.id === 'bkt_overage')?.used, 15);
  assert.equal(snapshot.buckets.find((b) => b.id === 'bkt_overage')?.remaining, 0);
  assert.equal(snapshot.accounts.find((a) => a.id === acct.id)?.status, 'EXHAUSTED');
  assert.ok(snapshot.usageEvents.some((e) => e.status === 'reconciled' && /above the reservation/.test(e.reason)));
});

test('402, 404, and provider Retry-After timestamps have distinct health semantics', () => {
  resetQuotaLedgerForTests();
  const exhausted = account('acct_402');
  bucket(exhausted.id, 'bkt_402');
  assert.equal(recordAccountOutcome(exhausted.id, 402), 'EXHAUSTED');

  const invalidRequest = account('acct_404');
  bucket(invalidRequest.id, 'bkt_404');
  assert.equal(recordAccountOutcome(invalidRequest.id, 404), 'ACTIVE');
  assert.equal(invalidRequest.cooldownUntil, null);

  const limited = account('acct_retry_at');
  bucket(limited.id, 'bkt_retry_at');
  const retryAt = new Date(Date.now() + 120_000).toISOString();
  assert.equal(recordAccountOutcome(limited.id, 429, { retryAt }), 'RATE_LIMITED');
  assert.equal(limited.cooldownUntil, retryAt);
});

test('weighted rotation distributes selections by account weight', () => {
  resetQuotaLedgerForTests();
  const heavy = account('acct_weight_heavy', 3);
  const light = account('acct_weight_light', 1);
  bucket(heavy.id, 'bkt_weight_heavy');
  bucket(light.id, 'bkt_weight_light');
  const picks = Array.from({ length: 8 }, () => selectBestAccountForTask({ resourceType: 'storage_mb', mode: 'weighted' }).account?.id);
  assert.equal(picks.filter((id) => id === heavy.id).length, 6);
  assert.equal(picks.filter((id) => id === light.id).length, 2);
});
