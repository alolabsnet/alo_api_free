# Alerting (OBS-ALERT)

Status: **PARTIAL** — engine, rules, admin API, de-duplication, cooldown, audit
history and a webhook delivery channel are implemented and covered by
`tests/alerts.test.ts` (21 tests). Live delivery to a real webhook receiver is
**NOT TESTED** (no receiver/credentials in the build sandbox).

## Rules

| Category | Signal source | Default threshold | Window | Severity |
|---|---|---|---|---|
| `provider_failure` | Provider `healthStatus` offline/degraded, or circuit breaker `OPEN` | ≥1 failing provider | 5 min | warning |
| `error_rate` | Request log: 5xx ÷ requests (503 "no eligible model" and 499 disconnects excluded) | ≥20 %, sample ≥10 | 15 min | critical |
| `latency` | Request log: p95 `latencyMs`, sample ≥10 | ≥15000 ms | 15 min | warning |
| `rate_limit_abuse` | Per-API-key rate-limit (429) rejections, noisiest key | ≥50 | 15 min | warning |
| `quota_exhaustion` | Per-API-key daily-token-limit (429) rejections | ≥1 | 60 min | warning |
| `agent_failure` | `agentRuns` with `status = failed` (by `updatedAt`) | ≥1 | 60 min | warning |
| `job_failure` | `platformJobs` with `status = failed` (by `finishedAt`) | ≥1 | 60 min | warning |
| `storage_failure` | Failed state-file writes (`saveState`) | ≥1 | 60 min | critical |
| `security_incident` | Failed admin sign-ins (source IP only) or throttled sign-ins | ≥20 failed | 15 min | critical |
| `gateway_downtime` | **Not evaluated in-process** (a process cannot observe its own outage) | — | — | critical |

Rules are editable at `PUT /admin/alerts/rules` (validated: unknown categories,
bad severities, negative thresholds and an error-rate ratio above 1 are rejected).

### Gateway downtime (external probe required)

Run an uptime monitor outside the gateway against `GET /health` (expect HTTP 200)
and alert on consecutive failures. Example recipe (any monitor works):

```
*/1 * * * *  curl -fsS -m 5 https://api.alolabs.net/health >/dev/null || <notify>
```

## Lifecycle

- A condition opens **one** event (`alert_opened` audit entry + notification).
- Repeats increase `occurrences` and do not create duplicate events.
- Reminders are re-sent at most every 30 minutes while firing.
- When the condition clears, the event is `resolved` (`alert_resolved` audit entry + notification).
- History keeps at most 200 events; firing events are never trimmed.

## Delivery channels

`src/server/alerts.ts` defines the `AlertChannel` interface. Built-in: HTTPS
webhook (`ALO_ALERT_WEBHOOK_URL`). Payload: `{source, id, kind, category,
severity, title, detail, fingerprint, timestamp}` — no secrets, no request
bodies. Each delivery attempt is recorded on the event (`deliveries`, error text
sanitized, URLs stripped). No paid pager/SMS vendor is integrated (requires owner approval).

## Admin API

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/alerts` | Rules, events (latest 100), current conditions, channels (names only), last evaluation |
| PUT | `/admin/alerts/rules` | Partial rule update (audited) |
| POST | `/admin/alerts/evaluate` | Evaluate now and deliver notifications |

All require an admin session.

## Scope and limits

- Signal counters are **process-local** (bounded: 10 000 events, 24 h retention).
  Multi-instance deployments need a shared store before these rules are accurate
  across replicas. See the scalability notes in the completion report.
- Periodic evaluation runs in-process every `ALO_ALERT_EVAL_INTERVAL_SECONDS`
  (default 60) and is cleared on graceful shutdown.
