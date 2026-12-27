import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sanitizeRequestId, resolveRequestId } from "../../src/core/security/requestContext";

describe("request correlation ids", () => {
  it("accepts a safe inbound id unchanged", () => {
    assert.equal(sanitizeRequestId("trace-abc_123.v2:x"), "trace-abc_123.v2:x");
  });

  it("rejects ids that could forge log lines or inject headers", () => {
    for (const bad of ["a\r\nSet-Cookie: x=1", "a b", "<script>", "../../etc", "", "x".repeat(200), 42]) {
      assert.equal(sanitizeRequestId(bad as any), null, `rejected ${JSON.stringify(bad)}`);
    }
  });

  it("mints a fresh id when the inbound one is unsafe or absent", () => {
    const minted = resolveRequestId("bad id\n");
    assert.match(minted, /^req_[0-9a-f]{24}$/);
    assert.notEqual(resolveRequestId(undefined), resolveRequestId(undefined));
  });
});
