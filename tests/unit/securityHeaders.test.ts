import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { strictTransportSecurityValue, HSTS_MAX_AGE_SECONDS } from "../../src/core/security/headers";

describe("transport security headers", () => {
  it("sends HSTS in production with a one-year max-age and subdomains", () => {
    assert.equal(strictTransportSecurityValue(true), `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains`);
    assert.equal(HSTS_MAX_AGE_SECONDS, 31536000);
  });

  it("does not pin localhost development to HTTPS", () => {
    assert.equal(strictTransportSecurityValue(false), null);
  });
});
