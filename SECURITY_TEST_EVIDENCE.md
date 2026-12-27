# Security test evidence

All runs 2026-12-27, Node v22.22.3 / npm 10.9.8, branch
`arena/fe821a94-alo-ai`. Baseline detail: `SECURITY_BASELINE_REPORT.md`.
**Everything below is local automation with mocked or loopback upstreams;
nothing was verified against live providers or a production host.**

## Command results

| Command | Baseline (Phase 0) | After remediation | Notes |
| --- | --- | --- | --- |
| `npm ci` | exit 0 (564 pkgs; audit: 9 vulns — 1 moderate, 8 high) | not re-run (lockfile unchanged) | |
| `npm run lint` | exit 2 (missing `src/data/*` modules) | exit 2 — **only** the same 3 pre-existing `TS2307` missing-module errors (`src/App.tsx`, `UbuntuToolsHub.tsx`, `UnifiedGatewayHub.tsx`) | No new type errors introduced; one fix made en route (audit `targetType: "sandbox"`). |
| `npx tsc --noEmit -p tsconfig.strict.json` | exit 0 (during migration) | **exit 0** | Strict config clean. |
| `npm run test:unit` | 132/132 pass, 32 suites | **189/189 pass, 43 suites, exit 0** | +57 tests; no test deleted without replacement (failover suite rewritten against a real loopback mock). |
| `npm run check:architecture` | n/a (new) | **exit 0** (56 server files, 0 violations) | Negative-tested: planted raw `fetch()` + `cp.exec()` in a scratch copy are caught (exit 1). |
| `npm run check:coverage` | n/a (new) | **exit 0** (gate green at measured ratchets) | See coverage table. Requires `npm run test:unit:coverage` first (chained in the script). |
| `npm run build` | exit 1 (missing `src/data/*`) | exit 1 — unchanged, same root cause | Pre-existing; see `SECURITY_KNOWN_LIMITATIONS.md` §1. |
| `npm run test:integration` | exit 1 (fails at build step) | not runnable (build step) | Integration assertions for CORS were added but **not executed**. |

## Regression suites for this remediation

| Suite | Tests | What it proves |
| --- | --- | --- |
| `tests/unit/ssrf.test.ts` (+ `safeFetch.test.ts`) | 42 combined | Byte-level classification: IPv4-compatible/mapped/translated, NAT64 well-known + local-use, 6to4/ISATAP embedded forms blocked when private disallowed; embedded metadata blocked even with `allowPrivate`; public embedded forms (e.g. mapped `8.8.8.8`) allowed; documentation/link-local/ULA/multicast blocked. Baseline repro confirmed these were approved pre-fix. |
| `tests/unit/outboundTransport.test.ts` | 14 | Resolve-once pinning, per-hop redirect revalidation, cross-origin credential stripping, timeout/size caps, streaming body, and **real TLS certificate rejection** against a local HTTPS server with an untrusted cert. |
| `tests/unit/failover.test.ts` (rewritten) | 4 | Real loopback mock upstream (no global-fetch stubbing): primary-500 → secondary success with a single ledger row marked `failover` and provider-reported tokens; all-down → 502; 401 → `needs_reauth`. |
| `tests/unit/sandboxRunner.test.ts` | 10 | Legit run executes; `/etc/passwd` denied by permission model; parent-env secret absent in child; runtime `child_process` denial via dynamically assembled module name (bypasses source screen, caught by runtime); dynamic `import()` denied; symlink/parent escapes denied; network dropped under `unshare -rn` (probed available here); timeout kill; output cap; `code_execution_tool` shares the boundary. |
| `tests/unit/sandboxContainment.test.ts` | existing | Path-containment behaviour retained. |
| `tests/unit/modelResolution.test.ts` | 10 | Known/alias/exact-discovered/fuzzy resolution; unknown `gemini-*` never forwarded blindly; retired ids map to discovery/default; empty-id handling. |
| `tests/unit/corsPolicy.test.ts` | 8 | Production: missing env → CORS disabled (not wildcard); `*` rejected with warning; only approved origins; malformed entries dropped. Development: localhost defaults; explicit wildcard honoured dev-only. |
| `tests/unit/gatewayStore.test.ts` (extended) | 18 | Roll persistence is durable + idempotent under concurrent verification; post-roll ledger increments count toward the new day; revocation still wins after roll; **fail-closed 503** when the store dir is made read-only (chmod injection verified — logged `EACCES` observed); provider-account roll at candidate selection; lifetime counters preserved. |
| `tests/integration/session.test.ts` (CORS block extended) | written, **not run** | Preflight reflection for approved origin; no reflection for unapproved; wildcard-config production server emits no ACAO; no-valid-origins server emits no ACAO. Blocked by missing build modules (§1 of limitations). |

## Coverage (measured 2026-12-27, `npm run check:coverage`)

Line coverage via V8 + tsx inline source maps (executed sources captured by
`scripts/coverageCaptureLoader.mjs`). Thresholds are ratchets set just below
measured values — green today, red on regression. They are floors to catch
loss, **not** claims of full coverage.

| Module | Measured | Gate |
| --- | --- | --- |
| `src/core/security/paths.ts` | 82.1% | 79% |
| `src/core/security/auth.ts` | 66.4% | 63% |
| `src/core/security/safeFetch.ts` | 66.0% | 63% |
| `src/core/models/modelResolution.ts` | 65.0% | 61% |
| `src/core/security/sandboxRunner.ts` | 57.3% | 54% |
| `src/core/gateway/gatewayStore.ts` | 55.0% | 52% |
| `src/core/security/ssrf.ts` | 53.0% | 50% |
| `src/core/security/redact.ts` | 53.2% | 50% |
| `src/core/security/corsPolicy.ts` | 70.7% | 67% |
| `src/core/security/outboundTransport.ts` | 45.9% | 43% |
| `src/core/gateway/gatewayEngine.ts` | 40.8% | 38% |
| `src/core/security/securityPolicy.ts` | 22.0% | 19% |
| `src/core/tools/toolRegistry.ts` | 2.0% | 0% (presence-only until tool-path tests grow) |

## Mocked vs live — explicit boundary

- **Mocked:** all provider HTTP (loopback mock upstream / local servers),
  DNS (loopback + literal IPs), TLS (local server, bad cert — real TLS
  handshake, self-signed fixture), sandbox host (`unshare` probed on this
  machine).
- **Not verified:** live provider APIs, production DNS/rebinding behaviour,
  production host namespace availability, deployed CORS environment values,
  PM2/Ubuntu deploy path, browser behaviour.
- No existing test was disabled or skipped to achieve green; the one suite
  rewritten (`failover.test.ts`) replaced global-fetch stubbing with a real
  transport-level mock, which is strictly stronger evidence.

## Update — 2026-12-27 (PR #4 follow-up)

The pre-existing failures recorded above (`lint` exit 2 / `build` exit 1
from the missing `src/data/*` modules) are resolved: the three modules
were reconstructed from their consumers' contracts, `.gitignore` was
scoped to root `/data/`, and a latent browser-bundling bug was fixed
(see the update in `SECURITY_REMEDIATION_REPORT.md`). Current results:
lint exit 0, build exit 0, architecture 0 violations, unit 201/201,
coverage gate pass, integration 79/79 (first successful run).
