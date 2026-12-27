/**
 * Bounded in-memory security/operations signal counters.
 *
 * Some events were previously returned to clients but never recorded anywhere
 * (rate-limit 429s, daily-quota 429s, failed admin logins, storage write
 * failures). This module records them with a fixed capacity so that alert
 * rules can observe them without unbounded growth.
 *
 * Scope: process-local (single-instance, matching the JSON-file store). A
 * multi-instance deployment needs a shared store; see the scalability notes.
 * Subjects are identifiers only (API key record id, IP address) — never secrets.
 */

export type SignalKind =
  | 'rate_limited'
  | 'daily_quota_exhausted'
  | 'login_failed'
  | 'login_rate_limited'
  | 'storage_failure';

interface SignalEvent {
  kind: SignalKind;
  subject: string;
  at: number;
}

const MAX_EVENTS = 10_000;
const RETENTION_MS = 24 * 60 * 60 * 1000;
let events: SignalEvent[] = [];

export function recordSignal(kind: SignalKind, subject = 'global', now = Date.now()): void {
  events.push({ kind, subject: subject.slice(0, 80), at: now });
  if (events.length > MAX_EVENTS) {
    events = events.slice(events.length - MAX_EVENTS);
  }
  // Drop anything older than retention on write to keep memory bounded in time too.
  const cutoff = now - RETENTION_MS;
  let firstKept = 0;
  while (firstKept < events.length && events[firstKept].at < cutoff) firstKept += 1;
  if (firstKept > 0) events = events.slice(firstKept);
}

export function countSignals(kind: SignalKind, sinceMs: number, now = Date.now()): number {
  const since = now - sinceMs;
  let n = 0;
  for (const e of events) if (e.kind === kind && e.at >= since) n += 1;
  return n;
}

/** Highest count for any single subject of a kind within the window (e.g. noisiest API key). */
export function topSubjectCount(kind: SignalKind, sinceMs: number, now = Date.now()): { subject: string; count: number } {
  const since = now - sinceMs;
  const tally = new Map<string, number>();
  for (const e of events) {
    if (e.kind !== kind || e.at < since) continue;
    tally.set(e.subject, (tally.get(e.subject) || 0) + 1);
  }
  let best = { subject: '', count: 0 };
  for (const [subject, count] of tally) {
    if (count > best.count) best = { subject, count };
  }
  return best;
}

/** Test/diagnostic hook. Not used by request paths. */
export function resetSignals(): void {
  events = [];
}
