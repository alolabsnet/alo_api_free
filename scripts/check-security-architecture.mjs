#!/usr/bin/env node
/**
 * Security architecture guard (P2).
 *
 * Fails CI when server-side code drifts back into the fragmented patterns
 * this remediation removed:
 *  1. Raw global `fetch(` to non-relative URLs outside the approved
 *     outbound transport. Server-side files (server.ts, src/core/**) must
 *     use outboundFetch/safeFetch from src/core/security/. Browser-only
 *     modules that call relative "/api/..." endpoints are allowlisted
 *     (they run in the browser, where outboundFetch semantics do not apply).
 *  2. Shell execution: `exec(`, `execSync(`, or `shell: true` anywhere in
 *     server.ts / src/core/**. Process launching must go through execFile
 *     with argv arrays (sandboxRunner, or the documented infrastructure
 *     exceptions below).
 *  3. A second sandbox implementation: the Node `--permission` flags may
 *     only appear in src/core/security/sandboxRunner.ts.
 *
 * Documented exceptions (reviewed 2026-12-27):
 *  - BROWSER_RELATIVE_FETCH_FILES: client-side modules fetching relative
 *    /api/* paths (runTool's browser branch, memory store/extractor,
 *    runSwarmTask). They never construct external URLs.
 *  - execFile infrastructure in server.ts (`which`, `nvidia-smi` probes)
 *    and systemUpgradeEndpoints.ts (git integration + the allowlisted
 *    automation command runner). These use argv arrays, never a shell,
 *    and "exec(" itself is still banned there.
 *
 * Usage: node scripts/check-security-architecture.mjs [rootDir]
 */
import fs from "fs";
import path from "path";

const root = path.resolve(process.argv[2] || process.cwd());

const BROWSER_RELATIVE_FETCH_FILES = new Set([
  "src/core/memory/memoryExtractor.ts",
  "src/core/memory/memoryStore.ts",
  "src/core/swarm/runSwarmTask.ts",
  "src/core/tools/runTool.ts",
  // resilience.ts is dual-environment: its server branch dynamic-imports
  // the pinned outboundFetch; only the `window` (browser) branch uses the
  // global fetch, and a browser can only ever issue same-origin requests.
  "src/core/utils/resilience.ts"
]);

const PERMISSION_FLAGS_ALLOWED_FILE = "src/core/security/sandboxRunner.ts";

function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

function stripStringsAndComments(source) {
  // Tokenize enough to blank out comments and string/template literals, so
  // pattern checks scan code only (descriptions mentioning "exec(" or
  // "--permission" in a string must not false-positive). Template ${...}
  // expressions are kept as code since they can contain real calls.
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|\$(?!\{)|[^`\\])*?(?:\$\{[^`]*?\})?(?:\\.|[^`\\])*?`|`/g,
    (match) => {
      if (match.startsWith("/") && !match.startsWith("`")) {
        return " " + "\n".repeat((match.match(/\n/g) || []).length);
      }
      if (match.startsWith("`")) {
        // Keep ${...} code, blank the literal spans, and preserve newline
        // count so violation line numbers stay accurate for the raw file.
        const replaced = match.replace(/\$\{([^}]*)\}/g, "($1)");
        const newlines = (match.match(/\n/g) || []).length;
        const keptNewlines = (replaced.match(/\n/g) || []).length;
        return replaced + "\n".repeat(Math.max(0, newlines - keptNewlines));
      }
      return '""';
    }
  );
}

const targets = [];
const serverTs = path.join(root, "server.ts");
if (fs.existsSync(serverTs)) targets.push(serverTs);
const coreDir = path.join(root, "src", "core");
if (fs.existsSync(coreDir)) targets.push(...collectFiles(coreDir));

const violations = [];
let scanned = 0;

for (const file of targets) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  const raw = fs.readFileSync(file, "utf-8");
  let source = stripStringsAndComments(raw);
  // Blank regex literals too: /exec\\s*\\(/ inside a regex must not trip
  // the exec( ban. A /.../ literal here is safe to blank — real code never
  // depends on the *contents* of a regex for these checks.
  source = source.replace(/\/(?!\s|\*|\/)((?:\\.|[^/\\\n])+?)\/[gimsuy]*/g, "/(?:)/");
  scanned++;

  const lines = source.split("\n");
  lines.forEach((line, i) => {
    const where = `${rel}:${i + 1}`;

    if (/(?<![A-Za-z0-9_$.])fetch\s*\(/.test(line)) {
      const isRelativeApi =
        /fetch\s*\(\s*["'`]\/api\//.test(line) || /fetch\s*\(\s*["'`]\/v1\//.test(line);
      if (!isRelativeApi && !BROWSER_RELATIVE_FETCH_FILES.has(rel)) {
        violations.push(`${where}: raw fetch() outside the pinned outbound transport — use outboundFetch/safeFetch (src/core/security/)`);
      }
    }

    // Ban shell-command execution forms while allowing RegExp.prototype.exec()
    // (receiver.exec(...) where the receiver is a regex) and execFile.
    const shellExecForms =
      /(?<![\w$.])exec\s*\(/.test(line) ||            // bare exec(  (promisified alias form)
      /\bexecSync\s*\(/.test(line) ||                  // execSync(
      /\b(?:cp|childProcess|child_process)\.exec\b/.test(line) || // cp.exec / child_process.exec
      /promisify\([^)]*\bexec\b/.test(line) ||         // promisify(cp.exec)
      /shell\s*:\s*true/.test(line);
    if (shellExecForms) {
      violations.push(`${where}: shell-style execution (exec/execSync/shell:true) is banned — use execFile with argv arrays via sandboxRunner or an approved infrastructure module`);
    }
  });

  if (source.includes("--permission") && rel !== PERMISSION_FLAGS_ALLOWED_FILE) {
    violations.push(`${rel}: Node --permission flags outside sandboxRunner.ts — use the shared sandbox runner, do not fork a second sandbox`);
  }
}

if (violations.length > 0) {
  console.error(`Security architecture check FAILED (${violations.length} violation(s) in ${scanned} files):`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log(`Security architecture check passed (${scanned} server-side files scanned, 0 violations).`);
