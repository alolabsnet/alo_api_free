# Security remediation report

Date: **2026-12-27**
Branch: `arena/fe821a94-alo-ai` (from `main @ 1729a094`)
Directive: Master Engineering Directive — independent verification first,
then remediation without breaking production functionality. No commits,
pushes or deploys were made (per directive).

Baseline evidence: `SECURITY_BASELINE_REPORT.md`.
Companion documents: `SECURITY_TEST_EVIDENCE.md`, `OUTBOUND_HTTP_POLICY.md`,
`SANDBOX_SECURITY_POLICY.md`, `SECURITY_ENDPOINT_MATRIX.md`,
`SECURITY_KNOWN_LIMITATIONS.md`.

## Readiness verdict

# CONDITIONALLY READY

The verified findings below are remediated and regression-tested at unit
level. This is **not** production approval: per directive, unit tests alone
never justify "verified ready for production". Conditions before production
review:

1. **Restore the build.** Re-add the three missing `src/data/*` modules
   (pre-existing breakage, §Limitations 1) so `npm run lint`, `npm run
   build` and the integration suite can run; then execute the integration
   suite green on staging, including the new CORS assertions.
2. **Production env review.** Set `CORS_ALLOWED_ORIGINS` explicitly
   (production wildcard is now rejected; unconfigured = CORS disabled for
   browsers) and confirm `ALO_ADMIN_TOKEN`, `ALO_GATEWAY_SECRET`/key file,
   and `TRUST_PROXY` are set correctly on the host.
3. **Sandbox host check.** Confirm the `isolation` field reports
   `unshare+node-permission` on the production host; if it reports
   `node-permission`, accept the documented network caveat or restrict the
   host network namespace.
4. **Live staging smoke.** Exercise `/v1` chat/messages/embeddings, console
   chat, and one local-provider (Ollama) path against real upstreams on
   staging. All current evidence is mocked/loopback.
5. **Dependency triage.** 8 high npm advisories remain (no upgrades made,
   per directive). Owner to triage via the CI audit gate.

## Findings and dispositions

### F-01 (HIGH) — IPv6 transition-form SSRF bypass · FIXED (tested)

Pre-fix, `classifyAddress` approved `::127.0.0.1`, `::169.254.169.254`,
`::10.0.0.1`, `::192.168.0.1`, `64:ff9b::a9fe:a9fe` and
`::ffff:0:0:0:127.0.0.1` with private targets disallowed (reproduced at
baseline). `src/core/security/ssrf.ts` was rewritten with strict byte-level
parsers: embedded-IPv4 classification for IPv4-compatible, IPv4-mapped,
IPv4-translated, NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4 and ISATAP.
Metadata remains blocked even under `allowPrivate`. Exported API preserved.
Evidence: `ssrf.test.ts` + `safeFetch.test.ts`, 42/42. Policy:
`OUTBOUND_HTTP_POLICY.md`.

### F-02 (HIGH) — DNS rebinding via validate-then-fetch in gateway · FIXED (tested)

Gateway dispatch validated URLs then called global `fetch()` (re-resolution,
auto-redirects, no body caps). All gateway and console outbound paths now use
the pinned transports: `gatewayEngine.ts`, `gatewayRouter.ts`,
`systemUpgradeEndpoints.ts`, `server.ts` console/fixed-host calls,
`resilience.ts`, search providers, and the `ai_think` tool. `outboundFetch`
resolves once per hop, dials the validated IP directly (SNI/Host preserved,
TLS verification always on), re-validates redirects manually with credential
stripping, caps size/time and streams bodies. Central policy in
`securityPolicy.ts` (local-AI providers + built-in sidecar defaults only may
use private addresses; explicit non-local base URLs never inherit).
Evidence: `outboundTransport.test.ts` 14/14 (incl. real TLS rejection),
rewritten `failover.test.ts` against a real mock upstream, arch guard.
Full suites: 189/189 unit.

### F-03 (HIGH/MED) — Divergent, weak code sandbox · FIXED (tested)

