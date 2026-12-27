import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkUpstreamUrlSyntax,
  checkUpstreamUrl,
  classifyAddress,
  extractEmbeddedIpv4,
  isPrivateAddress,
  isPrivateIPv4,
  parseIpv6ToBytes,
  resolveAndValidateHost
} from "../../src/core/security/ssrf";

describe("SSRF protection", () => {
  it("classifies private IPv4 ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.5.5", "169.254.169.254", "100.64.0.1"]) {
      assert.equal(isPrivateIPv4(ip), true, `${ip} should be private`);
    }
    assert.equal(isPrivateIPv4("8.8.8.8"), false);
  });

  it("classifies private IPv6 ranges", () => {
    for (const ip of ["::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
    }
    assert.equal(isPrivateAddress("2001:4860:4860::8888"), false);
  });

  it("rejects non-http schemes and embedded credentials", () => {
    assert.equal(checkUpstreamUrlSyntax("file:///etc/passwd").ok, false);
    assert.equal(checkUpstreamUrlSyntax("gopher://example.com").ok, false);
    assert.equal(checkUpstreamUrlSyntax("https://user:pass@example.com").ok, false);
  });

  it("rejects cloud metadata hosts even when allowPrivate is set", () => {
    assert.equal(checkUpstreamUrlSyntax("http://169.254.169.254/latest/meta-data/", { allowPrivate: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://metadata.google.internal/").ok, false);
  });

  it("rejects loopback/private literal IPs unless explicitly allowed", () => {
    assert.equal(checkUpstreamUrlSyntax("http://127.0.0.1:8080").ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://127.0.0.1:8080", { allowPrivate: true }).ok, true);
  });

  it("resolves DNS and rejects hostnames pointing at private space", async () => {
    const result = await checkUpstreamUrl("http://localhost:3000/v1");
    assert.equal(result.ok, false);
    assert.match(result.reason || "", /private|loopback/i);
  });

  it("accepts a normal public URL", async () => {
    const result = await checkUpstreamUrl("https://api.openai.com/v1/models");
    assert.equal(result.ok, true, result.reason);
  });
});

describe("SSRF Phase 4: always-blocked ranges and unusual encodings", () => {
  it("blocks link-local/metadata even when allowPrivate is true (local-AI flag)", () => {
    for (const ip of ["169.254.170.2", "169.254.169.254", "100.100.100.200", "192.0.0.192"]) {
      const r = checkUpstreamUrlSyntax(`http://${ip}/`, { allowPrivate: true, allowHttp: true });
      assert.equal(r.ok, false, `${ip} must stay blocked with allowPrivate`);
      assert.equal(r.ok || /metadata|link-local|IETF/.test(r.reason || ""), true);
    }
  });

  it("blocks IPv6 link-local and multicast even with allowPrivate", () => {
    for (const ip of ["[fe80::1]", "[ff02::1]", "[fd00:ec2::254]"]) {
      const r = checkUpstreamUrlSyntax(`http://${ip}/`, { allowPrivate: true, allowHttp: true });
      assert.equal(r.ok, false, `${ip} must stay blocked with allowPrivate`);
    }
  });

  it("blocks CGNAT range (cloud metadata neighbours)", () => {
    assert.equal(checkUpstreamUrlSyntax("http://100.64.0.1/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://100.100.100.200/", { allowPrivate: true, allowHttp: true }).ok, false);
  });

  it("normalises unusual IPv4 encodings to dotted-quad before classification", () => {
    for (const url of [
      "http://2130706433/", // decimal -> 127.0.0.1
      "http://0x7f000001/", // hex -> 127.0.0.1
      "http://0177.0.0.1/", // octal -> 127.0.0.1
      "http://0x7f.1/" // mixed -> 127.0.0.1
    ]) {
      const r = checkUpstreamUrlSyntax(url, { allowHttp: true });
      assert.equal(r.ok, false, `${url} should normalise to loopback and be refused`);
      assert.match(r.reason || "", /loopback/);
    }
  });

  it("unwraps IPv4-mapped IPv6 (dotted and hex forms)", () => {
    // Dotted form
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:169.254.169.254]/", { allowPrivate: true, allowHttp: true }).ok, false);
    // Hex form ::ffff:a9fe:a9fe == 169.254.169.254
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:a9fe:a9fe]/", { allowPrivate: true, allowHttp: true }).ok, false);
    // Loopback mapped needs the private flag
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:127.0.0.1]/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:7f00:1]/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:127.0.0.1]/", { allowPrivate: true, allowHttp: true }).ok, true);
  });

  it("resolveAndValidateHost validates every resolved address", async () => {
    const blocked = await resolveAndValidateHost("evil.example", { allowPrivate: false }, async () => [
      "93.184.216.34",
      "127.0.0.1"
    ]);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.reason, /127\.0\.0\.1/);

    const ok = await resolveAndValidateHost("good.example", { allowPrivate: false }, async () => ["93.184.216.34"]);
    assert.equal(ok.ok, true);
  });

  it("rejects local-sounding hostnames before any DNS lookup", async () => {
    for (const host of ["localhost", "foo.localhost", "printer.local", "db.internal", "metadata.google.internal"]) {
      const r = await resolveAndValidateHost(host, { allowPrivate: true }, async () => {
        throw new Error("resolver must not be consulted for local names");
      });
      assert.equal(r.ok, false, host);
    }
  });
});

