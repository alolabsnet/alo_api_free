# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Outbound Fetch Proxy Bypass | `src/core/security/safeFetch.ts` | 115 | Outbound requests passed the original hostname to Node's HTTP client with only a custom DNS lookup hook. When an environment proxy was enabled, the HTTP client could route requests through the proxy instead of connecting to the validated IP address, weakening DNS-rebinding protection and failing local pinning checks. | High | Fixed | Updated outbound requests to connect directly to the validated pinned IP address with connection pooling disabled, while keeping the `Host` header and TLS `servername` intact for virtual hosting and certificate verification. |
| Vulnerable Production Packages | `package.json` | 35 | Five direct packages (`express`, `mammoth`, `multer`, `papaparse`, `vite`) and multiple transitive dependencies carried published security advisories, including two critical issues (`proxy-addr`, `vite`). | High | Fixed | Upgraded the direct packages with non-breaking updates, added targeted overrides for transitive packages, and refreshed `package-lock.json` to match installed packages—clearing both critical issues and reducing production advisories from 38 to 9. |
| Remaining HTML Parser Chain | `security/audit-exceptions.json` | 1 | Nine advisory entries remain inside the `cheerio@1.2.0` HTML parser dependency chain (`css-what`, `domutils`, `parse5`, and their parents). Their upstream patches are ESM-only and break the CommonJS server bundle; the only suggested npm fix downgrades `cheerio` to `0.22.0`. | Medium | Needs Follow-Up | Documented each remaining entry with owner, exposure, mitigations (size caps, timeouts, plain-text output, session-gated search routes), and a review expiry date of `2027-03-24`, enforced by the automated advisory gate. |
| Duplicate Legacy Modules | `src/components/gateway/` | 1 | Leftover modules from an earlier branch sat alongside the active console and duplicated security helpers, causing 80 TypeScript check errors and risking confusion over which security code was authoritative. | Low | Fixed | Confirmed zero active imports, removed the unreferenced legacy files, and verified full strict TypeScript checks pass with zero errors. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Credential Storage | `server.ts`, `src/core/security/credentialVault.ts` | Provider API keys are encrypted at rest on the server, never returned in plaintext from `/api/credentials`, and resolved server-side without requiring the browser to hold or resend them. |
| Legacy Browser Storage Cleanup | `src/lib/storageMigration.ts` | Legacy provider keys are stripped from browser storage and purged only after migration succeeds. |
| Secret Redaction | `src/core/security/redact.ts` | Log entries, route errors, and fatal crash records redact bearer tokens and API key patterns before output. |
| Access Control & CORS | `server.ts`, `src/core/gateway/gatewayRouter.ts` | Management routes require an admin token or signed `HttpOnly` `SameSite=Strict` session cookie; `/v1` API routes require a valid ALO key; cross-origin access is restricted to `/v1` and closed on `/api`. |
| URL & Redirect Validation | `src/core/security/ssrf.ts`, `src/core/security/safeFetch.ts` | Blocks loopback/private targets by default, always blocks cloud metadata and link-local addresses (including non-standard IP encodings and mapped IPv6), re-validates every redirect hop, caps loops, and strips auth headers on cross-origin redirects. |
| Browser Content Policy | `src/core/security/csp.ts` | Serves a strict production content security policy with `connect-src 'self'`, no script `unsafe-inline`, and no `unsafe-eval`. |
| Async Errors & Shutdown | `src/core/utils/asyncRoute.ts`, `src/core/utils/processLifecycle.ts` | Catches rejected promises in async route handlers, hides stack traces in production responses, logs redacted fatal errors, and drains connections cleanly on shutdown signals. |
| Advisory Gate | `scripts/audit-gate.mjs` | Fails checks if any critical or high production advisory lacks an unexpired documented exception, or if any exception expires. |

## PoC Verification

### Outbound Fetch Proxy Bypass of DNS Pinning

#### Summary
| Field | Value |
|---|---|
| Issue Type | DNS-rebinding protection bypass via environment proxy |
| Impact | High |
| Affected File | `src/core/security/safeFetch.ts:115` |
| Test Scenario | Call `safeFetch("http://rebind.test:<port>/x", { allowPrivate: true, resolver })` with `NODE_USE_ENV_PROXY=1` and `HTTP_PROXY` active, returning `127.0.0.1` on the first lookup and a different private address (`10.0.0.99`) on any subsequent lookup. |

#### How It Was Fixed
Instead of passing the hostname to Node's HTTP client and relying only on a custom `lookup` function (which environment proxy handling can bypass), `requestOnce` now extracts the first validated IP address from `resolveAndValidateHost`, connects directly to that IP with `agent: false`, sets the `Host` header to `target.host` if not already supplied, and passes the original hostname as TLS `servername` for HTTPS certificate verification.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `safeFetch` receives `http://rebind.test:<port>/x` | Calls `requestOnce` with the parsed URL |
| 2 | `checkUpstreamUrlSyntax` and `resolveAndValidateHost` (`src/core/security/safeFetch.ts:87-102`) run once | Resolves `rebind.test` to `["127.0.0.1"]` and validates it |
| 3 | `lib.request(reqOptions)` (`src/core/security/safeFetch.ts:125-146`) dials `hostname: "127.0.0.1"`, `agent: false`, `headers: { host: "rebind.test:<port>" }` | Bypasses the environment proxy and hits the pinned validated IP directly |
| 4 | Test checks `resolverCalls === 1` and response body | Returns `200` from the mock server; resolver was never called a second time |

#### Conclusion
**Fix Verified** - Automated tests (`tests/unit/safeFetch.test.ts`, 15/15 passing) confirm outbound requests dial only the validated pinned IP address once per hop, even when `NODE_USE_ENV_PROXY=1` and `HTTP_PROXY` are enabled.

### Production Dependency Lockfile Drift & Critical Advisories

#### Summary
| Field | Value |
|---|---|
| Issue Type | Vulnerable production dependencies (`proxy-addr`, `vite`, `body-parser`, `mammoth`, `multer`, `papaparse`, and transitive packages) |
| Impact | High |
| Affected File | `package.json`, `package-lock.json` |
| Test Scenario | Run `node scripts/audit-gate.mjs` and `npx tsx --test tests/unit/auditGate.test.ts` against the live audit output. |

#### How It Was Fixed
Upgraded the affected direct dependencies to patched minor/patch releases, added scoped overrides for transitive advisories, regenerated `package-lock.json` with `npm install --package-lock-only` so audit reports reflect installed versions, and recorded time-boxed exceptions in `security/audit-exceptions.json` only for the remaining ESM-incompatible `cheerio@1.2.0` parser chain.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `npm audit --omit=dev --json` evaluates the updated `package-lock.json` | Reports `critical=0, high=8, moderate=1, low=0` (down from `critical=2, high=24, moderate=12`) |
| 2 | `scripts/audit-gate.mjs` validates every advisory against `security/audit-exceptions.json` | All 8 remaining high chain entries match unexpired exceptions expiring `2027-03-24` |
| 3 | Full unit and integration suites run against the rebuilt bundle | `npm run lint` passes (0 errors), `npm run test:unit` passes (132/132), `npm run test:integration` passes (76/76) |

#### Conclusion
**Fix Verified** - Both critical production advisories are eliminated, non-`cheerio` high advisories are patched, and the remaining `cheerio` chain is explicitly tracked by the automated advisory gate until `2027-03-24`.
