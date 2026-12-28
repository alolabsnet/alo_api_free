# Automated rotation loop — acceptance & program report

Date: 2026-12-27 (UTC)
Branch: `arena/4a75b131-alo-api-free` (from `a56654e`, `main`)
Commits: `cb9aacd` (implementation, tests, UI, engineering docs) and the
docs commit that adds this report and the completion-matrix addendum.
Environment: this workspace only — **no deployment, no merge, no production
secret/database change, no live provider credential**.

Read this report as an independent review: every claim below was re-derived from
the source and from commands executed in this workspace, not from the earlier
implementation report. Where a check could not be executed it is marked
`NOT TESTED`/`BLOCKED` rather than inferred.

---

## 1. Rotation implementation review

### 1.1 What exists (verified by reading the source)

| Layer | Module | Verified behaviour |
| --- | --- | --- |
| Pure policy | `src/core/gateway/rotationPolicy.ts` (561 lines) | `classifyUpstreamOutcome`, `parseRetryAfterMs` (6 h cap), `computeBackoffMs` (exponential + bounded jitter, quota never seconds), `evaluateAccountHealth` (six actions), `computeTrustScore`, `isAccountRoutable`, `describeAccountForRotation`. Side-effect free; time/randomness injected. |
| Request guards | `src/core/gateway/accountGuard.ts` (272 lines) | 60 s sliding RPM window (`peek` vs `consume`), token reservations with TTL, kill switches default ON, live-committed-usage getter. Process-local by design. |
| Store/persistence | `src/core/gateway/gatewayStore.ts` | Additive `rotation` section (200 events, 100 endpoint rows, last sweep summary), `AsyncLocalStorage`-scoped serialized transactions, tmp+rename 0o600, `.bak` refresh, corrupt-primary recovery via last good backup, `getAccountUsageSnapshot`, guard telemetry in the public snapshot. |
| Request path | `src/core/gateway/gatewayEngine.ts` | Reason-code classification per attempt, Retry-After honoured, revoked credentials never retried, 404/400 never poison the account, RPM slot consumed immediately before dispatch, reservation held until usage commit, terminal status mapping (401/429/502). |
| Health agent | `src/core/gateway/healthAgent.ts` (644 lines) | Due-account selection (stale/unverified/degraded/cooldown-expired, bounded, oldest first), keyless endpoint rotation by staleness, real probes through the SSRF-pinned outbound transport, decision application + rotation event, endpoint event only on change, bounded report kept in process. |
| Scheduler | `src/core/gateway/rotationLoop.ts` (405 lines) | Feature flag default **false**, clamped config, jittered recursive unref'd timeout, single-flight, failure containment with counters and `lastError`, idempotent start, timer-clearing stop, bounded 30-tick history. |
| Control API | `src/core/gateway/gatewayRouter.ts` | `GET /rotation/{status,history,endpoints,agent-report}`, `POST /rotation/{tick,start,stop}` behind `requireAdminOrSession`; every mutation writes an `AdminAuditLogEntry` (`rotation.sweep|loop_start|loop_stop`). |
| Console UI | `src/components/RotationControlCenter.tsx` (859 lines) + `UnifiedGatewayHub.tsx` | New **Observability → Rotation Control** panel: loop/flag state, interval, next tick, sweep counters, per-account health, effective strategy, RPM window, daily quota with in-flight reservations, cooldown countdown, re-auth state, trust score, persisted endpoint health, last sweep decisions with rationale/confidence, rotation history; start/stop/manual sweep/refresh controls. |

### 1.2 Acceptance criteria from the implementation report — re-checked

