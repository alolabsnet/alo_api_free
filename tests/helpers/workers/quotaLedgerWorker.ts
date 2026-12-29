import {
  getQuotaLedgerSnapshot,
  loadQuotaLedger,
  reserveQuota
} from "../../../src/server/quotaLedger.ts";

const file = process.argv[2];
if (!file) throw new Error("quota ledger file argument is required");
loadQuotaLedger(file);
let admitted = 0;
for (let index = 0; index < 5; index += 1) {
  const result = reserveQuota("acct_shared_ledger", "tokens", 10, `shared-${process.pid}-${index}`);
  if (result.ok) admitted += 1;
}
const snapshot = getQuotaLedgerSnapshot();
console.log(JSON.stringify({
  admitted,
  reserved: snapshot.buckets.find((bucket) => bucket.id === "bkt_shared_ledger")?.reserved
}));
