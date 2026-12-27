# Full Repository Audit (Directive §3)

Date: 2026-12-27 · Branch: `arena/90252f5d-alo-api-free` · HEAD at audit: `3132bec`
Method: direct source inspection of every module, route inventory by
registration scan, pattern searches for TODO/FIXME/mock/stub/secrets,
env-var read extraction cross-checked against `.env.example`, and execution
of the full verification gate (`npm ci` → strict `tsc` → 88 tests → build →
production smoke).

## Repository structure

```
server.ts                  Express entry (3,882 lines): middleware, inference pipeline, admin/account/OAuth/backup/docs routes, static+SPA
src/server/                backend services (see module table)
src/                       React frontend (App.tsx shell + components/* views)
src/components/            15 view modules (Overview, Providers, AuthCenter, CredentialPool, Ecosystem,
                           Models, Routing, Keys, Playground, Logs, Docs, UserPortal, Platform, ControlCenterViews)
tests/                     7 suites, 88 tests (node:test via tsx, fully offline)
docs/                      engineering record set (this audit lives in docs/audit/)
public/assets/aistudio/    two static images (~88 KB)
Dockerfile / docker-compose.yml / .dockerignore
.github/workflows/ci.yml   npm ci → lint → test → build
package.json               alo-ai-gateway 1.0.0, engines node>=22, scripts: dev/build/start/test/lint/check
package-lock.json          committed; npm ci verified clean (0 vulnerabilities)
tsconfig.json              strict mode
vite.config.ts             React SPA build to dist/
index.html                 SPA shell (referrer meta hardened)
.env.example               verified == code-read server vars (see ENVIRONMENT_CONTRACT.md)
ALO_AI_GATEWAY_*.md        long-form reference docs served via /api/docs/:docId (may lag code; code+tests win)
```

## Backend modules (src/server/)

| Module | Lines | Responsibility |
|---|---|---|
| `ecosystemSeed.ts` | 2,069 | 218-resource ecosystem catalog seed data |
| `providers.ts` | 877 | Provider executors + error normalization/classification, credential resolution |
| `store.ts` | 777 | JSON state load/save, backfills, seed build, append-only quota hook, audit append |
| `providerPresets.ts` | 748 | 50 provider presets (49 + OpenCode added this engagement) |
| `types.ts` | 667 | All server records incl. platform collections + capability kinds |
| `platformRoutes.ts` | 646 | `/admin/platform/*` + `/admin/code-agent/*` (36 routes) |
| `oauthHelpers.ts` | 613 | OAuth device/PKCE flows, catalog |
| `gemini.ts` | 576 | Gemini SDK adapter + timeouts |
| `security.ts` | 503 | scrypt, timing-safe compare, SSRF validation, redaction, IP classification |
| `credentialPool.ts` | 472 | Stored credential pool, refresh/validation |
| `protocols.ts` | 460 | OpenAI ↔ Anthropic protocol conversion |
| `router.ts` | 376 | Alias resolution (incl. `alo/*`), policy gates, capability-kind guard, circuit breakers |
| `mediaRoutes.ts` | 344 | Capability endpoints: embeddings/images/video/speech (+ honest 501 transcriptions) |
| `agentOs.ts` | 305 | AgentOS orchestration: approval gating, deadlines, cancellation, delegation |
| `jobs.ts` | ~200 | Durable in-state job queue w/ scheduling + restart recovery |
| `codeAgent.ts` | ~230 | Restricted workspaces: containment, fixed-argv allowlist, independent verify |
| `platform.ts` | ~190 | Integration/tool registries, quota math, approval transitions, probes |
| `httpClient.ts` | ~230 | Safe outbound fetch: timeouts, DNS-rebinding, redirect revalidation, auth stripping |

Frontend: `src/types.ts` (519), `src/api.ts` (admin-aware fetch w/ timeouts, in-memory tokens), `src/App.tsx` (485, nav shell: 23 sections).

## Route inventory — 119 registrations

