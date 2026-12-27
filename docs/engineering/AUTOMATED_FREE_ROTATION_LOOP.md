# Automated free-endpoint rotation loop

Status: **implemented and tested on this branch**. Feature-flagged; disabled by
default. No production deployment, database migration or DNS change is implied
by this document.

This is the implementation record for the automated token/credential rotation
loop with agentic health-checking for free model endpoints. It extends the
existing gateway (provider registry, encrypted provider accounts, quota ledger,
failover) instead of replacing it. Existing API contracts are unchanged; every
addition is additive and optional.

## 1. What was missing before

The gateway already had multiple provider accounts per provider, per-account
counters (`usedTokensToday`, `requestsToday`, `consecutiveErrors`,
`cooldownUntil`), four rotation strategies and request-time failover. What it
did **not** have:

- any scheduled health checking — verification only ran when an admin clicked
  "verify" (`POST /api/gateway/accounts/:id/verify` or `verify-all`);
- a distinction between quota exhaustion, rate limiting, revoked credentials
  and request-scoped failures in cooldown policy (all non-2xx reused one path;
  401/403 was separated, but 402/404/429/5xx shared a fixed backoff);
- `Retry-After` handling (a 429 always produced a fixed 90s cooldown);
- enforcement of the configured per-account RPM (`rpmLimit` was display-only);
- protection for the per-account daily token quota against **concurrent**
  requests (only ALO key quotas had an in-flight reservation);
- any persisted, explainable record of why an account was rotated away from.

## 2. Architecture

```
POST /v1/chat/completions
        │
        ▼
 executeGatewayChat ── reserveAloKeyCapacity          (existing, ALO key quota)
        │
        ▼
   runGatewayChat
        │  for each combo target / provider:
        ├─ getCandidateAccountsForProvider(strategy)   (store, now quota+RPM aware)
        │
        ├─ reserveAccountTokens(...)                   (accountGuard: overspend guard)
        ├─ consumeAccountRateLimit(...)                (accountGuard: 60s RPM window)
        ├─ dispatchUpstreamCall(...)                   (existing upstream call)
        ├─ classifyUpstreamOutcome(...)                (rotationPolicy: reason code)
        └─ recordAccountOutcome(...)                   (store: health, cooldown, event)

Scheduler (feature-flagged, optional)
  rotationLoop ── tick ──▶ healthAgent.runHealthSweep
                              ├─ probe due provider accounts (verifyAccountConnection)
                              ├─ probe due keyless/local free endpoints (GET /models-class)
                              ├─ evaluateAccountHealth(...) → decision + rationale
                              └─ applyAccountHealthDecision / recordFreeEndpointHealth
                                   + persisted RotationEventRecord
```

New modules:

| File | Responsibility |
| --- | --- |
| `src/core/gateway/rotationPolicy.ts` | Pure classification, Retry-After parsing, exponential backoff with jitter, health decisions, trust score. No I/O. |
| `src/core/gateway/accountGuard.ts` | In-process per-account RPM sliding window and token reservations. |
| `src/core/gateway/healthAgent.ts` | Bounded, injectable health sweep: selects due accounts/endpoints, probes, decides, persists. |
| `src/core/gateway/rotationLoop.ts` | Feature-flagged scheduler, single-flight ticks, status/history. |

Modified: `src/core/gateway/gatewayEngine.ts`, `src/core/gateway/gatewayStore.ts`,
`src/core/gateway/gatewayRouter.ts`, `src/types.ts`, `server.ts`, `.env.example`.

## 3. Failure semantics (reason codes)

Every failed attempt is classified, not merely counted.

| Reason code | Trigger | Account penalty | Retry other target |
| --- | --- | --- | --- |
| `auth_revoked` | 401 / 403 | `needs_reauth`; **no cooldown**, no blind retry | yes |
| `quota_exhausted` | 402, or 429 whose body says quota/credit/`RESOURCE_EXHAUSTED` | cooldown until provider `resetAt` when known, otherwise ≥ 5 min backoff | yes |
| `rate_limited` | plain 429 | cooldown = `Retry-After` when present, else exponential backoff | yes |
| `provider_offline` | 5xx | degraded; cooldown from 2nd consecutive failure; quarantine on a long streak | yes |
| `network_error` | no response (DNS/socket/TLS) | same as `provider_offline` | yes |
| `timeout` | 408 / 504 / timeout text | same as `provider_offline` | yes |
| `model_unavailable` | 404 | **none** — request-scoped, credential not blamed | yes |
| `invalid_request` | 400 / 409 / 415 / 422 / 451 | **none** | no |
| `cooldown_active` | no eligible account (all cooling/disabled) | n/a | yes |
| `health_stale` | static decision: verification older than the staleness window | n/a | n/a |