| Claim in the earlier report | Independent result |
| --- | --- |
| Reason codes cover 401/402/429/5xx/timeout/404/400 | **Confirmed** in `classifyUpstreamOutcome`; new matrix test asserts each maps to an explicit action/health/cooldown. |
| Retry-After honoured for 429, capped at 6 h | **Confirmed** by tests (`rotationPolicy` + sweep test asserts cooldown ≈ now + 120 s). |
| Concurrent requests cannot overspend a known account quota | **Confirmed after a fix** (§3.1/§3.2). A real defect existed in the failover path. |
| Revoked credentials require re-auth, never cool down | **Confirmed**; additionally the store now clears a cooldown when the decision is `require_reauth` (one actionable state). |
| Feature flag default off | **Confirmed**: unit test, integration test (`enabledByFlag === false`) and `.env.example`. |
| No secrets in rotation payloads | **Confirmed** by integration test scanning the raw response for `encryptedSecret`/`keyPreview`/`apiKey`/`plaintextKey`/`secret`. |
| Rotation state survives restart | **Confirmed** for events, endpoint health and last summary; the full agent report is in-process and resets. |
| "No UI panel yet" (previous limitation) | **Closed** — panel implemented and server-rendered test asserts its controls and telemetry. |

### 1.3 Stage status

| Stage | Status | Notes |
| --- | --- | --- |
| 1. Independent review | DONE | Source, tests, docs, persistence, authz read end-to-end. |
| 2. Security/reliability review (12 areas) | DONE | See §2/§3; two real defects fixed, three accepted limitations documented. |
| 3. Decision-path/reason-code coverage | DONE | Every reason code and all six actions asserted; see §5. |
| 4. Control Center rotation UI | DONE (mock-verified) | Server-rendered markup test; no browser DOM harness exists in this repo (see §8). |
| 5. Staging verification | **NOT TESTED / BLOCKED** | No real credentials and no authorized staging environment were supplied. Nothing here is a live-provider claim. |
| 6. Full program continuation | CONTINUES | Rotation slice complete; the rest of the master directive remains open (§8). ALO AI is **not** declared complete. |

---

## 2. Security findings

| # | Area | Verdict | Evidence / residual risk |
| --- | --- | --- | --- |
| S1 | Admin authorization on rotation routes | **PASS** | Integration: 401 unauthenticated on all six routes; 401 for an ALO API key even with `admin` scope; 200 with the admin token header; 200 with the browser session cookie. `requireAdminOrSession` uses SHA-256 + length check + `timingSafeEqual`, fails closed (503) when unconfigured in production. |
| S2 | CSRF | **PARTIAL (accepted)** | No CSRF token. The session cookie is `HttpOnly; SameSite=Strict` (integration-asserted) and cross-origin requests cannot set `x-alo-admin-token`; scripts/`/v1` use headers or API keys. Residual risk: same-site subdomain posts. Before multi-subdomain deployment add an Origin allowlist or a CSRF token. **Not weakened or bypassed by this change.** |
| S3 | Credential exposure to clients | **PASS** | Rotation status/agent-report contain only labels/providers; integration scan asserts no secret fields; snapshot mapping strips `encryptedSecret`. UI renders no `keyPreview` (markup test). |
| S4 | SSRF during probes | **PASS** | Account probes go through `verifyAccountConnection` (`isSafeUpstreamUrl` + DNS re-check `assertSafeUpstream` + `outboundFetch`); endpoint probes do the same and only consider keyless local/self-hosted registry providers. New tests assert metadata IP, `file://`, loopback and `::1` are blocked, and that a registered local endpoint works only with `allowPrivate`. |
| S5 | Audit integrity | **FIXED** | Scheduled sweeps previously wrote `account.verify` entries into the bounded (500) audit log, which could evict operator actions on a 2-minute cadence. Scheduled probes now pass `{audit:false}`; interactive admin verification still audits; sweep decisions are rotation events. Regression test compares audit-log length across a sweep. |
| S6 | Secret/PII in logs and events | **PASS** | Error text is redacted via `redactSecretsInText` before persisting `lastError`, rotation events and sweep records; scheduler failure messages are redacted. |
| S7 | Provider-terms compliance | **PASS (design)** | No CAPTCHA/payment/identity bypass, no multi-account circumvention, no paid upgrade: the agent only probes documented model-listing endpoints and cools down/asks for re-auth. Keyless attempts only when a provider has no account row. |
| S8 | Auth-failure semantics | **PASS** | 401/403 → `needs_reauth`, no retry, cooldown cleared; a later successful call clears the stale re-auth flag (FIXED, §3.3). |
| S9 | Control-plane action audit | **PASS** | Integration asserts `rotation.sweep`, `rotation.loop_start`, `rotation.loop_stop` audit entries. |

