# ALO AI Gateway — Automatic Account Rotation & Health Checking

Implementation status note (2026-12-27): this document previously described
rotation strategies and an 8-state quota model that were **not** present in
`server.ts` / `src/core/**`. The account rotation described below is now
implemented; the detailed design, failure semantics and configuration are in
[docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md](docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md).

## Supported rotation strategies (`AccountRotationStrategy`)

| Strategy | Selection rule |
| --- | --- |
| `round_robin` (default) | Ascending priority, cursor rotated per provider. |
| `priority_failover` | Lowest `priority`, then fewest consecutive errors. |
| `least_used` | Lowest `usedTokensToday`, then priority. |
| `weighted` | `weight / (requestsToday + 1)`, highest first. |
| `health_based` | Highest derived trust score (success ratio, consecutive errors, reauth, cooldown), then priority. |
| `quota_aware_priority` | Accounts above 15% known remaining quota first, then UNKNOWN quota, then low quota; higher remaining ratio wins. |
| `free_first` | Keyless/local account types first, then trust, then priority. |

Eligibility is evaluated before any strategy: inactive, expired, `needs_reauth`,
active cooldown, exhausted known daily quota (including **in-flight
reservations**), and full 60-second RPM window are all skipped.

## Error classification separation

| Condition | Reason code | Effect |
| --- | --- | --- |
| HTTP 401 / 403 | `auth_revoked` | `needs_reauth`; no cooldown; never retried blindly. |
| HTTP 402 or quota-shaped 429 | `quota_exhausted` | Cooldown until provider reset (or ≥5 min backoff). |
| HTTP 429 | `rate_limited` | Cooldown = `Retry-After`, else exponential backoff + jitter. |
| HTTP 5xx / network / timeout | `provider_offline` / `network_error` / `timeout` | Degraded; cooldown from the second consecutive failure; quarantine on a long streak. |
| HTTP 404 | `model_unavailable` | Account not penalised (request-scoped). |
| HTTP 400 / 409 / 415 / 422 | `invalid_request` | Account not penalised, target skipped. |

## Request path guarantees

- `reserveAccountTokens()` prevents concurrent requests from overspending a
  known per-account daily token quota (toggle:
  `ALO_ACCOUNT_QUOTA_RESERVATION_ENABLED`, default on).
- `consumeAccountRateLimit()` enforces the configured per-account RPM over a
  60-second window (toggle: `ALO_ACCOUNT_RPM_GUARD_ENABLED`, default on).
- A keyless fallback is only attempted when the provider has **no** configured
  account; it is never used to bypass a cooling-down or exhausted account.

## Scheduled health loop

The agentic sweep and scheduler (`healthAgent.ts`, `rotationLoop.ts`) are
feature-flagged with `ALO_ROTATION_LOOP_ENABLED` (default **off**) and can be
started from the admin control plane:

```http
GET  /api/gateway/rotation/status
POST /api/gateway/rotation/tick
POST /api/gateway/rotation/start
POST /api/gateway/rotation/stop
```

Each sweep probes only due accounts/endpoints (oldest first, capped per tick),
applies `keep` / `recover` / `cool_down` / `require_reauth` / `quarantine`
decisions, and records a `RotationEventRecord` (reason code, rationale,
confidence) that is visible in `GET /api/gateway/state`.

## Diagnostic trace

Every gateway attempt carries a normalized `reasonCode` in `AttemptTrace`
alongside the provider, account, status code, detail and latency. The rotation
event feed adds the scheduled sweep's decisions. Neither surface contains
credentials; error text is redacted.
