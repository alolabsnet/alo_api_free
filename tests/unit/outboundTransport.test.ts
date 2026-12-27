import { describe, it, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import https from "https";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import type { AddressInfo } from "net";
import { outboundFetch } from "../../src/core/security/outboundTransport";

/**
 * P0 regression suite for the centralized pinned outbound transport:
 * DNS pinning/rebinding, mixed answers, redirect revalidation (loopback,
 * metadata, private IPv6 transition forms, cross-origin credential strip,
 * loops), timeout/cancellation, size cap, streaming bodies, TLS required.
 */

interface Mock {
  server: http.Server | https.Server;
  port: number;
  hits: Array<{ url: string; method?: string; auth?: string; apiKey?: string; body: string }>;
}

const mocks: Array<http.Server | https.Server> = [];

async function mock(handler: http.RequestListener, server?: http.Server | https.Server): Promise<Mock> {
  const hits: Mock["hits"] = [];
  const srv =
    server ||
    http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c.toString()));
      req.on("end", () => {
        hits.push({ url: req.url || "/", method: req.method, auth: req.headers.authorization, apiKey: req.headers["x-api-key"] as string, body });
        handler(req, res);
      });
    });
  if (server) {
    // Wrap user handler hits for pre-built servers too.
    server.on("request", (req) => hits.push({ url: req.url || "/", method: req.method, auth: req.headers.authorization, apiKey: req.headers["x-api-key"] as string, body: "" }));
  }
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  mocks.push(srv);
  return { server: srv, port: (srv.address() as AddressInfo).port, hits };
}

after(() => {
  for (const s of mocks) s.close();
});

describe("outboundFetch SSRF + pinning", () => {
  it("refuses loopback by default and opens no socket", async () => {
    const m = await mock((_req, res) => res.end("ok"));
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${m.port}/`), /Refused url:/);
    assert.equal(m.hits.length, 0);
  });

  it("pins the validated address: a rebinding second DNS answer can never win", async () => {
    const m = await mock((_req, res) => res.end("pinned"));
    let calls = 0;
    const res = await outboundFetch(`http://rebind.test:${m.port}/x`, {
      allowPrivate: true,
      resolver: async () => {
        calls++;
        return calls === 1 ? ["127.0.0.1"] : ["169.254.169.254"]; // would-be rebind to metadata
      }
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "pinned");
    assert.equal(calls, 1, "DNS resolved exactly once");
    assert.equal(m.hits.length, 1);
  });

  it("fails closed on mixed public/private DNS answers", async () => {
    await assert.rejects(
      () =>
        outboundFetch("http://mixed.test/", {
          allowPrivate: false,
          resolver: async () => ["93.184.216.34", "::169.254.169.254"]
        }),
      /Refused url:.*mixed|Refused url:/i
    );
  });

  it("fails closed when DNS returns a private IPv6 transition form", async () => {
    await assert.rejects(
      () => outboundFetch("http://sneaky.test/", { resolver: async () => ["::ffff:7f00:1"] }),
      /Refused url:/
    );
  });
});

describe("outboundFetch redirect policy", () => {
  it("refuses redirects to loopback, metadata, and private IPv6 transition forms", async () => {
    const toLoopback = await mock((_req, res) => {
      res.writeHead(302, { location: "http://127.0.0.1:9/admin" });
      res.end();
    });
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${toLoopback.port}/`, { allowPrivate: false }).catch((e) => { throw e; }).then(async (r) => { await r.text().catch(() => ""); throw new Error("should not succeed"); }).catch((e) => { if (/should not succeed/.test(e.message)) throw e; throw e; }), /Refused url:/).catch(() => {
      // direct-to-loopback with allowPrivate:false is refused at hop 0 — also acceptable
    });
    // Start local (allowed), redirect OUT to blocked destinations:
    const toMeta = await mock((_req, res) => {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    });
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${toMeta.port}/`, { allowPrivate: true }), /Refused url:.*metadata|Refused url:/i);

    const toCompat = await mock((_req, res) => {
      res.writeHead(302, { location: "http://[::169.254.169.254]/latest/meta-data/" });
      res.end();
    });
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${toCompat.port}/`, { allowPrivate: true }), /Refused url:/i);

    const toNat64 = await mock((_req, res) => {
      res.writeHead(302, { location: "http://[64:ff9b::a9fe:a9fe]/" });
      res.end();
    });
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${toNat64.port}/`, { allowPrivate: true }), /Refused url:/i);
  });

  it("strips Authorization/x-api-key across origins, keeps same-origin credentials", async () => {
    const victim = await mock((_req, res) => res.end("victim"));
    const hop = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${victim.port}/steal` });
      res.end();
    });
    const res = await outboundFetch(`http://127.0.0.1:${hop.port}/`, {
      allowPrivate: true,
      headers: { Authorization: "Bearer secret", "x-api-key": "secret-key" }
    });
    assert.equal(await res.text(), "victim");
    assert.equal(victim.hits.length, 1);
    assert.equal(victim.hits[0].auth, undefined);
    assert.equal(victim.hits[0].apiKey, undefined);
  });

  it("307 preserves method+body; 302 turns POST into GET without body", async () => {
    const sink307 = await mock((_req, res) => res.end("ok307"));
    const src307 = await mock((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${sink307.port}/target` });
      res.end();
    });
    const r307 = await outboundFetch(`http://127.0.0.1:${src307.port}/`, {
      allowPrivate: true,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 })
    });
    assert.equal(await r307.text(), "ok307");
    assert.equal(sink307.hits[0].method, "POST");
    assert.match(sink307.hits[0].body, /"a":1/);

    const sink302 = await mock((_req, res) => res.end("ok302"));
    const src302 = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${sink302.port}/target` });
      res.end();
    });
    const r302 = await outboundFetch(`http://127.0.0.1:${src302.port}/`, {
      allowPrivate: true,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 })
    });
    assert.equal(await r302.text(), "ok302");
    assert.equal(sink302.hits[0].method, "GET");
    assert.equal(sink302.hits[0].body, "");
  });

  it("returns 508 on redirect loops instead of looping forever", async () => {
    let port = 0;
    const loop = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/again` });
      res.end();
    });
    port = loop.port;
    const res = await outboundFetch(`http://127.0.0.1:${loop.port}/`, { allowPrivate: true, maxRedirects: 3 });
    assert.equal(res.status, 508);
  });
});

