# Automated free-endpoint rotation loop — verification report

Date: 2026-12-27  
Branch: `arena/4a75b131-alo-api-free` (from `a56654ee`, `main`)  
Scope: automated free API token/credential rotation loop with agentic
health-checking for free model endpoints.

Everything below was executed in this workspace. Nothing in this report is a
production deployment, a production claim or a live-provider claim.

> **Superseded measurements.** This report records the first implementation pass.
> Two concurrency defects found in the independent review (reservation released
> before usage commit; stale committed usage on late failover) and the audit-flood
> fix, the Control Center UI and the final coverage numbers are documented in
> `docs/reports/ROTATION_ACCEPTANCE_REPORT.md`, which is the authoritative
> acceptance record.

## 1. Implemented

### Request path (always on, individually switchable)

| Capability | Behaviour |
| --- | --- |
| Normalized failure classification | Every attempt gets a `RotationReasonCode`: `auth_revoked`, `quota_exhausted`, `rate_limited`, `provider_offline`, `network_error`, `timeout`, `model_unavailable`, `invalid_request`, `blocked_upstream`, `unknown_error`. |
| Retry-After | Parsed from delta-seconds or HTTP-date, capped at 6h, used as the cooldown for 429 (jittered exponential backoff otherwise). |
| Auth vs quota separation | 401/403 → `needs_reauth`, no cooldown, never retried; 402/quota-shaped 429 → cooldown until provider reset (or ≥5 min). 404/400 → account not penalised. |
| Per-account RPM guard | 60-second sliding window; peeked during candidate selection and consumed immediately before dispatch. |
| Per-account quota reservation | In-flight token estimates added to completed usage under one synchronous check, so concurrent requests cannot overspend a known daily quota; TTL 180s and release-on-finish. |
| New rotation strategies | `health_based`, `free_first`, `quota_aware_priority` in addition to `round_robin`, `priority_failover`, `least_used`, `weighted`. |
| No keyless bypass | Keyless attempt only when the provider has no configured account; otherwise the failure is reported with its real reason. |
| Reason codes and status mapping | Attempt traces carry `reasonCode`; terminal quota/rate/cooldown → 429, revoked → 401, other failures keep 502. |

### Agentic health loop (feature-flagged, default OFF)

| Capability | Behaviour |
| --- | --- |
| Health agent | Selects due accounts (unverified/stale/degraded/cooldown-expired) and keyless local free endpoints, oldest first, bounded per tick; probes them for real; classifies; decides `keep` / `recover` / `cool_down` / `require_reauth` / `quarantine` / `recheck` with rationale + confidence; persists decisions. |
| Scheduler | Recursive unref'd timeout, jittered, single-flight, failure-tolerant, start/stop/tick admin-audited. |
| Persistence | New additive `rotation` store section: bounded events (200), endpoint health, last sweep summary. Backward compatible with legacy stores. |
| Observability | `GET /api/gateway/rotation/{status,history,endpoints,agent-report}`, plus `rotation` and derived `trustScore` in `GET /api/gateway/state`; structured `rotation.tick` log line. |
| Control | `POST /api/gateway/rotation/{tick,start,stop}` behind the existing admin guard. |

### Files

New modules (all under `src/core/gateway/`):

| File | Lines |
| --- | --- |
| `rotationPolicy.ts` | 561 |
| `accountGuard.ts` | 253 |
| `healthAgent.ts` | 642 |
| `rotationLoop.ts` | 405 |

New tests:

| File | Cases |
| --- | --- |
| `tests/unit/rotationPolicy.test.ts` | 32 |
| `tests/unit/rotationLoop.test.ts` | 14 |
| `tests/unit/rotationStore.test.ts` | 8 |
| `tests/unit/accountGuard.test.ts` | 7 |
| `tests/integration/rotationApi.test.ts` | 6 |
| **Total** | **67** |

