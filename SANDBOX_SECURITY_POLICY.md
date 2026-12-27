# Sandbox security policy

Status: **implemented and regression-tested** (unit level, in this
environment). Production host capabilities are *probed*, never assumed —
see "Isolation reporting".

## Entry points (one runner)

All user-code execution goes through the single runner in
`src/core/security/sandboxRunner.ts`:

- `POST /api/code/sandbox` (console, admin/session-gated), and
- the `code_execution_tool` agent tool (tool-run surface, admin/session-gated).

Previously the tool path ran shell `exec` with the server's full environment
and filesystem access; both paths now share identical controls. The Node
`--permission` flags exist only in `sandboxRunner.ts`; the architecture guard
fails CI if a second sandbox implementation appears elsewhere.

## Controls

Per run:

1. **Source screen (fast feedback only).** Source referencing `child_process`,
   `worker_threads`, `process.binding`, `node:vm`, or dynamic `import(` is
   rejected before execution (403 on the HTTP path). This is *not* the
   security boundary — it exists for fast, legible failures. The runtime
   controls below are authoritative (e.g. a dynamically assembled
   `"child" + "_process"` module name passes the screen and is denied by the
   permission model; a regression test proves this).
2. **Node permission model.** The child runs as
   `node --permission --allow-fs-read=<runDir> --allow-fs-write=<runDir>`
   with a 128 MiB V8 heap cap. Filesystem access outside the per-run temp
   directory (including `/etc/passwd`, parent directories, and symlinks
   escaping the run dir) is denied by the runtime.
3. **Network namespace (where available).** The runner probes `unshare -rn`
   once per process (cached). When available, the child runs in a fresh
   network namespace with no connectivity. When unavailable, execution
   proceeds under the permission model alone and the isolation level is
   reported as such (see below).
4. **Scrubbed environment.** The child receives only `PATH`, `TMPDIR`,
   `HOME` (the run dir), `NODE_ENV=production` and `ALO_SANDBOX=1`. No server
   secrets, API keys or gateway credentials are inherited. (Regression-tested:
   a run that reads `process.env` cannot observe a sentinel secret planted in
   the parent environment.)
5. **No shell.** Launch is `execFile` with an argv array; user code is passed
   as a file argument / stdin payload, never interpolated into a command line.
6. **Limits.** 10 s wall-clock (SIGKILL) default timeout, 512 KiB combined
   output cap, source cap 64 KiB on the HTTP path. Logs returned to callers
   are truncated (64 KiB) and error text redacted/sliced (8 KiB).
7. **Per-run directory.** Each run gets a fresh `os.tmpdir()` subdirectory as
   cwd and `HOME`, removed in a `finally` block whether the run passes,
   fails, times out or is denied.
8. **Fail closed.** Any runner-internal error (temp-dir creation, spawn
   failure, permission-model refusal) returns an error result; code is never
   executed unsandboxed as a fallback.
9. **Audit.** HTTP-path runs append an audit-log entry
   (`sandbox.execute`, isolation level, byte size, timeout/denial flags)
   via the gateway store's `appendAuditLog`; audit failures are logged, not
   silently swallowed, and do not change the run result.

## Isolation reporting

Every result carries `isolation: "unshare+node-permission" |
"node-permission"`. The HTTP response and tool output include it, and the
audit entry records it. Operators must read it rather than assume: on a host
where `unshare` is unavailable (common in restricted containers), network
access from sandboxed code is bounded only by the permission model — which
does not restrict sockets to already-loaded built-ins the same way it
restricts the filesystem. In such deployments, treat the sandbox as
*filesystem-isolated but network-capable* unless the host provides
namespaces. This environment probes `unshare -rn` as available; production
hosts must be verified separately. The policy has a documented escape hatch
used only by tests/hosts that explicitly accept the weaker mode — there is
no silent downgrade.

## What the sandbox does not promise

- It is not a micro-VM or container boundary. It shares the host kernel.
  Kernel-level escapes in Node's permission model are out of scope here;
  defence in depth rests on the permission model + namespace + scrubbed env
  + short-lived, single-purpose processes.
- Resource limits are wall-clock/output based, not CPU-accounting based; a
  runaway loop is killed at the timeout.
- TypeScript input is executed via the same Node pipeline after esbuild-class
  transpilation used by the host runtime; no type-checking is performed.
- The source screen is a denylist; novel constructs are caught by the
  runtime, not the screen. Do not weaken the runtime controls because the
  screen "usually catches it".

## Evidence

`tests/unit/sandboxRunner.test.ts` (legitimate run; `/etc/passwd` denied;
env-secret absence; runtime `child_process` denial via dynamically assembled
name; dynamic-import denial; parent-dir and symlink escapes; network drop
under `unshare`; timeout kill; output cap; tool-path parity with the HTTP
path), plus `tests/unit/sandboxContainment.test.ts`. See
`SECURITY_TEST_EVIDENCE.md`.

## Operator checklist

- Confirm `isolation` in responses/audit logs on the production host.
- If `unshare` is unavailable and network isolation is required, run the
  server process itself inside a network-restricted environment; do not
  expose the sandbox endpoints to less-trusted callers than admin.
- Keep `ALO_ADMIN_TOKEN` set in production: both sandbox entry points are
  on the admin surface (fail-closed 503 when unconfigured).
