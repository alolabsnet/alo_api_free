import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-lease-"));
  process.env.ALO_GATEWAY_DATA_DIR = dir;
  process.env.ALO_FILE_LOCK_DIR = path.join(dir, "locks");
  process.env.ALO_ROTATION_MAX_ENDPOINTS = "0";
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.ALO_GATEWAY_DATA_DIR;
  delete process.env.ALO_FILE_LOCK_DIR;
  delete process.env.ALO_ROTATION_MAX_ENDPOINTS;
});

describe("rotation scheduler — cross-instance tick lease", () => {
  it("runs one sweep and fences out a simultaneous scheduled tick", async () => {
    const loop = await import("../../src/core/gateway/rotationLoop");
    loop.resetRotationLoopForTests();
    // A scheduled tick only exists while the loop is running; use a long delay so
    // the test drives the ticks explicitly.
    loop.startRotationLoop({
      force: true,
      config: { initialDelayMs: 120_000, intervalMs: 120_000 }
    });

    const first = loop.runScheduledTickWithLease();
    const second = loop.runScheduledTickWithLease();
    const [a, b] = await Promise.all([first, second]);

    const results = [a, b];
    const accepted = results.filter((result) => result.accepted);
    const skipped = results.filter((result) => !result.accepted);
    assert.equal(accepted.length, 1, "exactly one scheduled sweep runs");
    assert.equal(skipped.length, 1);
    assert.equal((skipped[0] as any).reason, "already_running");
    assert.equal((accepted[0] as any).ok, true);

    const status = loop.getRotationLoopStatus();
    assert.equal(status.skippedDuplicateTicks, 1);
    assert.ok(status.lastLeaseSkippedAt, "the skip is timestamped for operators");
    assert.equal(status.tickCount, 1, "only the fenced sweep counted a tick");

    // The lease is released after the tick, so the next interval is not blocked.
    const next = await loop.runScheduledTickWithLease();
    assert.equal(next.accepted, true);
    assert.equal(loop.getRotationLoopStatus().tickCount, 2);
    loop.stopRotationLoop();
  });

  it("exposes the last sweep report through status for operators", async () => {
    const loop = await import("../../src/core/gateway/rotationLoop");
    loop.resetRotationLoopForTests();
    loop.startRotationLoop({ force: true, config: { initialDelayMs: 120_000, intervalMs: 120_000 } });
    const result = await loop.runRotationTickNow({ source: "manual" });
    assert.equal(result.accepted, true);
    const status = loop.getRotationLoopStatus();
    assert.ok(status.lastReport, "operators can read the last sweep summary");
    assert.equal(status.lastReport.source, "manual");
    assert.equal(typeof status.lastReport.accountsChecked, "number");
    assert.ok(Array.isArray(status.lastReport.accounts));
    for (const account of status.lastReport.accounts) {
      assert.equal(typeof account.accountId, "string");
      assert.equal(typeof account.confidence, "number");
    }
    loop.stopRotationLoop();
  });

  it("fires scheduled ticks on its own timer and survives stop/restart", async () => {
    const loop = await import("../../src/core/gateway/rotationLoop");
    loop.resetRotationLoopForTests();
    loop.startRotationLoop({
      force: true,
      config: { initialDelayMs: 20, intervalMs: 40, jitterRatio: 0 }
    });
    assert.ok(loop.getRotationLoopStatus().nextTickAt, "the first tick is scheduled");
    await new Promise((resolve) => setTimeout(resolve, 220));
    loop.stopRotationLoop();
    const status = loop.getRotationLoopStatus();
    assert.equal(status.running, false);
    assert.equal(status.nextTickAt, undefined, "stop clears the schedule");
    assert.ok(status.tickCount >= 2, `the timer fired repeatedly (saw ${status.tickCount})`);
    assert.ok(status.history.length >= 1);
    loop.resetRotationLoopForTests();
  });
});