`code_execution_tool` previously ran shell `exec` with full env/fs
inheritance, unlike the hardened HTTP sandbox. Both now delegate to one
runner (`src/core/security/sandboxRunner.ts`): Node `--permission` scoped to
a per-run dir, `unshare -rn` where probed available, scrubbed env,
`execFile` (no shell), 10 s/512 KiB caps, cleanup, fail-closed, audit-logged,
isolation level reported. Evidence: `sandboxRunner.test.ts` 10/10 including
runtime-denial proof with a dynamically assembled `child_process` name.
Policy: `SANDBOX_SECURITY_POLICY.md`. Caveat: host-dependent network
isolation (§Limitations 3).

### F-04 (MED) — `dangerouslySetInnerHTML` fed by `chartSvg` · FIXED (removed)

The app's only raw-HTML sink rendered a `chartSvg` field no producer in the
repo ever returns. The dead pipeline (state, handlers, panel in
`DataAnalyzer.tsx`/`ChatHub.tsx`) was deleted rather than sanitized.
Verified: zero `dangerouslySetInnerHTML` under `src/`. If server-supplied
SVG/HTML is reintroduced it needs a sanitizer + tests (§Limitations 13).

### F-05 (MED) — Blind `gemini-*` model forwarding · FIXED (tested)

`resolveOfficialModelId` trusted any `gemini-*` string for the Google path.
Rewritten order: known exact id → alias to known id → exact discovered id →
safe fuzzy vs discovered (unique prefix / unique-min edit distance, ties
reject) → discovery preference → safe default `gemini-2.0-flash`. Unknown or
retired ids are never forwarded unverified. Evidence:
`modelResolution.test.ts` 10/10 (updated to the new contract).

### F-06 (MED) — Production CORS defaulted to `*` · FIXED (unit-tested; integration pending)

`CORS_ALLOWED_ORIGINS` defaulted to `*`, letting any origin call the
key-bearing `/v1` API from a browser. New `corsPolicy.ts`: production
requires an explicit validated allowlist — wildcard rejected with startup
warning, malformed entries dropped, no origin reflection, no credentials
mode; unconfigured production disables browser CORS (SDK clients unaffected).
Development keeps explicit localhost allowances. Evidence:
`corsPolicy.test.ts` 8/8. Integration assertions written but not yet
executed (build blocker, Limitations §1) — condition 1 covers this.

### F-07 (MED) — Non-transactional daily quota rollover · FIXED (tested)

`verifyAloApiKey` rolled the UTC day on an in-memory snapshot and persisted
fire-and-forget with swallowed errors; ledger increments didn't roll first,
so counters could resurrect or be wiped around midnight. Now: roll+persist
is one synchronous unit (atomic tmp/rename write, or dirty-marking inside an
active async transaction); persistence failure logs and fails closed with
503; ledger/account-outcome paths roll inside their transactions before
incrementing; candidate selection rolls accounts before eligibility.
Lifetime counters untouched. Evidence: `gatewayStore.test.ts` 18/18,
including concurrent-roll idempotence and a chmod-based fail-closed test.

### F-08 (P2) — Fragmented outbound/exec patterns · FIXED (guarded)

Server code now converges on `src/core/security/`: `ssrf.ts`,
`outboundTransport.ts`, `sandboxRunner.ts`, `securityPolicy.ts`,
`corsPolicy.ts` (+ pre-existing `safeFetch.ts`, `paths.ts`, `redact.ts`,
`auth.ts`, `csp.ts`, `credentialVault.ts`). `scripts/check-security-
architecture.mjs` (CI-wired) bans raw `fetch()` to external URLs, shell
`exec`/`execSync`/`shell:true`, and Node `--permission` flags outside the
runner. Found en route and fixed: shell `exec("npm run lint …")` in
`swarmRunner.ts` → `execFile` argv form. Remaining `execFile` uses are
allowlisted infrastructure (`which`, `nvidia-smi`, git, automation runner
with fixed allowlist). A coverage gate (`scripts/check-coverage.mjs`, CI-
wired) ratchets security-module line coverage; measured values in
`SECURITY_TEST_EVIDENCE.md`.

