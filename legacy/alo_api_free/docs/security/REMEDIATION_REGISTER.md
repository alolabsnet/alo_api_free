# Remediation Register (Directive §9)

Source findings: `docs/audit/SECURITY_FINDINGS.md` (F-01…F-22).
Status key: FIXED / ACCEPTED / OPEN with owner action where applicable.

| ID | Sev | Item | Status | Remediation / next action |
|---|---|---|---|---|
| F-01 | H | Unauthenticated console inference | FIXED (`97ed1f9`) | Admin-gated + rate-limited; regression tests in http.test.ts |
| F-02 | H | Public overview data leak | FIXED (`97ed1f9`) | Safe public payload; redaction tests |
| F-03 | H | Rate-limit truthiness no-op bug | FIXED (`97ed1f9`) | `.allowed` semantics; 429 asserted |
| F-04 | H | Ephemeral production encryption key fallback | FIXED (`97ed1f9`) | Fail-fast boot; smoke-verified |
| F-05 | H | CORS prefix-lookalike bypass | FIXED (`97ed1f9`) | Exact-match origins; lookalike test |
| F-06 | M | Missing security headers / `x-powered-by` | FIXED (`97ed1f9`) | CSP/HSTS/nosniff/DENY/etc.; header tests |
| F-07 | M | Async hangs + leaky error shapes | FIXED (`97ed1f9`) | asyncHandler + central sanitized errors + JSON 404s |
| F-08 | M | Unbounded/unsafe outbound fetches (SSRF) | FIXED (`97ed1f9`) | httpClient timeouts/DNS/redirects; module tests |
| F-09 | M | Corrupt-state overwrite (data loss) | FIXED (`97ed1f9`) | Quarantine + `.bak` + atomic fsync writes; recovery test |
| F-10 | M | Admin brute-force + timing oracle | FIXED (`97ed1f9`) | Throttles + prod claim lockout + dummy scrypt |
| F-11 | L | Unvalidated backup restore | FIXED (`97ed1f9`) | Zod-gated restore |
| F-12 | M | Non-chat models selectable for chat; no capability kinds | FIXED (`fe6b25e`) | Kind guard + media aliases/endpoints with honest 503/501 |
| F-13 | M | AgentOS lacked limits/cancellation | FIXED (`fe6b25e`) | Deadlines, cooperative cancel, bounded delegation |
| F-14 | L | Jobs stuck running after restart | FIXED (`fe6b25e`) | Bounded-attempt recovery sweep |
| F-15 | M | Single-instance JSON store / in-memory sessions | ACCEPTED | Revisit triggers + PG/Redis sketch in ARCHITECTURE_MAP; owner decision if HA required |
| F-16 | M | Workspace npm scripts execute workspace code | ACCEPTED | By-design; mitigations: admin-only, approval-gated AgentOS path, containment, audit. Owner accepts residual risk or disables Code Agent routes at proxy |
| F-17 | L | Loopback integration probes | ACCEPTED | Admin-configured only; hostname-gated; metadata blocked |
| F-18 | L | No frontend DOM tests | OPEN (PARTIAL) | jsdom harness in `tests/dom/` covers AdminAuthModal and AlertsPanel (13 tests). Dashboard, providers, models, routing, playground, streaming, responsive, a11y still uncovered. |
| F-19 | L | Docker build unverified locally | OPEN | Confirm green CI run on PR #1 / owner machine `docker build` |
| F-20 | I | Memory-only admin tokens | POSITIVE | Keep; logout invalidation tested |
| F-21 | I | CSRF surface minimal (bearer, no cookies) | POSITIVE | Keep header-auth model; revisit if cookie auth ever added |
| F-22 | L | Bounded in-state log/ledger windows (1k/5k) | ACCEPTED | Anti-amplification by design; external retention ships with F-15 migration |
| F-23 | H | `npm audit`: jsdom 26 pulled parse5 GHSA-wp8c-jm64-5g84 (DoS, high) and @types/jsdom | FIXED | Upgraded to jsdom 31.3.0 and @types/jsdom 30; `npm audit` 0 vulnerabilities. jsdom 31 needs Node ^22.22.2 or newer (sandbox Node 22.22.3). |
| F-24 | M | Alerting: gateway downtime cannot be detected in-process; webhook delivery untested live | ACCEPTED (PARTIAL) | External probe against `/health` documented in `docs/operations/ALERTING.md`; owner to provision the probe and a receiver. Not deployed. |
| F-25 | L | Specialty providers (ElevenLabs, Tavily, 9Router) verified only against loopback mock upstreams | OPEN (NOT TESTED live) | Requires owner-authorized credentials and a running 9Router. Do not claim live support until one real call per provider succeeds. |

Gate B (Security) assessment: authentication/authorization, encryption
requirements, SSRF/network controls, and public/admin separation are
**verified by tests**; findings register complete. Residuals F-15…F-19 are
documented above with owners/next actions — the gate is not claimed PASSED
while F-18 (PARTIAL: login and alerts panel covered by DOM tests) and F-19
(Docker build NOT TESTED) remain open.
