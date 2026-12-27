# ALO AI Gateway — Risk Register

Date: 2026-12-27 · Review trigger: every release + any credential-handling change.

| ID | Risk | L | I | Mitigation (implemented) | Residual |
|---|---|---|---|---|---|
| R-01 | Pool selection ≠ wire credential (rotation illusion) | was High | High | `apiKeyOverride` plumbing + mocked-upstream test asserting `Authorization: Bearer <rotated token>` | Closed (code+test) |
| R-02 | `req.on('close')` emitClose aborts every POST | was High | High | `res.on('close')` + writableEnded guard; real-socket regression test | Closed |
| R-03 | Encryption key loss → all stored credentials undecryptable | Med | High | Prod fail-fast without persistent key; all-or-nothing key rotation endpoint; CLI never prints/generated-in-place; backup guidance (key kept with backup) | Operator discipline |
| R-04 | Public catalogs leak account/config metadata | Med | Med | Minimal public shapes; leak-field regression tests; CLI `security audit` probe | Closed |
| R-05 | Silent downgrade (vision→text, tool→no-tool) | Med | High | Capability compatibility checks; `alo-vision` hard gate; media aliases never alias to chat | Closed for implemented aliases |
| R-06 | Paid fallback surprises a free-tier user | Med | High | Default OFF at policy + key level (`allowPaidModels`); production-check verifies OFF | Closed (default) |
| R-07 | Cross-tenant credential bleed | Low | Critical | Ownership + `sharedAcrossAuthorizedUsers` enforced in selection; unit tests | Closed |
| R-08 | Unsafe retry after partial execution | Low | High | No mid-stream switch; bounded attempts; idempotency left to executors' read-first shapes | Partial — tool-call side effects remain caller responsibility |
| R-09 | JSON store corruption / write contention | Low | Med | Atomic rename + fsync + `.bak`/quarantine; single-instance documented; PG migration triggers defined | Accepted for single-instance |
| R-10 | Free-tier terms change upstream (revocation, quota) | High | Med | Outcome marking + cooldowns + quota states; catalog marks live status honestly | Operational |
| R-11 | OAuth ≠ free inference (eligibility illusion) | Med | Med | Docs state eligibility is per-account; catalog never promises quota; `UNVERIFIED` classes exist | Closed (honesty) |
| R-12 | Admin brute force / bootstrap weakness | Low | High | Passcode env bootstrap (generated 18+ chars by setup), hashed verification + dummy-verify timing path, login throttling hooks | Verify throttle in staging |
| R-13 | SSRF via provider baseUrl / redirects | Med | High | DNS-rebinding checks, redirect revalidation, private-host rules with explicit local-engine allowance | Closed (tested) |
| R-14 | Secret leakage via logs/errors | Med | High | Sanitized log messages, view sanitizers, CLI never prints secrets; redaction tests | Closed |
| R-15 | Docker path bit-rot (build untested in sandbox) | Med | Med | CI builds image; local-process mode is primary supported path | Open until CI green observed on main |

Legend: L/I = likelihood/impact. "Closed" = code + automated test evidence in repo.