- `server.ts` (78): `/health`, `/ready`, `/v1/models`, `/v1/models/availability`, `/v1/providers`, `/v1/usage`, `/v1/chat/completions`, `/v1/messages`, `/v1/messages/count_tokens`, account auth + stack + submissions, admin auth, OAuth catalog/url/device flows, admin providers/models/keys/credentials/routing/rotation/usage/logs/errors/audit/backup/health/overview ×2 (public+admin), ecosystem CRUD + submissions, playground/decisions/thinking (admin-gated), docs allowlist, SPA fallback, JSON 404 mounts.
- `platformRoutes.ts` (36): platform overview, organizations, workspaces, projects, quota (+adjust), jobs, approvals (+decide), tools (+test), agents, runs (+cancel), integrations, metrics; code-agent workspaces/files/run/verify.
- `mediaRoutes.ts` (5): `/v1/embeddings`, `/v1/images/generations`, `/v1/video/generations`, `/v1/audio/speech`, `/v1/audio/transcriptions` (501).

## Persistence

Single JSON state file (`gateway-state.json`): atomic temp-write + fsync +
rename, `0600`, previous-good `.bak`, corrupt quarantine. Additive schema
only in this engagement (platform collections + `ModelRecord.kind` +
`PlatformJob.scheduledAt` + `AgentRunRecord` limit/cancel fields), all
backfilled at load. Sessions/rate-limit buckets in-memory. **Single-instance
by design** — see ARCHITECTURE_MAP for the PostgreSQL/Redis evaluation.

## Pattern searches (evidence, 2026-12-27)

- `TODO|FIXME|HACK|XXX` across `server.ts src/ tests/`: **0 hits**.
- `not implemented|mock response|stub`: **0 hits** in server/frontend code
  (test doubles for upstreams exist only inside tests, clearly named).
- Hardcoded-secret scan: only key-format/redaction strings (`sk-alo-ai-…`
  generation + regex redactors) — no embedded credentials.
- Env vars read in code vs `.env.example`: exact match after accounting for
  one commented optional (`ALO_GATEWAY_DATA_DIR`), one legacy fallback
  (`GATEWAY_DATA_DIR`), one client-side example placeholder
  (`ALO_API_KEY` in DocsView guidance strings), and `PATH`. Full table:
  `docs/operations/ENVIRONMENT_CONTRACT.md`.

## Tests

88 tests / 7 files, all offline (`tsx --test`): gateway unit (28), HTTP
integration vs the real Express app (12), module/security units (14),
platform (17), media capabilities (7), AgentOS limits/delegate/schedule/
metrics (6), security (4: 413 body limit, logout invalidation, admin
gating, IPv6/CGNAT/mapped classification). Frontend component tests:
**none** — no DOM harness exists in-repo; frontend correctness evidence is
the production Vite build + the HTTP contract tests its views call. Recorded
as a gap in the matrix (REQ-TST-FE).

## CI / Docker / deployment scripts

- CI: `.github/workflows/ci.yml` (npm ci → tsc → test → build). Not yet
  observed green on GitHub (branch pushed; CI runs on PR #1).
- Docker: multi-stage `node:22-alpine`, non-root, volume-backed `/app/data`,
  `/health` HEALTHCHECK. **Image build NOT TESTED** — no Docker daemon in
  the audit sandbox.
- Start: `npm start` → `node dist/server.js` (built bundle, verified in smoke).

## Git state

Base `211b309` → `97ed1f9` (hardening) → `77366da` (platform) → `ac39a92`
(docs) → `fe6b25e` (gateway/agentos) → `3132bec` (UI). Draft PR #1 open
against `main`. Working tree clean at audit time. Note: directive-stated
repo URL differs from actual `origin` (`alolabsnet/alo_api_free.git`);
recorded in stage-0-baseline.

## Headline findings (detail in SECURITY_FINDINGS.md + matrix)

Fixed this engagement: unauthenticated console inference, public-overview
data leak, broken rate-limit checks, admin brute-force surface, CORS
lookalike bypass, ephemeral production encryption key, unbounded upstream
fetches, missing lockfile/CI/start wiring, SSRF gaps, async-error hangs.
Accepted/documented: single-instance JSON store, in-memory sessions,
workspace npm-script execution (by design, gated), loopback probe allowance
(admin-configured only). Open: frontend DOM tests, Docker build verification,
live third-party verifications (accounts/toolchains/desktops), AFFiNE
license decision, SignuDoc hosting approval.
