import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");

before(async () => {
  useTempGatewayDataDir("alo-reserve-");
  store = await import("../../src/core/gateway/gatewayStore");
});

describe("in-flight quota reservations (concurrent overspend guard)", () => {
  it("admits only as many concurrent requests as the quota allows", async () => {
    const { key } = await store.createAloApiKey({ name: "burst", scopes: ["chat"], dailyTokenQuota: 1000 });
    // Ten requests of 200 tokens arrive in the same tick, before any completes.
    const results = Array.from({ length: 10 }, () => store.reserveAloKeyCapacity(key.id, { tokens: 200, usd: 0 }));
    const admitted = results.filter((r) => r.ok);
    assert.equal(admitted.length, 5, "exactly five 200-token reservations fit in a 1000-token quota");
    const rejected = results.find((r) => !r.ok)!;
    assert.equal(rejected.statusCode, 429);
    assert.match(rejected.error || "", /quota/);
  });

  it("releases a reservation when the request ends so capacity is reusable", async () => {
    const { key } = await store.createAloApiKey({ name: "release", scopes: ["chat"], dailyTokenQuota: 300 });
    const first = store.reserveAloKeyCapacity(key.id, { tokens: 300, usd: 0 });
    assert.equal(first.ok, true);
    assert.equal(store.reserveAloKeyCapacity(key.id, { tokens: 1, usd: 0 }).ok, false, "quota fully reserved");
    first.release!();
    first.release!(); // idempotent
    assert.equal(store.reserveAloKeyCapacity(key.id, { tokens: 300, usd: 0 }).ok, true, "capacity returned after release");
  });

  it("enforces the USD budget with in-flight spend included", async () => {
    const { key } = await store.createAloApiKey({ name: "budget", scopes: ["chat"], budgetLimitUsd: 1 });
    const a = store.reserveAloKeyCapacity(key.id, { tokens: 1, usd: 0.6 });
    const b = store.reserveAloKeyCapacity(key.id, { tokens: 1, usd: 0.6 });
    assert.equal(a.ok, true);
    assert.equal(b.ok, false, "second reservation would exceed the $1 budget");
    assert.equal(b.statusCode, 403);
  });

  it("refuses to attribute usage to an unknown key (fail closed)", () => {
    const res = store.reserveAloKeyCapacity("key-does-not-exist", { tokens: 1, usd: 0 });
    assert.equal(res.ok, false);
    assert.equal(res.statusCode, 401);
  });

  it("leaves no outstanding reservations once every request has ended", async () => {
    const { key } = await store.createAloApiKey({ name: "drain", scopes: ["chat"], dailyTokenQuota: 10_000 });
    const handles = [1, 2, 3].map(() => store.reserveAloKeyCapacity(key.id, { tokens: 100, usd: 0 }));
    handles.forEach((h) => h.release!());
    assert.equal(store.getOutstandingReservations()[key.id], undefined);
  });
});
