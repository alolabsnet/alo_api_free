# ALO AI Gateway — Unified Quota & Availability Engine

## Standardized 8-State Model

| State | Meaning | Routing Eligibility |
| --- | --- | --- |
| `AVAILABLE` | Verified reachable and within limits | Eligible (ranked first) |
| `LOW_QUOTA` | Known remaining quota < 15% of daily limit | Eligible (ranked behind `AVAILABLE` and `UNKNOWN`) |
| `RATE_LIMITED` | Upstream HTTP 429 cooldown active | Skipped until `cooldownUntil` expires |
| `QUOTA_EXHAUSTED` | Known remaining quota depleted or `RESOURCE_EXHAUSTED` | Skipped until cooldown/reset |
| `TOKEN_EXPIRED` | Access token expired | Refresh attempted if `hasRefreshToken`; otherwise skipped |
| `AUTH_REVOKED` | HTTP 401/403 or `invalid_grant` | Skipped permanently until reauthorized |
| `PROVIDER_OFFLINE` | HTTP 5xx or network timeout | Skipped until cooldown expires |
| `UNKNOWN` | Not yet verified or provider does not report remaining quota | Eligible with honest `—` quota display |

## Zero Fabricated Quota

Remaining request/token counters stay `null` (`—` in UI) unless explicitly reported by the upstream provider or tracked from an admin-supplied limit.

## Reservation Guard

`reserveCredentialQuota()` prevents concurrent requests from overspending known remaining tokens by tracking `reservedTokens` until `releaseCredentialQuota()` reconciles actual usage.