Modified files: `src/core/gateway/gatewayEngine.ts` (+236/−…),
`src/core/gateway/gatewayStore.ts` (+455/−…), `src/core/gateway/gatewayRouter.ts`,
`src/types.ts`, `server.ts`, `.env.example`, `scripts/check-coverage.mjs`,
`README.md`, `ALO_AI_GATEWAY_AUTOMATIC_ROTATION.md`,
`ALO_AI_GATEWAY_QUOTA_ENGINE.md`, `ALO_AI_GATEWAY_CREDENTIAL_POOL.md`.

New documentation: `docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md`.

## 2. Test and build results (executed)

| Command | Result |
| --- | --- |
| `npm run lint` (`tsc --noEmit` + strict config) | **PASS** (clean) |
| `npm run check:architecture` | **PASS** — 64 server-side files, 0 violations |
| `npm run test:unit` | **PASS** — 311 tests: 307 pass, 4 todo (pre-existing), 0 fail |
| `npm run build` | **PASS** — vite build + esbuild `dist/server.cjs` (562.8 kB) |
| `npm run test:integration` | **PASS** — 93 tests, 93 pass, 0 fail |
| `npm run check:coverage` | **PASS** — all gated modules above threshold |

Coverage of the new modules (line %, from the executed unit run):

| Module | Measured | Gate (ratchet) |
| --- | --- | --- |
| `rotationPolicy.ts` | 88.7% | 80% |
| `accountGuard.ts` | 69.9% | 65% |
| `healthAgent.ts` | 47.3% | 43% |
| `rotationLoop.ts` | 89.3% | 85% |

Existing gated modules did not regress: `gatewayStore.ts` 54.7% (min 52),
`gatewayEngine.ts` 48.9% (min 38), every security module passes its ratchet.

## 3. Test evidence highlights

- **Concurrent overspend:** 10 parallel `executeGatewayChat` calls against one
  account with a 500-token daily quota recorded ≤500 tokens consumed; rejected
  requests carry `quota_exhausted` and HTTP 429; all reservations released
  afterwards.
- **Retry-After:** a 429 with `Retry-After: 2` produced a cooldown of
  2000 ms ±1s, `healthStatus: degraded`, `needsReauth: false`, a
  `rate_limited`/`cool_down` rotation event, and the account was not retried.
- **401 semantics:** `needs_reauth: true`, `cooldownUntil: undefined`, no second
  upstream call, terminal HTTP 401.
- **404 semantics:** `consecutiveErrors` stayed 0, no cooldown, health restored,
  trace carries `model_unavailable`.
- **Sweep decisions:** one probe each for success/recover, 429 with Retry-After,
  401, 503 and 404 produced the expected recover / cool-down / require-reauth /
  quarantine / restore decisions and persisted events; a second sweep did not
  re-probe the healthy or revoked accounts and advanced to the next keyless
  endpoints.
- **Scheduler:** overlapping ticks share one promise; start schedules the next
  tick; stop clears it; a stopped loop refuses an unforced tick and accepts a
  forced one; feature flag defaults to OFF in both unit and integration boot.
- **Control plane:** all six rotation routes return 401 without an admin token;
  a real (empty) sweep persists a summary; audit entries are written; autostart
  happens only with `ALO_ROTATION_LOOP_ENABLED=true`.

## 4. Live vs mock vs pending

| Integration | Status |
| --- | --- |
| Request-path classification, guards, failover | **Contract-tested live against a local mock upstream** (loopback HTTP server in the test process). |
| Health agent probe/decision pipeline | **Contract-tested with injected probes** for every decision path; the default probe uses the existing real `verifyAccountConnection` and SSRF-pinned transport. |
| Keyless endpoint probing (default implementation) | Exercised through the scheduled loop with `ALO_ROTATION_MAX_ENDPOINTS=0` and the endpoint mapping tested with an injected probe. Not exercised against a real running Ollama/vLLM in this sandbox. |
| Live third-party AI providers | **Not live-tested** — no provider credentials exist in this sandbox, and none were invented. Existing provider integrations are untouched; they will be exercised by the operators' configured accounts. |

Pending credentials: none are required to enable the loop. Real provider
accounts (existing console flow) are required for meaningful sweeps, and a
revoked account still requires an operator (or the existing OAuth flow) to
provide a new credential.

## 5. Security findings

