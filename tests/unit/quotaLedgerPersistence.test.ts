import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let ledger: typeof import("../../src/server/quotaLedger.ts");
let dataDir = "";
let ledgerFile = "";
let previousDataDir: string | undefined;
let previousPersist: string | undefined;
let previousNodeEnv: string | undefined;

before(async () => {
  previousDataDir = process.env.ALO_GATEWAY_DATA_DIR;
  previousPersist = process.env.ALO_QUOTA_LEDGER_PERSIST;
  previousNodeEnv = process.env.NODE_ENV;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-ledger-persistence-"));
  ledgerFile = path.join(dataDir, "quota-ledger.json");
  process.env.ALO_GATEWAY_DATA_DIR = dataDir;
  process.env.ALO_QUOTA_LEDGER_PERSIST = "false";
  process.env.NODE_ENV = "test";
  ledger = await import("../../src/server/quotaLedger.ts");
  ledger.loadQuotaLedger(ledgerFile);
  ledger.resetQuotaLedgerForTests();
});

after(() => {
  if (previousDataDir === undefined) delete process.env.ALO_GATEWAY_DATA_DIR;
  else process.env.ALO_GATEWAY_DATA_DIR = previousDataDir;
  if (previousPersist === undefined) delete process.env.ALO_QUOTA_LEDGER_PERSIST;
  else process.env.ALO_QUOTA_LEDGER_PERSIST = previousPersist;
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("reservations survive save/reload and commit without double counting", () => {
  ledger.resetQuotaLedgerForTests();
  ledger.loadQuotaLedger(ledgerFile);
  const account = ledger.registerProviderAccount({
    id: "acct_persistence",
    providerId: "persistence_provider",
    accountLabel: "Persistence account",
    credentialReference: "vault:persistence",
    accountType: "free_key",
    status: "ACTIVE"
  });
  ledger.registerQuotaBucket({
    id: "bkt_persistence",
    providerAccountId: account.id,
    resourceType: "tokens",
    limit: 100,
    windowType: "daily",
    confidence: "authoritative"
  });
  const reservation = ledger.reserveQuota(account.id, "tokens", 40, "persistence-request");
  assert.equal(reservation.ok, true);
  if (!reservation.ok) return;
  ledger.saveQuotaLedger(ledgerFile);

  const saved = JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as { reservations?: unknown[] };
  assert.equal(saved.reservations?.length, 1);
  ledger.loadQuotaLedger(ledgerFile);
  assert.equal(
    ledger.getQuotaLedgerSnapshot().buckets.find((bucket) => bucket.id === "bkt_persistence")?.reserved,
    40
  );

  ledger.commitQuotaReservation(reservation.reservationId, 40);
  ledger.saveQuotaLedger(ledgerFile);
  ledger.loadQuotaLedger(ledgerFile);
  const bucket = ledger.getQuotaLedgerSnapshot().buckets.find((entry) => entry.id === "bkt_persistence");
  assert.equal(bucket?.used, 40);
  assert.equal(bucket?.reserved, 0);
});

test("a corrupt ledger is preserved and never silently reseeded", () => {
  const corruptFile = path.join(dataDir, "corrupt-ledger.json");
  const corrupt = "{not valid json";
  fs.writeFileSync(corruptFile, corrupt, { encoding: "utf8", mode: 0o600 });
  assert.throws(() => ledger.loadQuotaLedger(corruptFile), /refusing to reseed/i);
  assert.equal(fs.readFileSync(corruptFile, "utf8"), corrupt);
  assert.ok(fs.readdirSync(dataDir).some((name) => name.startsWith("corrupt-ledger.json.corrupt-")));
  ledger.loadQuotaLedger(ledgerFile);
});
