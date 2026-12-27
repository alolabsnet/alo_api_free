# ALO AI Gateway — Implementation Plan (Master Directive Parts 2–18)

Date: 2026-12-27 · Status: executed in phases; each phase landed with tests + commit.

## Architecture (preserved, extended — no second backend)

One Express/TypeScript service (`server.ts` + `src/server/*`) serving:
Admin UI (Vite SPA), OpenAI-compatible `/v1/*`, Anthropic-compatible `/v1/messages`,
capability routes, admin APIs. State: atomic JSON document store
(`src/server/store.ts`) with fsynced writes, 0o600 files, `.bak`/quarantine recovery.
Credentials: AES-256-GCM at rest (`security.ts`), keys from
`PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (prod fail-fast without it).

```
Client (Claude Code / OpenAI SDK / any compatible app)
  └─ one ALO API key ──► /v1/chat/completions · /v1/messages
        └─ router (capabilities + free-first tier rank + alias bindings)
              └─ credential pool selection (owner-isolated, quota-aware)
                    └─ executor (selected pool token actually sent upstream)
                          └─ retry: rotate credential → next candidate → cross-provider
```

## Phases executed

| # | Directive | Work | Commit |
|---|---|---|---|
| 1 | §7 rotation | Pool token plumbed into executors (`apiKeyOverride`), pre-flight refresh, inner-retry rotation on credential-attributable failure, router pool-aware credentialing | `7e85c3d` |
| 2 | §8 aliases | `alo-vision` (vision-capable only) added to unions, bindings, router gate | `7e85c3d` |
| 3 | §12 crypto ops | `parseEncryptionKey`, key-parameterized encrypt/decrypt, all-or-nothing `rotate-encryption-key` endpoint | `7e85c3d` |
| 4 | §5 connect flow | `finish-connect` endpoint (health + discover + register) + UI button | `7e85c3d`, frontend follow-up |
| 5 | §3 classes | `ProviderAccessClass` on records + presets (`presetAccessClass`); catalog docs | `7e85c3d` + docs |
| 6 | §11 P0 | Public `/v1/providers` stripped of config status; P0 regression suite | `27f0e4b` |
| 7 | §13/§14 ops | `./alo-gateway` CLI: setup(9 phases)/start/stop/restart/status/update/doctor/backup/restore/test/logs/providers/models/security/production-check | `27f0e4b` |
| 8 | Bug found by tests | `req.on('close')` emitClose abort → `res.on('close')`; missing-pricing crash guard | `7e85c3d` |
| 9 | §17 docs | Installation/Deployment/Security/Provider/OAuth/API/Troubleshooting/Backup/Readiness | this tranche |

## §7 rotation semantics (as implemented)

- Eligibility: enabled, owner-authorized, not revoked/expired-without-refresh,
  not cooling down; quota auto-reset after cooldown (`QUOTA_EXHAUSTED→UNKNOWN`,
  `RATE_LIMITED→AVAILABLE`).
- Strategies: `quota_aware_priority` (default), LRU, lowest-utilization,
  weighted round-robin, health-based, provider-affinity.
- On upstream failure: outcome marking maps 401/403→`AUTH_REVOKED`, quota text→
  `QUOTA_EXHAUSTED` (cooldown ≥300s), 429→`RATE_LIMITED`, 5xx/conn→`PROVIDER_OFFLINE`.
- Inner retry (≤`routingPolicy.maxRetries`, default 2): credential-attributable
  failures rotate to the next eligible credential **for the same provider** before
  falling through to the next model candidate (cross-provider fallback).
- Never: mid-stream provider switch (stream errors after first byte abort the
  response), retry after uncertain partial execution for non-idempotent ops,
  silent paid fallback (policy-gated, default OFF), sharing a user's credential
  across owners (ownership + `sharedAcrossAuthorizedUsers` enforced at selection).

## §12 database decision (honest)

**PostgreSQL/Redis are NOT implemented.** The JSON document store is atomic,
fsynced and crash-recoverable, and single-instance passed Gate I. It is the
supported production topology today (one `alo-gateway` host).

Migrate when any trigger fires: (a) second gateway instance / HA required,
(b) sustained write contention visible in latency, (c) external tooling must
query usage/audit directly. Path: keep the `GatewayDatabaseState` document shape,
port `store.ts` persistence to Postgres (single `gateway_state` JSONB row first,
then normalize hot entities: users/keys/providers/models/credentials/usage),
Redis for refresh-lock leases + quota counters if multi-instance. The CLI's
`doctor`/`production-check` already warn about the single-instance constraint.
Backup/restore today = verified data-dir snapshots (`./alo-gateway backup/restore`).

## §9 client contract

- Claude Code / Anthropic SDKs: `ANTHROPIC_BASE_URL=https://ai.alolabs.net`, `ANTHROPIC_AUTH_TOKEN=<ALO key>` → `/v1/messages` (validated by protocol tests; streaming supported).
- OpenAI SDKs/apps: `OPENAI_BASE_URL=https://ai.alolabs.net/v1`, `OPENAI_API_KEY=<ALO key>`.
- Clients never learn the upstream provider/account; aliases (`alo-auto`, `alo-free`, `alo-free-coding`, `alo-fast`, `alo-reasoning`, `alo-local`, `alo-vision`, media aliases) resolve server-side against the capability registry.

## §16 gate status (honest)

- **BLOCKED**: live-provider verification (needs operator credentials), Docker
  build verification (needs daemon), public deployment (needs owner approval,
  DNS/TLS — see DEPLOYMENT.md).
- **TESTING**: everything covered by the 100-test suite incl. mocked-upstream
  HTTP rotation/fallback/streaming paths.
- **STAGING READY** (single-host): `./alo-gateway setup` proven end-to-end twice
  (idempotent), security audit green, production-check gates understood.
- **PRODUCTION READY**: not claimed. Requires TLS termination, persistent
  encryption key stewardship, at least one live-verified provider, backups
  scheduled — all operator-side steps enumerated in PRODUCTION_READINESS_REPORT.md.