Consequences that matter operationally:

- **401/403 is never treated as quota exhaustion.** The account is flagged for
  reauthorization and skipped entirely; it produces a 401 to the caller when no
  other account exists, and a rotation event with action `require_reauth`.
- **404 does not poison a credential.** An unknown model is a routing/capability
  problem, so the account keeps its previous health and `consecutiveErrors` is
  not incremented.
- **429 honours `Retry-After`** (delta-seconds or HTTP-date, capped at 6 hours)
  before falling back to exponential backoff with ±20% jitter.
- Exhausted quota is cooled down for minutes, never seconds.

## 4. Guard rails on the request path

### 4.1 Concurrent overspend guard

`reserveAccountTokens()` adds the estimated token spend of each in-flight request
(prompt estimate + requested `max_tokens`) to completed usage before admitting
the request. The check and the insert happen in one synchronous block, so two
concurrent requests cannot both pass when only one fits. Reservations are
released in `finally` and expire after 180s if a request dies.

Consequence: a burst of N concurrent requests against an account with a known
daily quota can never record more completed usage than that quota. Requests that
do not fit fail with `quota_exhausted` (HTTP 429) and are not dispatched.

When an account has no known quota (`dailyTokenQuota <= 0`), no reservation is
fabricated: the guard reports "unknown" and does not claim a limit it does not
have.

### 4.2 Per-account RPM guard

A 60-second sliding window per account. Candidate selection *peeks* (so a full
account is skipped without consuming an attempt); the engine *consumes* one slot
immediately before dispatch. A burst therefore cannot exceed the configured
`rpmLimit` locally, reducing avoidable upstream 429s on free tiers.

### 4.3 No keyless bypass

Previously, when every account for a provider was ineligible, the gateway fell
back to an unauthenticated "keyless" attempt. That silently bypassed the quota
guard and hid the real cause. Now a keyless attempt is only made when the
provider has **no configured account at all**; otherwise the request fails with
an accurate reason (`auth_revoked`, `quota_exhausted`, `rate_limited` or
`cooldown_active`). This also removes a class of confusing upstream errors when
a credential is deliberately deleted.

## 5. Agentic health sweep

`runHealthSweep()` runs on each loop tick (or on demand).

1. **Selection (rotating, bounded).**
   - Accounts: active, provider enabled in the registry, not
     `needs_reauth` (unless `includeNeedsReauth`), no active cooldown, and
     *due* — never verified, older than `ALO_ROTATION_STALE_MS`, degraded/
     unhealthy, or whose cooldown just expired. Oldest verification first,
     capped by `ALO_ROTATION_MAX_ACCOUNTS`.
   - Keyless free endpoints: enabled registry providers that advertise `keyless`
     auth, are reachable under the local/private outbound policy, and have no
     account row (those with a credential are covered by the account probe).
     Ordered by staleness so successive ticks rotate through a fleet larger than
     the per-tick cap.
2. **Probing (real).** Accounts use the existing `verifyAccountConnection()`
   (real provider `models`-class request with the stored credential, through the
   SSRF-pinned outbound transport). Endpoints use a keyless `GET` on the
   registry's `modelsEndpoint`. Probe functions are injectable for contract
   tests; production always uses the real implementations.
3. **Decision.** `evaluateAccountHealth()` produces an explicit
   `{ action, healthStatus, cooldownUntil, reasonCode, rationale, confidence }`.
   Actions: `keep`, `recover`, `cool_down`, `require_reauth`, `quarantine`,
   `recheck`.
4. **Application.** The decision is persisted on the account (health, cooldown,
   last error, probe latency) plus a `RotationEventRecord` with the rationale
   and confidence. Endpoint state is persisted separately; an endpoint event is
   only emitted when its status **changes** (no event flood).
5. **Summary.** Bounded counts are persisted as `RotationSweepSummary`
   (accounts/endpoints checked, recovered, cooled down, reauth, failures) and
   logged as one structured line. The full report is available in-process via
   `GET /api/gateway/rotation/agent-report`.

Two consecutive sweeps in the same staleness window do not re-probe a healthy or
cooling account (verified by test). A manual sweep can request revoked accounts
with `{ "includeNeedsReauth": true }`.

## 6. Scheduler

`rotationLoop.ts` is a recursive `setTimeout` loop (unref'd — it never keeps a
process alive):

- single-flight: overlapping ticks share one in-flight sweep;
- failures are caught, counted (`failureCount`), logged with redaction and
  retried next tick; the loop never dies;
- jitter on the interval to avoid synchronised sweeps across replicas;
- `start` / `stop` / `tick` are idempotent and admin-audited.

### Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `ALO_ROTATION_LOOP_ENABLED` | `false` | Autostart only when exactly true/1/yes/on. |
| `ALO_ROTATION_LOOP_INTERVAL_MS` | `120000` | Clamped to 15s–6h. |
| `ALO_ROTATION_STALE_MS` | `300000` | Re-probe age. |
| `ALO_ROTATION_MAX_ACCOUNTS` | `25` | Per-tick account probe cap (1–100). |
| `ALO_ROTATION_MAX_ENDPOINTS` | `10` | Per-tick endpoint probe cap (0–50, 0 disables). |
| `ALO_ROTATION_CONCURRENCY` | `3` | Parallel probes (1–8). |
| `ALO_ROTATION_INITIAL_DELAY_MS` | `5000` | First tick delay. |
| `ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED` | `true` | Overspend guard kill-switch. |
| `ALO_ACCOUNT_RPM_GUARD_ENABLED` | `true` | RPM guard kill-switch. |

### Admin control plane (admin token or console session)

All routes are under the existing admin-guarded gateway control router.

```http
GET  /api/gateway/rotation/status        # config, running, next tick, history, last report
GET  /api/gateway/rotation/history?limit=50
GET  /api/gateway/rotation/endpoints     # persisted keyless endpoint health
GET  /api/gateway/rotation/agent-report  # full last sweep (rationale + confidence)
POST /api/gateway/rotation/tick          # run one sweep now { includeNeedsReauth?: boolean }
POST /api/gateway/rotation/start         # { runImmediately?: boolean }
POST /api/gateway/rotation/stop
```

`GET /api/gateway/state` now also returns `rotation` (events, endpoint health,
last summary) and a derived `trustScore` per account. No credential material is
included: `encryptedSecret` is stripped by the existing snapshot mapping, and
rotation events only contain redacted error text.

## 7. Enabled / disabled matrix

| Capability | Default | Control |
| --- | --- | --- |
| Request-time classification, cooldown & fallback | always on | — |
| Per-account quota reservation | on | `ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED` |
| Per-account RPM window | on | `ALO_ACCOUNT_RPM_GUARD_ENABLED` |
| Scheduled health loop | **off** | `ALO_ROTATION_LOOP_ENABLED` or admin `start` |
| Keyless endpoint probes | on when loop runs | `ALO_ROTATION_MAX_ENDPOINTS=0` |

## 8. How to verify (no live provider credentials required)

```bash
npm run lint
npm run test:unit          # includes rotationPolicy / rotationLoop / rotationStore
npm run build
npm run test:integration   # includes rotationApi control-plane + autostart
npm run check:coverage
```

Contract/mock coverage (real assertions, mock upstream):

- concurrent overspend: 10 parallel requests against a 500-token account never
  record more than 500 tokens consumed;
- Retry-After: cooldown matches the header (±1s), revoked credentials never get a
  cooldown, a revoked credential is not retried;
- 404 leaves the account healthy/unverified with zero consecutive errors;
- sweep decisions: recover, cool down, require reauth, quarantine, restore;
- scheduler: single-flight, start/stop, feature flag default off;
- control plane: 401 without admin token, real sweep summary persisted, audit
  entries written, autostart only with the flag enabled.

## 9. Honest limitations

- **Single-process guards.** Reservations and RPM windows are in-process, like
  the existing `reserveAloKeyCapacity`. Multi-replica deployments need a shared
  store before the overspend guarantee is cluster-wide (see
  `docs/operations/SCALABILITY.md`).
- **Probe-based health only.** Health is inferred from `models`-class probes and
  real request outcomes; upstream usage endpoints that are not exposed are not
  invented. `providerQuota` remains "unknown" when the provider does not report
  it.
- **No automatic reauthorization.** A revoked credential requires an operator or
  an OAuth refresh flow that already exists; the agent only marks it clearly.
- **Keyless endpoint probing is limited** to registry providers advertising
  keyless auth whose default endpoints are local/private — the honest set of
  "free endpoints this installation can reach without a credential".
- **Remaining report is in-process.** After a restart the last full agent report
  is empty until the next sweep; the persisted summary, events and endpoint
  health survive.
- **No UI panel yet.** The state is exposed through the admin API and
  `GET /api/gateway/state`; the console's account table already shows health,
  cooldown and trust score from the snapshot.

## 10. Rollback

- Set `ALO_ROTATION_LOOP_ENABLED=false` (or call `POST /rotation/stop`).
- Set the two guard flags to `false` to restore pre-change request behaviour.
- Rotation state is additive in the store (`rotation` section); no migration is
  required, and an older build reads the store unchanged because unknown
  sections are preserved as part of the parsed object it already ignores.
  (Back up `alo_gateway_store.json` and its master key before any downgrade.)
