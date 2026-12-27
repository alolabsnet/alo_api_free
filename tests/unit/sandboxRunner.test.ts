import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import { runSandboxedCode, unshareAvailable } from "../../src/core/security/sandboxRunner";

/**
 * P0 sandbox unification regressions: the shared runner must deny .env/fs
 * escapes, env inheritance, child_process loading, symlink/parent traversal,
 * (with unshare) network access, runaway processes and excessive output —
 * for BOTH /api/code/sandbox and code_execution_tool, which now share it.
 */

const SECRET = "alo-test-secret-do-not-leak";

after(() => {
  delete process.env.ALO_TEST_SECRET;
});

describe("sandboxRunner containment", () => {
  it("runs legitimate code and reports its isolation level", async () => {
    const r = await runSandboxedCode({ code: "console.log(6 * 7)" });
    assert.equal(r.success, true, r.errors);
    assert.equal(r.logs.trim(), "42");
    assert.match(r.isolation, /^node-permission/);
  });

  it("denies reading files outside the sandbox (e.g. /etc/passwd, .env-style paths)", async () => {
    const r = await runSandboxedCode({
      code: `import fs from "node:fs";
try { console.log(fs.readFileSync("/etc/passwd", "utf8").slice(0, 24)); }
catch (e) { console.log("BLOCKED:" + e.code); }`
    });
    assert.match(r.logs, /BLOCKED:ERR_ACCESS_DENIED|BLOCKED:EPERM/);
    assert.doesNotMatch(r.logs, /root:x:0:0/);
  });

  it("never inherits server environment secrets", async () => {
    process.env.ALO_TEST_SECRET = SECRET;
    const r = await runSandboxedCode({
      code: `console.log("secret=" + (process.env.ALO_TEST_SECRET || "ABSENT"));`
    });
    assert.equal(r.success, true, r.errors);
    assert.match(r.logs, /secret=ABSENT/);
    assert.doesNotMatch(r.logs, new RegExp(SECRET));
  });

  it("denies child_process loading via require (runtime-level, not just source filter)", async () => {
    const r = await runSandboxedCode({
      // Module name assembled at runtime so the source deny-list does not
      // fire — this proves the Node permission model itself blocks loading.
      code: `try { const cp = require("child" + "_process"); console.log("ALLOWED:" + cp.execSync("id").toString()); }
catch (e) { console.log("BLOCKED:" + (e.code || e.message)); }`
    });
    assert.match(r.logs, /BLOCKED:/);
    assert.doesNotMatch(r.logs, /uid=\d+/);
  });

  it("rejects dynamic import() constructs up front (fast feedback)", async () => {
    const r = await runSandboxedCode({
      code: `const m = "child" + "_process"; import(m).then(c => console.log(c.execSync("id").toString()));`
    });
    assert.equal(r.success, false);
    assert.equal(r.denied, true);
    assert.match(r.errors, /Forbidden construct: dynamic import\(\)/);
  });

  it("denies parent-directory traversal and symlink escapes", async () => {
    const r = await runSandboxedCode({
      code: `import fs from "node:fs";
try { fs.readdirSync(".."); console.log("ALLOWED:parent-listed"); }
catch (e) { console.log("BLOCKED:parent:" + e.code); }
try {
  fs.symlinkSync("/etc/passwd", "./escape-link");
  console.log("LINK:" + fs.readFileSync("./escape-link", "utf8").slice(0, 12));
} catch (e) { console.log("BLOCKED:symlink:" + e.code); }`
    });
    assert.match(r.logs, /BLOCKED:parent:/);
    assert.doesNotMatch(r.logs, /ALLOWED:parent-listed/);
    assert.doesNotMatch(r.logs, /root:x:0:0/);
  });

  it("drops network access when unshare -rn is available", async (t) => {
    if (!unshareAvailable()) {
      t.skip("unshare -rn unavailable here: node --permission alone does not block sockets (documented limitation)");
      return;
    }
    const srv = http.createServer((_req, res) => res.end("must-not-be-reached"));
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const port = (srv.address() as AddressInfo).port;
      const r = await runSandboxedCode({
        code: `try { const res = await fetch("http://127.0.0.1:${port}/"); console.log("NETOK:" + res.status); }
catch (e) { console.log("NETERR:" + (e.cause?.code || e.message)); }`
      });
      assert.match(r.logs, /NETERR:/);
      assert.doesNotMatch(r.logs, /NETOK:/);
    } finally {
      srv.close();
    }
  });

  it("kills long-running code at the timeout", async () => {
    const started = Date.now();
    const r = await runSandboxedCode({ code: "while (true) {}", timeoutMs: 800 });
    assert.equal(r.success, false);
    assert.equal(r.timedOut, true);
    assert.ok(Date.now() - started < 5000, "runner must not hang");
  });

  it("caps excessive output instead of unbounded buffering", async () => {
    const r = await runSandboxedCode({
      code: `console.log("x".repeat(2_000_000));`,
      maxOutputBytes: 64 * 1024
    });
    assert.equal(r.success, false);
    assert.ok(r.logs.length <= 64 * 1024, `logs ${r.logs.length} bytes`);
  });

  it("code_execution_tool enforces the same boundary (no weaker alternate path)", async () => {
    const { getToolRegistry } = await import("../../src/core/tools/toolRegistry");
    const registry = await getToolRegistry();
    const tool = registry["code_execution_tool"];
    assert.ok(tool, "tool registered");
    const okRun = await tool.run({ code: "console.log('tool-ok')", language: "javascript" });
    assert.match(String(okRun.output), /tool-ok/);
    assert.equal(okRun.errors, "");

    process.env.ALO_TEST_SECRET = SECRET;
    const leak = await tool.run({
      code: `console.log("env:" + (process.env.ALO_TEST_SECRET || "ABSENT"));
             try { console.log(require("fs").readFileSync("/etc/passwd", "utf8").slice(0, 12)); }
             catch (e) { console.log("BLOCKED:" + e.code); }`,
      language: "javascript"
    });
    assert.match(String(leak.output), /env:ABSENT/);
    assert.match(String(leak.output), /BLOCKED:/);
    assert.doesNotMatch(String(leak.output), new RegExp(SECRET));
    assert.doesNotMatch(String(leak.output), /root:x:0:0/);
  });
});
