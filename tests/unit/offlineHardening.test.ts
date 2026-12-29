import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  failClosedUnknownQuotaPolicy,
  reserveAccountTokens,
  resetAccountGuardState
} from "../../src/core/gateway/accountGuard";
import {
  consumeAccountRateLimitDurable,
  getGuardsFilePath,
  reserveAccountTokensDurable,
  resetDurableGuards
} from "../../src/core/gateway/durableGuards";

let dataDir = "";
let previousNodeEnv: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-offline-hardening-"));
  previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  process.env.ALO_GATEWAY_DATA_DIR = dataDir;
  process.env.ALO_FILE_LOCK_DIR = path.join(dataDir, "locks");
  delete process.env.ALO_FAIL_CLOSED_UNKNOWN_QUOTA;
  delete process.env.ALO_ACCOUNT_GUARD_STORE;
  resetAccountGuardState();
  resetDurableGuards();
});

afterEach(() => {
  resetAccountGuardState();
  resetDurableGuards();
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  delete process.env.ALO_GATEWAY_DATA_DIR;
  delete process.env.ALO_FILE_LOCK_DIR;
  delete process.env.ALO_FAIL_CLOSED_UNKNOWN_QUOTA;
  delete process.env.ALO_ACCOUNT_GUARD_STORE;
});

describe("offline hardening regressions", () => {
  it("fails closed for an explicitly unknown hosted token quota but exempts local/keyless targets", () => {
    assert.equal(
      failClosedUnknownQuotaPolicy({ accountType: "hosted" }, { NODE_ENV: "production" } as NodeJS.ProcessEnv),
      true
    );
    assert.equal(
      failClosedUnknownQuotaPolicy({ accountType: "local" }, { NODE_ENV: "production" } as NodeJS.ProcessEnv),
      false
    );
    assert.equal(
      failClosedUnknownQuotaPolicy({ accountType: "keyless" }, { NODE_ENV: "production" } as NodeJS.ProcessEnv),
      false
    );

    const rejected = reserveAccountTokens({
      accountId: "unknown-hosted",
      estimatedTokens: 100,
      dailyTokenQuota: 0,
      usedTokensToday: 0,
      accountType: "hosted",
      failClosedUnknownQuota: true
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.statusCode, 429);
    assert.match(rejected.error || "", /quota is unknown/i);

    const local = reserveAccountTokens({
      accountId: "unknown-local",
      estimatedTokens: 100,
      dailyTokenQuota: 0,
      usedTokensToday: 0,
      accountType: "local"
    });
    assert.equal(local.ok, true);
    local.release();
  });

  it("does not treat a corrupt durable guard file as empty capacity", async () => {
    const target = getGuardsFilePath();
    const corrupt = "{this is not valid json";
    fs.writeFileSync(target, corrupt, { encoding: "utf8", mode: 0o600 });

    const reservation = await reserveAccountTokensDurable({
      accountId: "corrupt-state",
      estimatedTokens: 10,
      dailyTokenQuota: 100,
      usedTokensToday: 0
    });
    assert.equal(reservation.ok, false);
    assert.match(reservation.error || "", /corrupt|unreadable/i);

    const rpm = await consumeAccountRateLimitDurable("corrupt-state", 2);
    assert.equal(rpm.allowed, false);
    assert.equal(fs.readFileSync(target, "utf8"), corrupt, "the original evidence must remain untouched");
    assert.ok(
      fs.readdirSync(dataDir).some((name) => name.includes(".corrupt-")),
      "a diagnostic copy must be preserved"
    );
  });
});