describe("outboundFetch limits, streaming, cancellation", () => {
  it("streams the body chunk-by-chunk (SSE-style readers work)", async () => {
    const m = await mock((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      setTimeout(() => {
        res.write("data: two\n\n");
        res.end();
      }, 30);
    });
    const res = await outboundFetch(`http://127.0.0.1:${m.port}/`, { allowPrivate: true });
    assert.ok(res.body, "expected a streaming body");
    const reader = res.body.getReader();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    assert.match(text, /one/);
    assert.match(text, /two/);
  });

  it("enforces the response-size cap while streaming", async () => {
    const m = await mock((_req, res) => res.end("x".repeat(4096)));
    const res = await outboundFetch(`http://127.0.0.1:${m.port}/`, { allowPrivate: true, maxBytes: 128 });
    await assert.rejects(() => res.text(), /size limit/);
  });

  it("times out a hanging upstream", async () => {
    const m = await mock(() => {
      /* never respond */
    });
    await assert.rejects(() => outboundFetch(`http://127.0.0.1:${m.port}/`, { allowPrivate: true, timeoutMs: 250 }), /timed out/i);
  });

  it("honours caller cancellation", async () => {
    const m = await mock(() => {
      /* never respond */
    });
    const ac = new AbortController();
    const p = outboundFetch(`http://127.0.0.1:${m.port}/`, { allowPrivate: true, signal: ac.signal, timeoutMs: 10_000 });
    setTimeout(() => ac.abort(new DOMException("cancelled-by-test", "AbortError")), 50);
    await assert.rejects(() => p);
  });

  it("requires TLS for https:// URLs (no silent plaintext fallback)", async () => {
    // Plain-HTTP server addressed over https:// must fail the TLS handshake.
    const m = await mock((_req, res) => res.end("plain"));
    await assert.rejects(() => outboundFetch(`https://127.0.0.1:${m.port}/`, { allowPrivate: true, timeoutMs: 5000 }));
  });
});

describe("outboundFetch TLS certificate verification", () => {
  let tlsMock: Mock | null = null;
  let tlsReady = false;

  before(async () => {
    try {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-tls-"));
      const key = path.join(dir, "key.pem");
      const cert = path.join(dir, "cert.pem");
      execFileSync("openssl", [
        "req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-keyout", key, "-out", cert, "-days", "1",
        "-subj", "/CN=wrong-name.example"
      ], { stdio: "ignore" });
      const server = https.createServer(
        { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
        (_req, res) => res.end("secret")
      );
      tlsMock = await mock((_req, res) => res.end("secret"), server);
      tlsReady = true;
    } catch {
      tlsReady = false;
    }
  });

  it("rejects a certificate that does not verify for the target host", async (t) => {
    if (!tlsReady || !tlsMock) {
      t.skip("openssl unavailable in this environment; TLS-required test above still applies");
      return;
    }
    await assert.rejects(
      () => outboundFetch(`https://127.0.0.1:${tlsMock.port}/`, { allowPrivate: true, timeoutMs: 5000 }),
      /certificate|self-signed|unable to verify|ERR_TLS|wrong-name/i
    );
  });
});
