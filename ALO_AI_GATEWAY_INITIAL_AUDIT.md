# ALO AI Gateway — Initial Audit (Master Directive Part 2)

Date: 2026-12-27 · Branch: `arena/90252f5d-alo-api-free` · Baseline: `4ad7ac7` (v3, 91/91 tests)
Method: source inspection of every gateway subsystem + execution of the full test
suite after each change. Live-provider claims require authorized credentials and are
marked NOT TESTED where no credential was available. Nothing here was taken on trust.

## 1. What already existed (verified)

| Subsystem | State found | Evidence |
|---|---|---|
| Chat pipeline (OpenAI + Anthropic protocols, streaming) | Working, hardened (SSRF-safe fetch, timeouts, disconnect cancellation) | tests/gateway, tests/modules |
| Capability gateway (embeddings/images/video/speech), aliases `alo-*` | Working; honest 503/501 where upstream semantics don't exist | tests/media (7) |
| Credential pool engine (`credentialPool.ts`) | Eligibility, quota reserve/release, outcome marking, single-flight refresh, strategies — all present and unit-tested | tests/gateway |
| API keys, users/orgs, audit log, usage accounting | Present; keys hashed; sessions signed | tests/security, tests/platform |
| OAuth helpers (PKCE, device-flow primitives), CLI-credential import | Present (Google/GitHub/token-endpoint refresh) | tests/gateway |
| Provider presets (49), discovery endpoints | Present; tier badges in UI | providerPresets.ts |
| Store | Atomic fsynced JSON, 0o600, `.bak` + quarantine on corruption | store.ts |
| Admin UI (Control Center, Providers, Credentials, Routing, Keys) | Present, live-data views | frontend build |

## 2. Critical gaps found (now fixed — see Implementation Plan)

1. **POOL–EXECUTOR DISCONNECT (critical).** `selectCredentialFromPool` chose a
   credential, but executors re-resolved the key via `resolveProviderApiKey`
   (stored/env, first-match). The selected pool token never reached the wire:
   rotation/cooldown/quota bookkeeping described a credential that may not have
   authenticated the request. **Fixed**: token passed as `apiKeyOverride`;
   pre-flight refresh when expiring soon.
2. **NO INTRA-PROVIDER ROTATION.** Quota-reserve failure skipped the whole model
   candidate; the inner retry loop reused the same provider+credential.
   **Fixed**: credential-attributable failures (401/403/429/quota) mark the
   credential, re-select next eligible for the same provider, retry with its token.
3. **ROUTER REJECTED POOL-ONLY PROVIDERS** as "missing credentials" (it only saw
   stored/env keys). **Fixed**: enabled pool entry satisfies credentialing.
4. **CLIENT-DISCONNECT WIRING BROKE EVERY CHAT REQUEST.** `req.on('close')` fires
   when the request-body Readable finishes (emitClose), aborting the controller
   before the upstream fetch; the outer catch then stayed silent and the client
   hung. Latent because no pre-existing test drove a real-socket chat call.
   **Fixed**: `res.on('close')` + `writableEnded` guard; regression-tested with a
   real local upstream.
5. **PUBLIC CONFIG-STATUS LEAK.** `GET /v1/providers` exposed `hasEnvKey`,
   `hasStoredCredential`, health messages and quota internals unauthenticated.
   **Fixed**: minimal public catalog shape; admin endpoints keep full status.
6. **NO `alo-vision` ALIAS** and no vision-capability gate. **Fixed**: alias +
   router rejection of non-vision models (no silent downgrade), tested.
7. **NO ENCRYPTION-KEY ROTATION PATH.** **Fixed**: `POST /admin/security/rotate-encryption-key`
   (all-or-nothing over clones; tested).
8. **NO ONE-COMMAND INSTALL / OPS CLI.** **Fixed**: `./alo-gateway` (see guide).
9. **POST-SUCCESS CRASH ON MISSING PRICING.** Cost calc dereferenced
   `model.pricing.*` unguarded. **Fixed**: optional chaining.
10. **FINISH-CONNECT GAP.** Connect existed in UI as separate Test / Discover
    buttons; directive flow (store → discover → validate → register) had no
    single endpoint. **Fixed**: `POST /admin/providers/:id/finish-connect` +
    UI button.

## 3. Verified already-correct (Part 11 spot checks)

- `POST /api/decisions/classify`, `POST /api/thinking/analyze`,
  `POST /api/playground/run` → `requireAdmin` (401 unauthenticated). Regression-tested.
- All `/admin/*` list/detail endpoints probed unauthenticated → 401. Tested.
- Public `/v1/models` is an intentional discoverability catalog; payload audited
  field-by-field (`src/server/server.ts` `/v1/models` handler) — model ids,
  capabilities, pricing notes only. No account hints, no credential metadata.
- Security headers (CSP, HSTS where applicable, nosniff) on public responses. Tested.
- Paid fallback defaults OFF (`routingPolicy.allowPaidFallback=false`,
  `enablePaidModels=false`); free-first/local-first ordering by tier rank.
- Encrypted credential storage AES-256-GCM; production fails fast without
  `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (dev ephemeral key warns once).

## 4. Honest open items (not hidden)

- **Live providers: NOT TESTED.** No authorized upstream credentials in the audit
  environment. All provider behavior is covered by deterministic mocked-upstream
  HTTP tests; real verification needs operator-supplied keys (see
  `ALO_AI_GATEWAY_PROVIDER_VERIFICATION.md`).
- **PostgreSQL/Redis: NOT IMPLEMENTED.** Single-instance JSON store is the
  production store (Gate I passed for single-instance). Migration triggers and
  path are documented in `ALO_AI_GATEWAY_IMPLEMENTATION_PLAN.md` §DB.
- **Docker image build: NOT TESTED** in sandbox (no Docker daemon). Compose file
  exists; CI builds it.
- **Frontend DOM tests: absent** (F-18 still open). Frontend changes are
  type-checked + production-built; backend contracts are HTTP-tested.
- OmniRoute and other proposed OAuth/multi-account reference repos were **not**
  license-verified this round (only the six in the verification doc); no code
  was taken from any external repo.