---

## 3. Concurrency & persistence findings

### 3.1 Quota-reservation release ordering (real defect — FIXED)

`runGatewayChat` released the in-flight reservation in `finally` immediately after
the upstream call, **before** `recordAccountOutcome()` persisted completed usage.
A concurrent request in that window saw neither the reservation nor the committed
tokens and could overspend the daily quota. The reservation is now held inside a
`try` that encloses the outcome write and released in its `finally`.

Regression evidence: `rotationLoop.test.ts` — "holds the estimate until completed
usage is committed, then releases it" (slow loopback upstream: reserved > 0 and
committed == 0 mid-flight; reserved == 0 and committed == 18 after).

### 3.2 Stale committed usage on late failover attempts (real defect — FIXED)

The reservation used `account.usedTokensToday` from a snapshot taken before the
target's attempt loop. Sequential failover could reserve against usage that was
already spent. `reserveAccountTokens` now accepts a `committedTokens()` getter and
the engine supplies `getAccountUsageSnapshot(id).usedTokensToday`, re-read at
reservation time. The read is rolled to the current UTC day **without writing**
(a read must not mutate), and a throwing getter fails safe to the caller value.

Regression evidence: `accountGuard.test.ts` (stale snapshot rejected, getter
re-evaluated per attempt, fail-safe on throw) and `rotationStore.test.ts`
(day roll read-only, snapshot returns `found:false` for unknown ids).

### 3.3 Health-flag lifecycle (real defect — FIXED)

`needsReauth` was set on 401/403 but never cleared by a successful call, so an
account kept out of rotation forever after the operator replaced the key. Success
now clears it; `require_reauth` clears any cooldown. Tests: "clears a stale
re-auth flag after a successful authenticated call", "reports exactly one
actionable state for a revoked credential".

### 3.4 Areas verified without change

| Area | Verdict | Evidence |
| --- | --- | --- |
| ALS transaction isolation | PASS | Per-async-context store; nested mutators join the outer transaction; write chain serializes commits; no global slot reintroduced. |
| Concurrent account mutations | PASS | All mutators serialize; candidate selection and reservations are synchronous; new getter removes the remaining stale-read path. |
| RPM sliding-window correctness | PASS | Window pruned at the 60 s boundary; `peek` never consumes; `consume` is called immediately before dispatch; candidate selection skips full accounts. Tests cover boundary, unknown limit, burst rejection. |
| Daily quota reservation + release | PASS (after 3.1/3.2) | Concurrent burst test (10 requests, 500-token account) never exceeds quota; no leaked reservations after success or rejection. |
| Duplicate scheduler prevention (in-process) | PASS | Single-flight test asserts the second caller receives the same promise and `tickCount` increments once. |
| Scheduler restart/shutdown | PASS | New lifecycle test: start → duplicate start rejected → stop clears timer/next tick → restart starts with a clean counter; timers unref'd. Failed sweep is counted, loop keeps ticking, later good tick clears `lastError` (read-only data dir test). |
| Multi-process / worker limits | **BLOCKED (documented)** | The entire JSON store is single-process; two processes sharing a data directory would duplicate probes and can clobber writes. No cross-process election or shared store exists (DB-PG remains a documented decision, not implemented). Not fixable within this slice; documented in the engineering doc and §8. |
| Persistence recovery after interrupted writes | PASS | New `rotationRecovery.test.ts`: corrupt primary is quarantined, rotation event + last sweep restored from `.bak`, next mutation writes a valid primary; both-invalid raises `GatewayStoreCorruptError` instead of inventing a store. |
| Retry behaviour & account selection | PASS | One attempt per candidate per request, no same-provider retry amplification; excluded states (inactive, re-auth, expired, cooldown, quota incl. reservations, RPM-full) are filtered before dispatch; strategy set covers pinned/least_used/priority/health/free_first/quota_aware/weighted/round-robin. |
| Scheduler report staleness | PARTIAL (accepted) | If a manual tick requests `includeNeedsReauth` while a scheduled sweep is in flight, it coalesces onto that sweep and inherits its scope. The UI disables the button while `inFlight`; an external API caller could observe the weaker scope. Documented; not a data-integrity issue. |

