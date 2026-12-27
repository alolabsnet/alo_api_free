import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");
let dataDir = "";
const storePath = () => path.join(dataDir, "alo_gateway_store.json");

before(async () => {
  dataDir = useTempGatewayDataDir("alo-persist-");
  store = await import("../../src/core/gateway/gatewayStore");
});

describe("gateway store corruption recovery (P0 data-loss regression)", () => {
  it("keeps a .bak copy of the last committed state after every write", async () => {
    await store.mutateGatewayStore((s) => {
      s.tunnel.defaultCompression = "off";
    });
    assert.ok(fs.existsSync(`${storePath()}.bak`), "backup written");
    const primary = JSON.parse(fs.readFileSync(storePath(), "utf8"));
    const backup = JSON.parse(fs.readFileSync(`${storePath()}.bak`, "utf8"));
    assert.deepEqual(backup, primary, "backup mirrors the last committed store");
  });

  it("quarantines a corrupt primary and restores the last good backup instead of defaulting", async () => {
    const before = store.loadGatewayStore();
    await store.mutateGatewayStore((s) => {
      s.keys.push({ id: "recover-me", name: "recover-me" } as any);
    });
    // A torn write: primary is unparseable, backup holds the previous commit.
    fs.writeFileSync(storePath(), '{"version":2,"keys":[{"id":"recover-me"');

    const recovered = store.loadGatewayStore();
    assert.equal(recovered.keys.length, before.keys.length + 1, "last good state recovered, not reset to defaults");
    assert.ok(recovered.keys.some((k) => k.id === "recover-me"));
    const quarantined = fs.readdirSync(dataDir).filter((f) => f.startsWith("alo_gateway_store.json.corrupt-"));
    assert.ok(quarantined.length >= 1, "corrupt bytes preserved for forensics");
  });

  it("fails closed when corrupt and no backup exists, and never overwrites the file", async () => {
    fs.writeFileSync(storePath(), "not json at all");
    fs.rmSync(`${storePath()}.bak`, { force: true });
    assert.throws(() => store.loadGatewayStore(), store.GatewayStoreCorruptError);
    // A mutation must refuse to run rather than persist default state over the corrupt file.
    await assert.rejects(store.mutateGatewayStore((s) => { s.keys = []; }), store.GatewayStoreCorruptError);
    assert.equal(fs.readFileSync(storePath(), "utf8"), "not json at all", "corrupt file left untouched for recovery");
  });

  it("treats structurally invalid JSON as corrupt (schema check)", () => {
    assert.match(store.validateStoreShape([]) || "", /not an object/);
    assert.match(store.validateStoreShape({ keys: {} }) || "", /"keys" must be an array/);
    assert.equal(store.validateStoreShape({ keys: [], accounts: [], combos: [] }), null);
  });

  it("does not misclassify a storage read error (EISDIR) as corruption", () => {
    fs.rmSync(storePath(), { force: true });
    fs.rmSync(`${storePath()}.bak`, { force: true });
    fs.mkdirSync(storePath()); // every read now fails with EISDIR, not a parse error
    try {
      assert.throws(() => store.loadGatewayStore(), (err: any) => err.code === "EISDIR");
    } finally {
      fs.rmdirSync(storePath());
    }
  });
});
