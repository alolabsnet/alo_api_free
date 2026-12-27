import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LoginThrottle } from "../../src/core/security/loginThrottle";

describe("admin login brute-force throttle", () => {
  it("locks a client after the failure budget is spent", () => {
    const t = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000 });
    const now = 1_000_000;
    assert.equal(t.recordFailure("1.2.3.4", now), false);
    assert.equal(t.recordFailure("1.2.3.4", now), false);
    assert.equal(t.recordFailure("1.2.3.4", now), true, "third failure locks");
    assert.equal(t.retryAfterSeconds("1.2.3.4", now + 1000), 119);
  });

  it("does not affect other clients", () => {
    const t = new LoginThrottle({ maxFailures: 2 });
    t.recordFailure("a", 0);
    t.recordFailure("a", 0);
    assert.ok(t.retryAfterSeconds("a", 0) > 0);
    assert.equal(t.retryAfterSeconds("b", 0), 0);
  });

  it("unlocks after the lockout expires", () => {
    const t = new LoginThrottle({ maxFailures: 1, lockMs: 1000 });
    t.recordFailure("c", 0);
    assert.equal(t.retryAfterSeconds("c", 999), 1);
    assert.equal(t.retryAfterSeconds("c", 1000), 0);
  });

  it("a successful login clears the failure count", () => {
    const t = new LoginThrottle({ maxFailures: 3 });
    t.recordFailure("d", 0);
    t.recordFailure("d", 0);
    t.recordSuccess("d");
    assert.equal(t.recordFailure("d", 0), false, "counter restarted after success");
  });

  it("failures outside the window do not accumulate", () => {
    const t = new LoginThrottle({ maxFailures: 2, windowMs: 1000 });
    t.recordFailure("e", 0);
    assert.equal(t.recordFailure("e", 5000), false, "old failure fell out of the window");
  });
});