---

## 4. Test results (executed in this workspace)

| Command | Result |
| --- | --- |
| `npm run lint` (`tsc --noEmit` + strict config) | **PASS** (no output) |
| `npm run check:architecture` | **PASS** — 64 server-side files scanned, 0 violations |
| `npm run test:unit` | **338 tests · 334 pass · 0 fail · 4 todo** (duration ≈ 30 s) |
| `npm run build` | **PASS** — Vite build + `dist/server.cjs` 564.7 kB |
| `npm run test:integration` | **95 / 95 pass** (includes the build) |
| `npm run check:coverage` | **PASS** — all per-file gates met |
| `prettier --write` on changed TS/TSX/mjs | applied |

Rotation-specific suites (all passing):

| Suite | Tests | Notes |
| --- | --- | --- |
| `tests/unit/rotationPolicy.test.ts` | 35 | classification, Retry-After, backoff, decision matrix (every reason code), all six actions, trust/routability |
| `tests/unit/rotationLoop.test.ts` | 25 | concurrency overspend, RPM guard, failure semantics, sweep decisions, keyless endpoints, endpoint classification matrix, sweep selection boundaries, throwing probe, reservation lifecycle, scheduler failure/recovery, single-flight, start/stop/restart, audit suppression, SSRF probe targets |
| `tests/unit/rotationStore.test.ts` | 12 | persistence/back-compat, bounds, decisions, re-auth/cooldown lifecycle, UTC rollover read, snapshot telemetry |
| `tests/unit/rotationRecovery.test.ts` | 2 | corrupt-primary recovery, double-corruption refusal |
| `tests/unit/rotationUi.test.ts` | 4 | server-rendered panel: controls, strategy override, RPM/quota/reservation/cooldown/trust, no credential previews, empty state, hub wiring |
| `tests/unit/accountGuard.test.ts` | 10 | reservation admission/release/TTL, committed getter, fail-safe, RPM window, flags |
| `tests/integration/rotationApi.test.ts` | 8 | 401 sweep, defaults, manual sweep + persisted summary, start/stop, audit entries, session-cookie access + no-secret scan, ALO-key rejection, autostart |

No existing test was weakened or skipped; the previously passing suites still pass
(the todo count of 4 is unchanged and pre-existing).

---

## 5. Coverage results (line coverage, measured after the fixes)

`npm run check:coverage` (V8 executed-range snapshot selection; gates ratcheted
just below measured values):

| File | Coverage | Gate |
| --- | --- | --- |
| `rotationPolicy.ts` | **87.9 %** (342/389) | 86 |
| `rotationLoop.ts` | **90.1 %** (236/262) | 88 |
| `accountGuard.ts` | **70.0 %** (105/150) | 68 |
| `healthAgent.ts` | **59.9 %** (285/476) | 57 |
| `gatewayEngine.ts` | **73.0 %** (775/1062) | 70 |
| `gatewayStore.ts` | **53.4 %** (891/1668) | 52 |
| `securityPolicy.ts` | 26.8 % | 19 |
| security modules (`ssrf`, `outboundTransport`, `safeFetch`, `sandboxRunner`, `corsPolicy`, `paths`, `redact`, `auth`) | 26.8–82.9 % | unchanged |
| `toolRegistry.ts` | 15.5 % | 0 |