1. **Fixed — transaction integrity defect exposed by concurrent sweeps.**
   The store's nested-transaction detection used a single global "active
   transaction" slot. A concurrent top-level mutation therefore looked
   "nested", mutated the running transaction's in-memory store, and crashed with
   `Cannot set properties of null (setting 'dirty')` when that transaction
   finished; it could also lose a commit. Replaced with
   `AsyncLocalStorage`-scoped transactions (`gatewayStore.ts`). Concurrent
   sweeps and concurrent request outcomes now serialize correctly.
2. **Fixed — keyless fallback bypassed guards.** Previously any ineligible
   account set fell back to an unauthenticated call, defeating the quota guard
   and misreporting the cause. Now only providers with no configured account may
   go keyless.
3. **Fixed — 429 ignored `Retry-After`** and quota exhaustion shared a
   seconds-scale cooldown with burst limits. A provider can now state its own
   reset rule.
4. **Preserved controls (verified by existing suite + new tests):** rotation
   routes sit behind `requireAdminOrSession`; snapshots strip encrypted secrets;
   events store redacted text only; probes go through the pinned outbound
   transport with the same private-space policy as dispatch; no credential is
   accepted from a query string.
5. **Fixed — coverage gate nondeterminism (test-integrity defect).** The gate
   chose one V8 coverage snapshot per module by function count / file order.
   Because several test processes import a module without calling it, it could
   select a lazily-parsed zero-execution snapshot and report 0% (observed for
   `securityPolicy.ts`) or under-report a well-covered new module. Selection now
   scores snapshots by executed ranges, making the gate deterministic; this is
   what raised the measured coverage of the new rotation modules to their real
   values (e.g. `rotationPolicy.ts` 88.7%, not 31.1%).
6. **Known limitation (unchanged, documented):** RPM windows and token
   reservations are in-process, so the overspend guarantee is single-node until
   a shared-coordination layer exists.

## 6. Remaining limitations

- Single-process scheduling/guards; no distributed lease or lock.
- Health is probe/outcome based; provider usage endpoints that are not exposed
  remain `unknown` and are never fabricated.
- No automatic credential reauthorization; revoked accounts are clearly marked
  and skipped.
- Keyless endpoint discovery is limited to registry providers advertising keyless
  auth with local/private defaults.
- The full agent report is in-process; after a restart only the persisted
  summary/events/endpoint health remain until the next sweep.
- No dedicated dashboard panel was added; the admin API and `state.rotation`
  expose everything a panel needs.
- This change deliberately does **not** implement the unrelated large-programme
  items from the broader directive (resource intelligence catalog, 2,000-agent
  virtual office, SMS/email departments, security command center). The rotation
  loop builds on the existing gateway modules rather than replacing them.

## 7. Staging enablement (no production change performed)

1. Back up the store and master key together:
   `node scripts/backup-gateway-data.mjs <dataDir> <backupDir>`.
2. Build and start with the flags you intend to test, e.g.:
   `ALO_ROTATION_LOOP_ENABLED=true ALO_ROTATION_LOOP_INTERVAL_MS=60000 npm start`
   (or start it at runtime with `POST /api/gateway/rotation/start`).
3. Inspect `GET /api/gateway/rotation/status` and
   `GET /api/gateway/rotation/agent-report`; then run one manual sweep and check
   that accounts/endpoints reflect real probe results.
4. Watch the structured `rotation.tick` log line and the `rotation` section of
   `GET /api/gateway/state`.
5. Rollback: stop the loop (`POST /rotation/stop` or the flag), optionally set
   the two guard flags to `false`, restore the store backup if desired. No schema
   migration exists, so an older build ignores the additive `rotation` section.

## 8. Production approval requirements

Explicit authorization is required before production use, covering:

- enabling `ALO_ROTATION_LOOP_ENABLED` and choosing an interval/probe budget that
  respects provider terms and rate limits;
- confirming with each provider that scheduled `models`-class probes are
  acceptable (they consume requests);
- accepting the single-node guard limitation or funding shared coordination;
- monitoring plan for `rotation.tick_failed` and repeated `require_reauth`
  events;
- backup/rollback rehearsal for the gateway store and master key.
