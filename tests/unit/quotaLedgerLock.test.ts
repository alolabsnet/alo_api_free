import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  getQuotaLedgerSnapshot,
  loadQuotaLedger,
  registerProviderAccount,
  registerQuotaBucket,
  resetQuotaLedgerForTests
} from "../../src/server/quotaLedger.ts";
import { withQuotaLedgerFileLock } from "../../src/server/quotaLedgerLock.ts";

const root = path.resolve(import.meta.dirname, "../..");
const tsxBin = path.join(root, "node_modules/.bin/tsx");
const worker = path.join(root, "tests/helpers/workers/quotaLedgerWorker.ts");
const temporaryDirectories: string[] = [];
const previousPersist = process.env.ALO_QUOTA_LEDGER_PERSIST;
const previousNodeEnv = process.env.NODE_ENV;

function makeLedger(): { directory: string; file: string } {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "alo-ledger-lock-"));
  temporaryDirectories.push(directory);
  const file = path.join(directory, "quota-ledger.json");
  process.env.ALO_QUOTA_LEDGER_PERSIST = "1";
  process.env.NODE_ENV = "production";
  loadQuotaLedger(file);
  registerProviderAccount({
    id: "acct_shared_ledger",
    providerId: "shared-ledger",
    accountLabel: "Shared ledger test",
    credentialReference: "vault:test",
    accountType: "free_key",
    status: "ACTIVE"
  });
  registerQuotaBucket({
    id: "bkt_shared_ledger",
    providerAccountId: "acct_shared_ledger",
    resourceType: "tokens",
    limit: 100,
    windowType: "daily",
    confidence: "authoritative"
  });
  return { directory, file };
}

function runWorker(file: string): Promise<{ admitted: number; reserved: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(tsxBin, [worker, file], {
      cwd: root,
      env: { ...process.env, ALO_QUOTA_LEDGER_PERSIST: "1", NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`ledger worker timed out: ${stderr}`));
    }, 30_000);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`ledger worker exited ${code}: ${stderr}\n${stdout}`));
        return;
      }
      try {
        const lines = stdout.trim().split("\n").filter(Boolean);
        resolve(JSON.parse(lines.at(-1) || ""));
      } catch {
        reject(new Error(`invalid worker output: ${stdout}\n${stderr}`));
      }
    });
  });
}

afterEach(() => {
  if (previousPersist === undefined) delete process.env.ALO_QUOTA_LEDGER_PERSIST;
  else process.env.ALO_QUOTA_LEDGER_PERSIST = previousPersist;
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  resetQuotaLedgerForTests();
  while (temporaryDirectories.length) {
    fs.rmSync(temporaryDirectories.pop()!, { recursive: true, force: true });
  }
});

describe("quota ledger cross-process coordination", () => {
  it("supports nested synchronous lock use", () => {
    const { file } = makeLedger();
    let nested = false;
    withQuotaLedgerFileLock(file, () => {
      withQuotaLedgerFileLock(file, () => { nested = true; });
    });
    assert.equal(nested, true);
    assert.equal(fs.existsSync(`${file}.lock`), false);
  });

  it("does not lose reservations across independent processes", async () => {
    const { file } = makeLedger();
    const workers = await Promise.all([0, 1, 2].map(() => runWorker(file)));
    const admitted = workers.reduce((sum, worker) => sum + worker.admitted, 0);
    assert.equal(admitted, 10, "exactly ten 10-unit reservations fit in the shared quota");

    loadQuotaLedger(file);
    const snapshot = getQuotaLedgerSnapshot();
    assert.equal(snapshot.buckets.find((bucket) => bucket.id === "bkt_shared_ledger")?.reserved, 100);
    const persisted = JSON.parse(fs.readFileSync(file, "utf8")) as { reservations?: unknown[] };
    assert.equal(persisted.reservations?.length, 10);
    assert.equal(fs.existsSync(`${file}.lock`), false);
  });
});