Interpretation: percentages are **not** treated as proof. Correctness evidence is
the decision matrix (§1/§3), the concurrency and recovery regressions, and the
HTTP-level auth/audit tests. The remaining uncovered lines in `healthAgent.ts`
are mostly report/summary branches and the default live-probe wrappers, which
cannot be exercised without real provider endpoints; the sweep decision logic
itself is covered through injected probes.

---

## 6. Live vs mock (explicit)

| Item | Status |
| --- | --- |
| Provider accounts / real API keys | **None supplied.** No live provider call was made. |
| Upstream used by tests | A loopback `node:http` mock (real socket, real HTTP, mock provider). |
| Keyless endpoint probes | Default paths were exercised only against loopback/blocked targets; no public free endpoint was contacted. |
| Real provider Retry-After | **NOT TESTED live** — header handling is verified against a mock 429 with `Retry-After: 2`. |
| Real quota accounting | Verified against the local store and loopback usage payloads, not live provider billing. |
| Staging environment | **Not provided / not authorized.** Stage 5 cannot be marked done. |
| Streaming under rotation | Not exercised live; existing streaming tests remain green. |
| Deployment | **Not performed** (no merge/deploy/secrets/DB changes). |

The feature flag remains **disabled by default** (`ALO_ROTATION_LOOP_ENABLED`
unset → false; integration asserts `enabledByFlag === false`).

---

## 7. Control Center status

- Location: **ALO Gateway OS → Observability → Rotation Control** (new 15th admin
  section; nav label "Rotation Control").
- Data sources: `/api/gateway/rotation/status`, `/history`, `/agent-report`,
  `/api/gateway/state` (accounts + tunnel default strategy). Nothing is
  synthesised client-side; unknown values render as `UNKNOWN`/`—`.
- Displayed: loop running/stopped, feature-flag state, in-flight indicator,
  interval, next tick countdown, sweep/failure counters, last error, tracked
  accounts/endpoints, default and effective strategy per account, health badges,
  RPM window with bar, daily quota with bar and in-flight reservations, cooldown
  countdown, re-auth indicator, trust score, last verified, persisted endpoint
  health (status/reason/latency/models/checked/detail), last sweep per-account
  decisions with action/reason/previous health/confidence/rationale/probe status
  and latency, endpoint findings, and the bounded rotation history.
- Controls (all functional, admin-guarded, audited server-side): **Run sweep
  now** (with "re-probe re-auth accounts" option), **Start loop**,
  **Stop loop**, **Refresh**, **auto-refresh** toggle. Buttons disable while an
  action is pending or a sweep is in flight; failures surface in an alert region.
- Verification: server-rendered markup test asserts the controls, guard
  telemetry, strategy override, quota/reservation/cooldown rendering, the empty
  state, absence of credential previews, and the hub wiring. There is **no
  browser DOM/E2E harness** in this repo, so click-through behaviour is verified
  at the HTTP level (integration tests) plus markup level, not in a real browser.

---

## 8. Remaining blockers (honest)

