# ALO AI Gateway — Automatic Account Rotation & Diagnostics

## Supported Rotation Algorithms

1. `quota_aware_priority` — Ranks `AVAILABLE` ahead of `UNKNOWN` and `LOW_QUOTA`, then breaks ties by ascending `priority`.
2. `least_recently_used` — Selects the authorized credential with the oldest `lastUsedAt` timestamp.
3. `lowest_utilization` — Selects lowest known quota consumption ratio (or fewest total requests when limit is unknown).
4. `weighted_round_robin` — Cycles eligible accounts proportional to assigned `weight` (1–10).
5. `health_based` — Prefers accounts with fewest consecutive failures, then fewest total errors.
6. `provider_affinity` — Keeps traffic on a preferred provider when healthy and authorized.
7. `cost_aware` — Prioritizes available zero/free-tier credentials first.

## Error Classification Separation

- **HTTP 429** → `RATE_LIMITED` with temporary cooldown (`defaultCooldownSeconds`).
- **Quota Exhausted** → `QUOTA_EXHAUSTED` with extended cooldown (`max(300, defaultCooldownSeconds * 4)`).
- **HTTP 401 / 403 / `invalid_grant`** → `AUTH_REVOKED` (no blind retry loop; requires reauthorization).
- **HTTP 5xx / network error** → `PROVIDER_OFFLINE` with temporary cooldown.

## Diagnostic Trace

Every pool selection appends a `RotationEventRecord` containing `SELECTED`, `SKIPPED`, or `FAILED` reasons per candidate credential for inspection in `CredentialPoolView` (`POST /admin/rotation/simulate`).
