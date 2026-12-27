/**
 * Multi-process verification.
 *
 * Every claim here is demonstrated with child OS processes running the real
 * modules against one shared data directory. Nothing is simulated in-process.
 * Coordination is provided by the cross-process file lock (see
 * src/core/storage/fileLock.ts); the store and the durable account guard both
 * use it.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { GuardWorkerInput } from "../helpers/workers/guardWorkerTypes";

const root = path.resolve(import.meta.dirname, "../..");
const tsxBin = path.join(root, "node_modules/.bin/tsx");
const workerPath = path.join(root, "tests/helpers/workers/guardWorker.ts");

let dataDir = "";
let lockDir = "";

function makeDirs(label: string): { dataDir: string; lockDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), `alo-multiproc-${label}-`));
  return { dataDir: path.join(base, "data"), lockDir: path.join(base, "locks") };
}

function runWorker(input: Omit<GuardWorkerInput, "dataDir" | "lockDir">): Promise<{ payload: any; stderr: string }> {
  const full: GuardWorkerInput = { ...input, dataDir, lockDir };
  return new Promise((resolve, reject) => {
    const child = spawn(tsxBin, [workerPath, JSON.stringify(full)], {
      cwd: root,
      env: {
        ...process.env,
        ALO_GATEWAY_DATA_DIR: dataDir,
        ALO_FILE_LOCK_DIR: lockDir,
        ALO_ACCOUNT_GUARD_STORE: "durable"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`worker timeout; stderr=${stderr}`));
    }, 30_000);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`worker exited ${code}: ${stderr}`));
        return;
      }
      const lines = stdout.trim().split("\n").filter(Boolean);
      const last = lines[lines.length - 1];
      try {
        resolve({ payload: JSON.parse(last), stderr });
      } catch {
        reject(new Error(`worker produced no JSON: stdout=${stdout} stderr=${stderr}`));
      }
    });
  });
}

before(() => {
  const dirs = makeDirs("shared");
  dataDir = dirs.dataDir;
  lockDir = dirs.lockDir;
  process.env.ALO_GATEWAY_DATA_DIR = dataDir;
  process.env.ALO_FILE_LOCK_DIR = lockDir;
  process.env.ALO_ACCOUNT_GUARD_STORE = "durable";
});

after(() => {
  try {
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  } catch {
    // temp directory cleanup is best effort
  }
});

describe("multi-process — account quota reservations", () => {
  it("never admits more than the daily quota across three independent processes", async () => {
    const accountId = "acct-multiproc-quota";
    const quota = 700;
    const tokens = 100;
    // Each process tries five times; together they request 1500 tokens.
    const workers = await Promise.all(
      [0, 1, 2].map(() =>
        runWorker({
          mode: "reserve",
          accountId,
          quota,
          tokens,
          iterations: 5,
          ttlMs: 120_000
        })
      )
    );
    const admitted = workers.reduce((sum, worker) => sum + Number(worker.payload.admitted || 0), 0);
    assert.equal(admitted, 7, `exactly seven 100-token reservations fit in ${quota} tokens`);

    const { peekReservedTokensDurable } = await import("../../src/core/gateway/durableGuards");
    assert.equal(peekReservedTokensDurable(accountId), 700, "persisted rows account for every admission");
  });

  it("recovers capacity from a process that crashed without releasing", async () => {
    const accountId = "acct-multiproc-crash";
    const crash = await runWorker({ mode: "crashReserve", accountId, quota: 150, tokens: 100, ttlMs: 1200 });
    assert.equal(crash.payload.admitted, 1);

    const { reserveAccountTokensShared, peekReservedTokensShared } = await import(
      "../../src/core/gateway/accountGuardShared"
    );
    const whileLive = await reserveAccountTokensShared({
      accountId,
      estimatedTokens: 100,
      dailyTokenQuota: 150,
      usedTokensToday: 0
    });
    assert.equal(whileLive.ok, false, "the crashed process's row is still live and counted");

    await new Promise((resolve) => setTimeout(resolve, 1400));
    assert.equal(peekReservedTokensShared(accountId), 0, "expired reservation is pruned");
    const afterExpiry = await reserveAccountTokensShared({
      accountId,
      estimatedTokens: 100,
      dailyTokenQuota: 150,
      usedTokensToday: 0
    });
    assert.equal(afterExpiry.ok, true, "capacity is recovered after the TTL");
    await afterExpiry.release();
  });
});

describe("multi-process — store coordination", () => {
  it("does not lose concurrent writes from three processes", async () => {
    const before = await (async () => {
      const store = await import("../../src/core/gateway/gatewayStore");
      return store.loadGatewayStore().rotation.events.length;
    })();
    const workers = await Promise.all(
      [0, 1, 2].map(() => runWorker({ mode: "mutate", iterations: 10 }))
    );
    workers.forEach((worker) => assert.equal(worker.payload.written, 10));

    const store = await import("../../src/core/gateway/gatewayStore");
    const events = store.loadGatewayStore().rotation.events;
    assert.equal(events.length - before, 30, "all 30 events survived (no lost update)");
    const labels = new Set(events.slice(0, 30).map((event) => event.accountId));
    assert.equal(labels.size, 3, "every worker process contributed");
  });

  it("accounts daily usage from three processes exactly once per request", async () => {
    const store = await import("../../src/core/gateway/gatewayStore");
    const account = await store.upsertProviderAccount({
      provider: "custom",
      label: "multiproc-usage",
      secretKey: "sk-multiproc-usage",
      dailyTokenQuota: 1_000_000
    });
    const workers = await Promise.all(
      [0, 1, 2].map(() =>
        runWorker({ mode: "record", accountId: account.id, tokens: 3, iterations: 10 })
      )
    );
    workers.forEach((worker) => assert.equal(worker.payload.recorded, 10));

    const stored = store.loadGatewayStore().accounts.find((a) => a.id === account.id)!;
    assert.equal(stored.usedTokensToday, 90, "30 increments of 3 tokens, none lost or duplicated");
    assert.equal(stored.requestsToday, 30);
  });

  it("takes over the store lock after the holding process dies", async () => {
    const crash = await runWorker({ mode: "crashLock", leaseName: "gateway-store", leaseTtlMs: 1500 });
    assert.equal(crash.payload.held, true);

    const store = await import("../../src/core/gateway/gatewayStore");
    const started = Date.now();
    const result = await store.mutateGatewayStore(async (current) => {
      current.rotation.lastSweepSummary = {
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
        accountsConsidered: 0,
        accountsChecked: 0,
        accountsRecovered: 0,
        accountsCooledDown: 0,
        accountsRequiringReauth: 0,
        accountsUnchanged: 0,
        endpointsChecked: 0,
        endpointsHealthy: 0,
        endpointsUnreachable: 0,
        probesFailed: 0,
        errors: []
      };
      return "committed";
    });
    const elapsed = Date.now() - started;
    assert.equal(result, "committed", "the transaction completes after the stale lock is taken over");
    assert.ok(elapsed >= 1_000, `waited for the dead owner's lease to expire (${elapsed}ms)`);
  });
});

describe("multi-process — scheduler fencing", () => {
  it("lets exactly one process hold the rotation tick lease", async () => {
    const results = await Promise.all([
      runWorker({ mode: "lease", leaseName: "rotation-loop-tick", leaseTtlMs: 60_000, holdMs: 2_000 }),
      runWorker({ mode: "lease", leaseName: "rotation-loop-tick", leaseTtlMs: 60_000, holdMs: 2_000 })
    ]);
    const acquired = results.filter((result) => result.payload.acquired === true);
    assert.equal(acquired.length, 1, "the lease is exclusive across independent processes");
  });
});