| # | Blocker | Impact | Next action |
| --- | --- | --- | --- |
| B1 | No real provider credentials / authorized staging | Live selection, real Retry-After, live quota accounting, outage recovery and streaming with rotation are `NOT TESTED` | Owner supplies a staging env + keys; run the Stage-5 script (real upstream, forced 401/429/quota, provider Retry-After, outage, streaming) and record evidence. |
| B2 | Single-process persistence, guards and scheduler | No cluster-wide overspend guarantee; duplicated sweeps across replicas | Adopt the documented PG/Redis decision (DB-PG) or mandate one replica per data directory. |
| B3 | No CSRF token / Origin allowlist | Residual same-site CSRF surface | Add Origin allowlist on state-changing admin routes before multi-subdomain deployment. |
| B4 | No browser DOM/E2E harness | Control Center clicks verified via HTTP + markup only | Add Playwright to CI (needs a browser image) and cover the rotation panel. |
| B5 | In-process last agent report | After restart the decisions panel shows "no report" until the next sweep | Persist the last report (bounded) if operators need post-restart forensics; rotation events already persist. |
| B6 | Sub-second RPM window is process-local | A rolling restart resets windows | Accept (traffic briefly re-bursts) or move windows to a shared counter with B2. |
| B7 | Master program remains open | Provider live verification, media/STT live, seven integrations, AgentOS partials, coding-agent gaps, Docker build, etc. | Continue per the completion matrix; do not declare ALO AI complete. |

No deploy, merge, production secret or production database change was made; the
branch has not been opened as a pull request.

---

## 9. Changed files and commits

Commits on `arena/4a75b131-alo-api-free`:

| Commit | Content |
| --- | --- |
| `cb9aacd` | Rotation implementation, guard lifecycle fixes, Control Center UI, regression/decision/recovery/SSRF/UI tests, coverage-gate ratchet, engineering doc + earlier verification report |
| *(this docs commit)* | This acceptance report and the completion-matrix addendum |

Source (new): `src/core/gateway/rotationPolicy.ts`, `rotationLoop.ts`,
`healthAgent.ts`, `accountGuard.ts`, `src/components/RotationControlCenter.tsx`.

Source (modified): `src/core/gateway/gatewayEngine.ts` (classification,
Retry-After, reservation lifecycle, committed-usage getter, audit opt-out,
`verifyAccountConnection`), `gatewayStore.ts` (rotation persistence, usage
snapshot, guard telemetry, re-auth/cooldown lifecycle),
`gatewayRouter.ts` (seven control routes + audit), `src/types.ts` (rotation
types, view-only guard fields), `src/components/UnifiedGatewayHub.tsx` (new
section), `server.ts` (loop lifecycle), `scripts/check-coverage.mjs`
(executed-range selection + ratcheted gates).

Tests: `tests/unit/{rotationPolicy,rotationLoop,rotationStore,rotationRecovery,rotationUi,accountGuard}.test.ts`,
`tests/integration/rotationApi.test.ts`.

Docs/config: `docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md`,
`docs/reports/FREE_ROTATION_LOOP_VERIFICATION.md`,
`docs/reports/ROTATION_ACCEPTANCE_REPORT.md`,
`docs/audit/FEATURE_COMPLETION_MATRIX.md`, `.env.example`, `README.md`,
`ALO_AI_GATEWAY_{AUTOMATIC_ROTATION,QUOTA_ENGINE,CREDENTIAL_POOL}.md`.

File counts: `RotationControlCenter.tsx` 859 lines; policy/loop/store/guard
modules 1 882 lines; rotation tests 2 143 lines (6 unit files + 1 integration
file). Full diff: `git show --stat cb9aacd`.

---

## 10. Updated ALO AI completion matrix (summary)

Full rows: `docs/audit/FEATURE_COMPLETION_MATRIX.md` → "Addendum — automated
rotation program (2026-12-27, `cb9aacd`)". Summary of the changed/new states:

