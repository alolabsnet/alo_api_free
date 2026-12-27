# Known limitations and residual risks

Honest boundaries of the 2026-12-27 remediation. Items here are **not**
fixed, only documented or mitigated. Owners/actions are suggested where the
fix is outside this change set.

## 1. Build is broken by pre-existing missing modules (blocker for integration + deploy)

`npm run build` exits 1 and `npm run lint` exits 2 on three modules absent
from disk and git: `src/data/defaultSystemPrompts`,
`src/data/ubuntuFreeTools`, `src/data/gatewayEcosystem` (`.gitignore`
contains `data/`, which also hides `src/data/**`). This predates the security
remediation (identical at Phase 0 baseline) and was **not** silently invented
away. Consequences:

- The production bundle cannot be built or deployed from this checkout.
- The integration suite (which boots `dist/server.cjs`) cannot run,
  including the newly added CORS integration assertions in
  `tests/integration/session.test.ts` — written and reviewed, but
  **not yet executed**.
- Restoration owner: the feature owner must re-add the modules (or fix
  `.gitignore`) and re-run build + integration before any staging deploy.

> **Resolved 2026-12-27 (PR #4 follow-up).** The three modules were
> reconstructed from their consumers' contracts (`PromptTemplate` + the
> App.tsx merge logic; `UBUNTU_TOOL_BINARIES` keys in `server.ts`;
> UnifiedGatewayHub fields with `providerSlug` matched to
> `DEFAULT_PROVIDER_URLS`), and `.gitignore` now ignores only root `/data/`.
> Restoring them exposed a second latent bug: server-only transports were
> being bundled into the browser build through guarded dynamic imports in
> `runTool.ts`/`resilience.ts`. Fixed via an environment-branching
> transport in `resilience`, Rollup `external` entries in `vite.config.ts`,
> and a documented architecture-guard allowlist entry. Full pipeline now
> green: lint 0, build 0, architecture 0, unit 201/201, coverage gate pass,
> integration 79/79 (first execution of the suite).

## 2. Verification is unit-level with mocked upstreams

All remediation evidence is local unit tests, real-loopback mock servers and
one real TLS-rejection check. No live provider, no production host, no real
DNS rebinding simulation against a hostile resolver. Per the directive,
unit-green is necessary but not sufficient; readiness is therefore
CONDITIONALLY READY, not VERIFIED (see `SECURITY_REMEDIATION_REPORT.md`).

## 3. Sandbox network isolation is host-dependent

`sandboxRunner` probes `unshare -rn`; where unavailable it proceeds with the
Node permission model only and reports `isolation: "node-permission"`.
On such hosts sandboxed code retains network access to the extent the
permission model permits. The response/audit `isolation` field must be
checked on the deployed host; if network isolation is a hard requirement,
run the server in a network-restricted environment. (This sandbox
environment probes `unshare` available; production was not verified.)

## 4. `safeFetch` buffers whole bodies

The buffered transport (console custom-URL routes, Scraper) is for small
JSON/text. Its caps protect memory, but it is not a streaming large-media
path; `outboundFetch` is the streaming transport. Do not route untrusted
large downloads through `safeFetch` expecting streaming behaviour.

## 5. Failover has no overall deadline

Gateway failover tries targets × account candidates sequentially with a
per-attempt timeout (45 s), but no end-to-end deadline across the whole
sequence. Worst-case latency is bounded by candidate count × per-attempt
timeout. Acceptable today; revisit if candidate pools grow.

## 6. Prefix-gate sync risk (system-upgrade module)

`systemUpgradeEndpoints.ts` routes rely on the prefix list in `server.ts`
(`/api/git`, `/api/automations`, …) registered before the module. A future
route under a new prefix in that module would be public until the list is
updated. Mitigation: when adding routes there, extend the prefix list in
the same change (the architecture guard does not check this).

## 7. Coverage floors are ratchets, not targets

Measured line coverage for security modules ranges 22–82%
(`scripts/check-coverage.mjs`). Gates sit just below measured values to
catch regressions; they do **not** claim the modules are fully covered.
`securityPolicy.ts` (22%) and `toolRegistry.ts` (2%) are thinly exercised by
unit tests — their behaviour is covered indirectly via gateway/failover
suites and the arch guard. Raising floors requires new tests, not edits to
thresholds.

## 8. CORS integration evidence is pending (see §1)

Production CORS behaviour is unit-verified (`corsPolicy.ts`: wildcard
rejection, allowlist matching, malformed-entry dropping). The integration
assertions (preflight reflection, wildcard-config server, no-origins server)
are written but unrunnable until the build (§1) is fixed. Deployments must
set `CORS_ALLOWED_ORIGINS` explicitly in production or browser CORS is
disabled (non-browser clients unaffected) — this is intentional fail-closed
behaviour, but it is a behaviour change operators must plan for.

## 9. DNS pinning is per-request, first-resolution trust remains

Each hop resolves fresh and validates before dialing, so rebinding *between*
validation and connect is closed. A hostname that legitimately resolves to a
public IP chosen by an attacker is still reachable if policy allows the
provider/URL — the policy controls reachability classes (private/metadata),
not endpoint trustworthiness. Operator-supplied `baseUrl`s remain an
operator responsibility (admin-gated, DNS-validated at save time).

## 10. Deprecated Gemini ids fall back rather than error

`modelResolution.ts` never forwards unknown/retired `gemini-*` ids blindly;
with no discovery data it falls back to a known-safe default. API consumers
sending retired ids will silently get the default model instead of a 4xx.
This is deliberate availability behaviour, documented here because it can
mask client misconfiguration.

## 11. Registry `any` debt remains

~400 `any` usages across `src/` (105 in `server.ts`) predate this work.
Strict typecheck (`tsconfig.strict.json`) passes for the security-relevant
modules; a full strict migration of `server.ts` is out of scope and tracked
separately. Security-critical new code is typed; the guardrail is the
architecture check, not the type system, in legacy regions.

## 12. Dependency advisories

`npm audit` at baseline: 9 vulnerabilities (1 moderate, 8 high) in the
transitive graph. No dependency upgrades were made during remediation
(directive: avoid unnecessary upgrades). The CI audit gate
(`scripts/audit-gate.mjs`) remains the control; triage the 8 highs with the
dependency owner. Not verified fixed here.

## 13. Chart rendering removed, not sanitized

The dead `chartSvg` pipeline (the app's only `dangerouslySetInnerHTML`
sink) was removed rather than sanitized, because no producer of `chartSvg`
exists in the repo. If server-supplied SVG/HTML rendering is ever
reintroduced, it requires a sanitizer (e.g. DOMPurify-class) plus tests
before shipping — the architecture guard does not currently ban
`dangerouslySetInnerHTML` in components.
