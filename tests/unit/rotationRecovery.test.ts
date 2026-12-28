import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");
let dir = "";

before(async () => {
  dir = useTempGatewayDataDir("alo-rotation-recovery-");
  store = await import("../../src/core/gateway/gatewayStore");
});

/**
 * Recovery is the last line of defence for rotation state: a crash in the
 * middle of a write must not lose the audit trail of account decisions. The
 * store commits through tmp+rename and refreshes <store>.bak after every
 * commit, so a corrupt primary must be restored from the newest good backup.
 */
describe("rotation persistence — interrupted writes", () => {
  it("restores rotation state from the last good backup after a corrupt primary", async () => {
    const event = await store.appendRotationEvent({
      provider: "custom",
      accountId: "acct-recovery",
      accountLabel: "recovery",
      action: "recover",
      reasonCode: "success",
      healthStatus: "healthy",
      confidence: 0.9,
      rationale: "recovered before the crash",
      source: "scheduled_sweep"
    });
    await store.recordRotationSweep({
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 5,
      accountsConsidered: 1,
      accountsChecked: 1,
      accountsRecovered: 1,
      accountsCooledDown: 0,
      accountsRequiringReauth: 0,
      accountsUnchanged: 0,
      endpointsChecked: 0,
      endpointsHealthy: 0,
      endpointsUnreachable: 0,
      probesFailed: 0,
      errors: []
    });

    const storePath = path.join(dir, "alo_gateway_store.json");
    const backupPath = `${storePath}.bak`;
    assert.ok(fs.existsSync(backupPath), "every commit refreshes the backup");

    // Simulate a torn/interrupted primary write.
    fs.writeFileSync(storePath, "{ this is not json", { mode: 0o600 });

    const recovered = store.loadGatewayStore();
    assert.equal(recovered.rotation.events[0]?.id, event.id, "rotation events survive recovery");
    assert.ok(recovered.rotation.lastSweepAt, "the last sweep marker survives recovery");

    // The recovered state must be writable again: the next mutation replaces
    // the corrupt primary instead of failing forever.
    const next = await store.appendRotationEvent({
      provider: "custom",
      action: "keep",
      reasonCode: "success",
      healthStatus: "healthy",
      confidence: 0.5,
      rationale: "after recovery",
      source: "manual"
    });
    assert.equal(store.loadGatewayStore().rotation.events[0]?.id, next.id);
  });

  it("refuses to invent a store when both the primary and backup are invalid", () => {
    const isolated = fs.mkdtempSync(path.join(dir, "double-corrupt-"));
    const storePath = path.join(isolated, "alo_gateway_store.json");
    fs.writeFileSync(storePath, "garbage", { mode: 0o600 });
    fs.writeFileSync(`${storePath}.bak`, "also garbage", { mode: 0o600 });

    const previous = process.env.ALO_GATEWAY_DATA_DIR;
    process.env.ALO_GATEWAY_DATA_DIR = isolated;
    try {
      assert.throws(() => store.loadGatewayStore(), /corrupt and no valid backup/i);
    } finally {
      if (previous === undefined) delete process.env.ALO_GATEWAY_DATA_DIR;
      else process.env.ALO_GATEWAY_DATA_DIR = previous;
    }
  });
});