| ID | Item | Previous | Now | Basis |
| --- | --- | --- | --- | --- |
| ROT-LOOP | Automated rotation loop | MISSING | **IMPLEMENTED (mock-verified, live NOT TESTED)** | scheduler + tests; flag default off |
| ROT-POLICY | Reason-code classification, backoff, six decisions | MISSING | **IMPLEMENTED** | 35 policy tests incl. full matrix |
| ROT-GUARD | Per-account RPM + atomic quota reservations | MISSING | **IMPLEMENTED (single-process)** | guard tests; two defects fixed |
| ROT-STORE | Rotation persistence + recovery | MISSING | **IMPLEMENTED** | store + recovery tests |
| ROT-API | Admin control plane | MISSING | **IMPLEMENTED** | 8 HTTP tests (auth, audit, no secrets) |
| ROT-UI | Control Center rotation panel | MISSING | **IMPLEMENTED (markup-verified)** | 4 SSR tests + hub wiring |
| QUO-HEALTH | Account health | IMPLEMENTED (manual) | **IMPLEMENTED (continuous, flag-gated)** | agentic sweep |
| QUO-PERPROV | Hard per-provider token budget | PARTIAL | **PARTIAL → daily account quota enforced** (RPM + reservations); monthly/route caps still open | guard tests |
| QUO-ATOMIC | Atomic quota | PARTIAL (single instance) | **PARTIAL (unchanged scope, stronger ordering)** | §3.1/§3.2 |
| RT-RETRY | Retry policy | PARTIAL (no same-provider retry) | **PARTIAL (unchanged, deliberate)** | bounded attempts |
| RT-AVAIL | Health-aware selection | IMPLEMENTED | **IMPLEMENTED (rotation strategies + guard filters)** | candidate tests |
| SEC-AUDIT | Admin action auditing | IMPLEMENTED | **IMPLEMENTED (rotation actions; scheduled probes excluded by design)** | integration |
| SEC-CSRF | CSRF defence | (not separately tracked) | **PARTIAL — SameSite=Strict cookie; token/Origin allowlist open** | §2 S2 |
| OPS-MULTI | Multi-process/cluster | PARTIAL (F-15) | **PARTIAL — rotation inherits single-process limitation** | §3.4 |
| TST-ROT | Rotation test coverage | — | **338 unit (334 pass, 4 todo) / 95 integration** | §4 |
| PV-LIVE | Live provider verification | NOT TESTED | **NOT TESTED** | no credentials |

Gate roll-up (updated): rotation surface **PASSED for the implemented,
mock-verified scope**; security **PASSED with one accepted residual (CSRF
token/Origin allowlist)**; reliability **PASSED within single-instance scope**;
live providers, staging, browser E2E and cluster deployment remain **NOT
TESTED/BLOCKED**. ALO AI is **not** complete.

---

## 11. Follow-up pass — cross-process reliability, CSRF and DOM harness (2026-12-27)

This pass closed three gaps that section 10 listed as open. It does **not**
change the accepted rotation behaviour, does not enable the loop flag (still
default OFF) and makes no new live-provider claims.

### 11.1 Gap A — cross-process guard/state correctness (was F-15/OPS-MULTI)

- `src/core/storage/fileLock.ts` (new): advisory lock files with pid/host/expiry
  metadata, atomic `wx` creation, TTL-based takeover of dead owners, explicit
  lease helper (`tryAcquireLease`) and `FileLockTimeoutError`. Emergency bypass
  only via `ALO_FILE_LOCK_DISABLED=1` (logged); lock dir override
  `ALO_FILE_LOCK_DIR`.
- `src/core/gateway/durableGuards.ts` (new): file-backed token reservations and
  RPM windows, used through `accountGuardShared.ts`. The engine now **awaits**
  shared reserve/consume/release calls; store peeks use the shared backend; store
  transactions take the `gateway-store` lock; scheduled ticks are fenced by the
  `rotation-loop-tick` lease (`ttl = max(15 s, intervalMs)`), counting
  `skippedDuplicateTicks` and logging `rotation.tick_skipped_duplicate`.
- Evidence, independent OS processes (not threads, not mocks):
  `tests/integration/multiProcess.test.ts` — 6/6. Exactly 7 of 15 requested
  100-token reservations are admitted against a 700-token quota spread over 3
  processes; a crashed holder's reservation is counted and reclaimed after its
  TTL; 30 concurrent events from 3 processes all persist; 30 simultaneous usage
  increments total exactly 90 tokens; a store transaction completes after the
  dead lock owner's lease expires (≥ 1 s wait); exactly one of two processes wins
  the tick lease.