## Verified sound (no change needed)

- File download/content/delete via `resolveContainedPath` (realpath +
  separator-aware containment; traversal, prefix-sibling and symlink escapes
  rejected; `download_raw` → 410).
- Gateway store durability: AES-256-GCM at rest, `writeChain` transactions,
  tmp/rename 0600 writes; env-credential fallback gated by
  `ALO_ALLOW_ENV_CREDENTIALS`.
- Console/admin auth model (HMAC session cookie, fail-closed 503 without
  `ALO_ADMIN_TOKEN`), `/v1` key scoping, prefix gate over the
  system-upgrade module, CSP profiles, log redaction. See
  `SECURITY_ENDPOINT_MATRIX.md`.

## Documentation corrections

- `AUDIT-REMEDIATION.md`: superseded banner — its "VERIFIED FIXED" claims
  for sandbox/SSRF/quota/models were overstated (see F-01…F-05).
- `PHASE4_SECURITY_MATRIX.md`: F4.4/F4.5/F6.1 downgraded to partial-at-the-
  time with pointers to this report; F4.10 corrected (lint not green).
- `docs/SECURITY.md`, `README.md`: updated for pinned transport, byte-level
  IPv6 classification, transactional quota roll, shared sandbox runner, and
  production CORS allowlist.

## What was deliberately not changed

- No features or provider integrations removed (OpenAI, Anthropic, Gemini,
  DeepSeek, Groq, NVIDIA NIM, OpenRouter, custom OpenAI-compatible, Ollama,
  vLLM, local sidecars; multi-account routing, quotas, presets, chat,
  image/audio/video preserved). The only removal is the dead `chartSvg`
  sink (F-04), which had no producer.
- No production configs changed; no dependency upgrades; no DB structure
  changes (one additive optional field `ProxyPoolNode.allowPrivate`, one
  additive audit `targetType` union member).
- API contracts preserved; behaviour changes are the documented fail-closed
  ones (CORS without allowlist, quota-persist failure 503, retired Gemini
  ids falling back to default).

## Pre-existing blockers (not caused by this work)

Build/lint/integration fail on three missing `src/data/*` modules absent
from git (`.gitignore: data/`). Identical at baseline. Tracked as
Limitations §1 and readiness condition 1.

## Update — 2026-12-27 (post-merge follow-up, delivered in PR #4)

Readiness condition 1 ("Restore the build") is complete:

- `src/data/defaultSystemPrompts.ts`, `src/data/ubuntuFreeTools.ts` and
  `src/data/gatewayEcosystem.ts` were reconstructed from their consumers'
  contracts (no copies exist in git history). `.gitignore` now scopes the
  rule to root `/data/` so `src/data/**` is tracked. Cross-references were
  verified programmatically: every `binaryKey` matches a
  `UBUNTU_TOOL_BINARIES` key in `server.ts`, and every `providerSlug`
  matches a `DEFAULT_PROVIDER_URLS` entry in `gatewayEngine.ts`.
- Restoring the modules exposed a second latent bug: the browser build
  bundled server-only code (`outboundTransport`, `toolRegistry`, search
  stack) via guarded dynamic imports in `runTool.ts` and `resilience.ts`;
  Rollup hard-fails on their named Node-builtin imports, and Vite 6 does
  not prune `/* @vite-ignore */` dynamic imports at build time. Fixed by
  environment-branching `resilience.fetchWithRetry` (browser: global
  fetch; server: dynamic import of the pinned `outboundFetch`), Rollup
  `external` entries for the server-only cluster in `vite.config.ts`,
  and a documented `BROWSER_RELATIVE_FETCH_FILES` allowlist entry for
  `resilience.ts` in the architecture guard.
- Verification (2026-12-27): `npm run lint` exit 0; `npm run build`
  exit 0 (`dist/server.cjs` produced); `check:architecture` 0 violations
  (57 files); unit 201/201 (46 suites); coverage gate pass (ratchets
  unchanged); integration 79/79 (22 suites) — the first successful run.
