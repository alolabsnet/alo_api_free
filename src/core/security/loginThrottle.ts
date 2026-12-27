/**
 * Failed-login throttle for the admin session endpoint.
 *
 * Counts failed admin-token attempts per client key (IP). After `maxFailures`
 * failures inside `windowMs`, the key is locked out for `lockMs`. A successful
 * login clears the counter. State is in-memory and therefore per process; a
 * multi-instance deployment needs a shared store (see docs/security).
 */
export interface LoginThrottleOptions {
  maxFailures?: number;
  windowMs?: number;
  lockMs?: number;
  maxTrackedKeys?: number;
}

interface Entry {
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockMs: number;
  private readonly maxTrackedKeys: number;

  constructor(opts: LoginThrottleOptions = {}) {
    this.maxFailures = opts.maxFailures ?? 10;
    this.windowMs = opts.windowMs ?? 15 * 60 * 1000;
    this.lockMs = opts.lockMs ?? 15 * 60 * 1000;
    this.maxTrackedKeys = opts.maxTrackedKeys ?? 10_000;
  }

  /** Seconds the key must wait before retrying, or 0 when not locked. */
  retryAfterSeconds(key: string, now = Date.now()): number {
    const entry = this.entries.get(key);
    if (!entry || entry.lockedUntil <= now) return 0;
    return Math.ceil((entry.lockedUntil - now) / 1000);
  }

  /** Returns true when this failure triggered (or extended) a lockout. */
  recordFailure(key: string, now = Date.now()): boolean {
    this.pruneIfNeeded(now);
    let entry = this.entries.get(key);
    if (!entry || now - entry.windowStart > this.windowMs) {
      entry = { failures: 0, windowStart: now, lockedUntil: 0 };
      this.entries.set(key, entry);
    }
    entry.failures += 1;
    if (entry.failures >= this.maxFailures) {
      entry.lockedUntil = now + this.lockMs;
      entry.failures = 0;
      entry.windowStart = now;
      return true;
    }
    return false;
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  private pruneIfNeeded(now: number) {
    if (this.entries.size < this.maxTrackedKeys) return;
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil <= now && now - entry.windowStart > this.windowMs) this.entries.delete(key);
    }
  }
}