- Unit coverage: `fileLock.test.ts` 7/7, `durableGuards.test.ts` 11/11,
  `rotationSchedulerLease.test.ts` 3/3.

**Honest scope:** this makes the guard/quota/scheduler paths safe for multiple
processes **sharing one data directory on one host** (flock-free advisory files;
network filesystems are not claimed). It does not make the HTTP tier
horizontally scalable: the JSON gateway store still has a single writer per data
directory and there is no shared DB/Redis (DB-PG remains a documented decision).
Run one replica per data directory unless the store is moved to a shared
database. See `docs/operations/SCALABILITY.md`.

### 11.2 Gap B — CSRF protection completed (was SEC-CSRF residual)

- Session token payload is now `{exp, csrf}` HMAC-signed; `POST /api/session`
  returns `csrfToken` and sets a readable `SameSite=Strict` `alo_csrf` cookie plus
  the HttpOnly session cookie. `DELETE /api/session` clears both.
- Cookie-authenticated mutations (POST/PUT/PATCH/DELETE) require **both** a
  same-origin `Origin`/`Referer` (host match, or `ALO_ALLOWED_ADMIN_ORIGINS`
  allowlist) **and** `x-alo-csrf` matching the signed session. Header credentials
  (`x-alo-admin-token`/`Authorization`) bypass CSRF checks by construction.
- The console installs a fetch wrapper (`src/lib/csrf.ts`, booted from
  `src/main.tsx`) that adds `x-alo-csrf` to same-origin mutations only; tokens are
  never sent cross-origin, and safe methods are untouched.
- Evidence — rejection **and** authorized-success tests:
  `tests/unit/adminCsrf.test.ts` 8/8 (missing/forged token, cross-origin and
  malformed origins, safe methods exempt, header bypass, unregistered
  validators fail closed) and `tests/integration/csrf.test.ts` 7/7 against the
  production bundle (per-session token binding, same-origin success, foreign
  token rejection, admin-header bypass, cookie GET unaffected).
  `tests/unit/csrfFetch.dom.test.ts` 2/2 covers the browser wrapper.

### 11.3 Gap C — maintained DOM harness (was F-18/browser E2E)

- `tests/helpers/dom.ts` (new) provides jsdom globals, `act()`-based render,
  click/type helpers and a recording fetch mock. It is a **DOM harness**, not a
  real browser: no layout engine, no browser binary, no network.
- `tests/unit/rotationControl.dom.test.ts` 7/7: loading state, server-derived
  values (interval, RPM, quota, reservations, skipped ticks), sweep button body
  `{includeNeedsReauth}` toggling, start/stop state transitions, 401/403
  surfacing, refresh re-reads status/history/report.
- `tests/unit/gatewayHub.dom.test.ts` 2/2: all **15** admin sections render and
  Rotation Control opens the live panel (status + agent report fetched).
- Real-browser E2E (Playwright/Chromium) remains **NOT TESTED**.

### 11.4 Gate roll-up for this pass

| Check | Result |
| --- | --- |
| `npm run lint` (both tsconfigs) | PASS |
| `npm run check:architecture` | PASS (67 files, 0 violations) |
| `npm run build` | PASS |
| `npm run test:unit` | 380 tests — 376 pass, 0 fail, 4 pre-existing design-system TODOs |
| `npm run test:integration` | 108/108 PASS |
| `npm run check:coverage` | PASS (rotationLoop 91.1%, auth.ts 78.3%, all gated modules ≥ threshold) |
| Existing cookie-auth POST tests | updated to send `x-alo-csrf` (`rotationApi.test.ts`) |

Not claimed: live provider calls, staging, production deploy, merged PR,
real-browser E2E, cluster-wide HTTP scaling. ALO AI is still **not complete**.
