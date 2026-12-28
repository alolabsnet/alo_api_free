import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  FileLockTimeoutError,
  acquireFileLock,
  inspectLock,
  tryAcquireLease,
  withFileLock
} from "../../src/core/storage/fileLock";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-lock-"));
  process.env.ALO_FILE_LOCK_DIR = dir;
  delete process.env.ALO_FILE_LOCK_DISABLED;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.ALO_FILE_LOCK_DIR;
  delete process.env.ALO_FILE_LOCK_DISABLED;
});

describe("cross-process file lock", () => {
  it("serializes two contenders", async () => {
    const order: string[] = [];
    const a = await acquireFileLock("shared", { timeoutMs: 5_000 });
    order.push("a");
    const waiting = acquireFileLock("shared", { timeoutMs: 5_000, pollMs: 10 });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(inspectLock("shared").held, true, "the second contender is still waiting");
    await a.release();
    const b = await waiting; // acquires only after a releases
    order.push("b");
    await b.release();
    assert.deepEqual(order, ["a", "b"]);
    assert.equal(inspectLock("shared").held, false);
  });

  it("times out instead of admitting an uncoordinated writer", async () => {
    const holder = await acquireFileLock("timeout", { ttlMs: 60_000 });
    await assert.rejects(
      () => acquireFileLock("timeout", { timeoutMs: 120, pollMs: 10, ttlMs: 60_000 }),
      (err: Error) => err instanceof FileLockTimeoutError && /Timed out/.test(err.message)
    );
    await holder.release();
  });

  it("takes over an expired lock exactly once", async () => {
    const holder = await acquireFileLock("stale", { ttlMs: 60_000 });
    const lockFile = path.join(dir, "stale.lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(lockFile, "utf-8"));
    fs.writeFileSync(lockFile, JSON.stringify({ ...owner, expiresAt: Date.now() - 1 }));

    const takeover = await acquireFileLock("stale", { timeoutMs: 500, ttlMs: 60_000 });
    assert.equal(takeover.name, "stale");
    assert.equal(inspectLock("stale").owner?.ownerId, takeover.ownerId);
    // The old handle must not remove the new owner's lock.
    await holder.release();
    assert.equal(inspectLock("stale").held, true);
    await takeover.release();
    assert.equal(inspectLock("stale").held, false);
  });

  it("release is idempotent and never steals another owner's lock", async () => {
    const first = await acquireFileLock("owner-check", { ttlMs: 60_000 });
    await first.release();
    await first.release();
    assert.equal(inspectLock("owner-check").held, false);

    const second = await acquireFileLock("owner-check", { ttlMs: 60_000 });
    // Simulate a takeover while the first handle still exists in memory.
    const ownerPath = path.join(dir, "owner-check.lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath, "utf-8"));
    fs.writeFileSync(ownerPath, JSON.stringify({ ...owner, ownerId: "another-owner" }));
    await second.release();
    assert.equal(inspectLock("owner-check").held, true, "foreign lock untouched");
    fs.rmSync(path.join(dir, "owner-check.lock"), { recursive: true, force: true });
  });

  it("never waits for a lease that is already held, and reuses an expired lease", async () => {
    const held = tryAcquireLease("lease", 60_000);
    assert.ok(held);
    assert.equal(tryAcquireLease("lease", 60_000), null);
    await held.release();

    const short = tryAcquireLease("lease", 1_000);
    assert.ok(short);
    const ownerPath = path.join(dir, "lease.lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath, "utf-8"));
    fs.writeFileSync(ownerPath, JSON.stringify({ ...owner, expiresAt: Date.now() - 1 }));
    const renewed = tryAcquireLease("lease", 1_000);
    assert.ok(renewed, "expired lease is taken over");
    await renewed.release();
  });

  it("wraps work and releases on throw", async () => {
    await assert.rejects(
      () =>
        withFileLock("wrapped", async () => {
          throw new Error("boom");
        }),
      /boom/
    );
    assert.equal(inspectLock("wrapped").held, false);
  });

  it("supports an explicit emergency bypass that is off by default", async () => {
    process.env.ALO_FILE_LOCK_DISABLED = "true";
    const bypass = await acquireFileLock("bypass");
    assert.match(bypass.ownerId, /^disabled-/);
    await bypass.release();
    delete process.env.ALO_FILE_LOCK_DISABLED;
    assert.equal(
      (await acquireFileLock("bypass")).ownerId.startsWith("disabled-"),
      false,
      "locks are enforced unless explicitly disabled"
    );
  });
});