describe("SSRF IPv6 transition forms (byte-level classification)", () => {
  const LOOPBACK_FORMS = [
    "::127.0.0.1", // IPv4-compatible, dotted
    "::7f00:1", // IPv4-compatible, hex
    "0:0:0:0:0:0:7f00:1", // IPv4-compatible, expanded
    "::ffff:127.0.0.1", // IPv4-mapped, dotted
    "::ffff:7f00:1", // IPv4-mapped, hex
    "0:0:0:0:0:ffff:7f00:1", // IPv4-mapped, expanded
    "::ffff:0:127.0.0.1", // IPv4-translated
    "::ffff:0:0:0:127.0.0.1", // translated spelling with extra zero groups
    "64:ff9b::7f00:1", // NAT64 well-known prefix
    "64:ff9b::127.0.0.1", // NAT64, dotted tail
    "64:ff9b:1:7f00:1::", // NAT64 local-use /48, IPv4 in bits 48..79
    "2002:7f00:1::1" // 6to4 embedding 127.0.0.1
  ];

  it("rejects every IPv4-compatible/mapped/translated/NAT64 spelling of loopback", () => {
    for (const ip of LOOPBACK_FORMS) {
      assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
      assert.equal(classifyAddress(ip, { allowPrivate: false }).ok, false, `${ip} must be refused`);
      const r = checkUpstreamUrlSyntax(`http://[${ip}]/`, { allowPrivate: false, allowHttp: true });
      assert.equal(r.ok, false, `${ip} URL must be refused`);
    }
  });

  it("rejects transition spellings of private RFC1918 space", () => {
    for (const ip of ["::10.0.0.1", "::a00:1", "::ffff:10.0.0.1", "::ffff:c0a8:1", "64:ff9b::a00:1", "2002:a00:1::"]) {
      assert.equal(isPrivateAddress(ip), true, ip);
      assert.equal(checkUpstreamUrlSyntax(`http://[${ip}]/`, { allowHttp: true }).ok, false, ip);
    }
  });

  it("ALWAYS rejects transition spellings of metadata/link-local, even with allowPrivate", () => {
    for (const ip of [
      "::169.254.169.254",
      "::a9fe:a9fe",
      "::ffff:169.254.169.254",
      "::ffff:0:a9fe:a9fe",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::169.254.169.254",
      "64:ff9b:1:a9fe:a9fe::",
      "2002:a9fe:a9fe::1"
    ]) {
      assert.equal(classifyAddress(ip, { allowPrivate: true }).ok, false, `${ip} with allowPrivate`);
      assert.equal(checkUpstreamUrlSyntax(`http://[${ip}]/latest/meta-data/`, { allowPrivate: true, allowHttp: true }).ok, false, ip);
    }
  });

  it("still allows legitimate private transition forms only under allowPrivate (local-AI)", () => {
    // Mapped loopback with the explicit local-integrations flag (existing contract).
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:127.0.0.1]/", { allowPrivate: true, allowHttp: true }).ok, true);
    assert.equal(classifyAddress("::127.0.0.1", { allowPrivate: true }).ok, true);
    // …but metadata stays blocked (asserted above).
  });

  it("allows public IPv4, public IPv6, and public embedded forms", () => {
    for (const ip of ["8.8.8.8", "2001:4860:4860::8888", "::ffff:8.8.8.8", "::808:808", "64:ff9b::808:808", "2002:808:808::1"]) {
      assert.equal(classifyAddress(ip, { allowPrivate: false }).ok, true, ip);
      assert.equal(isPrivateAddress(ip), false, ip);
    }
    assert.equal(checkUpstreamUrlSyntax("https://[2001:4860:4860::8888]/", { allowPrivate: false }).ok, true);
  });

  it("rejects native non-global/reserved IPv6 forms", () => {
    for (const ip of ["::", "::1", "fe80::1", "fec0::1", "fd00:ec2::254", "ff02::1", "2001:db8::1", "2001::1", "100::1", "5f00::1"]) {
      assert.equal(classifyAddress(ip, { allowPrivate: false }).ok, false, ip);
      assert.equal(classifyAddress(ip, { allowPrivate: true }).ok, false, `${ip} must stay blocked even with allowPrivate`);
    }
    // fe80 with allowPrivate is link-local: always blocked (asserted in loop above via fe80::1).
  });

  it("parses all notations to identical canonical bytes", () => {
    const a = parseIpv6ToBytes("::ffff:127.0.0.1");
    const b = parseIpv6ToBytes("0:0:0:0:0:FFFF:7F00:1");
    const c = parseIpv6ToBytes("[::ffff:7f00:1]");
    assert.ok(a && b && c);
    assert.deepEqual(Array.from(a!), Array.from(b!));
    assert.deepEqual(Array.from(a!), Array.from(c!));
    assert.equal(extractEmbeddedIpv4("::ffff:127.0.0.1")?.kind, "ipv4-mapped");
    assert.equal(extractEmbeddedIpv4("::127.0.0.1")?.kind, "ipv4-compatible");
    assert.equal(extractEmbeddedIpv4("64:ff9b::a9fe:a9fe")?.ip, "169.254.169.254");
    assert.equal(extractEmbeddedIpv4("2001:4860:4860::8888"), null);
  });

  it("rejects malformed IPv6 literals (fail closed)", () => {
    for (const ip of ["::ffff:zzzz", "1::2::3", "12345::1", "fe80::1%eth0", "::ffff:999.1.1.1", "1:2:3:4:5:6:7:8:9", ":::1", "gggg::1"]) {
      assert.equal(parseIpv6ToBytes(ip), null, ip);
      assert.equal(classifyAddress(ip, { allowPrivate: false }).ok, false, ip);
    }
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:zzzz]/", { allowHttp: true }).ok, false);
  });

  it("resolveAndValidateHost fails closed on mixed DNS answers containing transition forms", async () => {
    const mixed = await resolveAndValidateHost("sneaky.example", { allowPrivate: false }, async () => [
      "93.184.216.34",
      "::169.254.169.254"
    ]);
    assert.equal(mixed.ok, false);
    const onlyTransit = await resolveAndValidateHost("sneaky2.example", { allowPrivate: false }, async () => ["::ffff:7f00:1"]);
    assert.equal(onlyTransit.ok, false);
    const literal = await resolveAndValidateHost("::169.254.169.254", { allowPrivate: true });
    assert.equal(literal.ok, false);
  });
});
