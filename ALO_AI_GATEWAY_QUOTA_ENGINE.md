# ALO AI Gateway — Unified Quota & Availability Engine

Implementation note (2026-12-27): the 8-state table this document used to show
described a design that was not present in the code. The real implementation is
smaller and is described below. The account rotation loop that consumes these
signals is documented in
[docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md](docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md).

## Health states (`AccountHealthStatus`)

| State | Meaning | Routing |
| --- | --- | --- |
| `healthy` | Last probe/request succeeded (or recovered). | Eligible. |
| `degraded` | Transient failure observed, or inside a cooldown. | Eligible only when `cooldownUntil` has passed. |
| `unhealthy` | Consecutive failures / quarantined. | Skipped while cooling down. |
| `needs_reauth` | 401/403 or an expired credential. | Always skipped until reconnected. |
| `unverified` | Never probed, or cooldown reset by an operator. | Eligible, but ranked lower by health-based strategies and probed first by the loop. |

Cooldown (`cooldownUntil`) is the hard routing gate; the health label explains
why. An operator `reset-cooldown` returns an account to `unverified` (not
`healthy`), because clearing a cooldown is an assertion, not a successful probe.

## No fabricated quota

Remaining request/token counters stay `null` (`—` in the console) unless the
upstream provider reports them (`ConfirmedProviderQuota.exposure` is
`provider_reported` or `rate_limit_headers`). Unknown limits are never treated as
unlimited: no reservation or quota claim is made, and routing treats them as
"unknown", not as infinite free capacity.

## Guards

| Guard | Function | Scope |
| --- | --- | --- |
| ALO key capacity | `reserveAloKeyCapacity()` | Per ALO API key: daily tokens + USD budget. |
| Account daily quota | `reserveAccountTokens()` | Per provider account: completed usage + in-flight estimates. |
| Account RPM | `consumeAccountRateLimit()` | Per provider account: 60-second sliding window. |

Both account guards are in-process (see `docs/operations/SCALABILITY.md`) and can
be disabled with `ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED=false` /
`ALO_ACCOUNT_RPM_GUARD_ENABLED=false`.

## Time windows

Daily counters roll over on the UTC day boundary (`usageDayKey`). Provider
`resetAt` values from rate-limit headers are honoured for quota cooldowns instead
of assuming a calendar period. `Retry-After` is honoured for 429s, capped at six
hours so a provider cannot pin an account indefinitely.
