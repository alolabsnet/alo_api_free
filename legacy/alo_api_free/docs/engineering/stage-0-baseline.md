# Stage 0 — Baseline Report (2026-12-27)

Master Directive v2.0 execution baseline for the ALO AI gateway repository.
All classifications below use the directive evidence scale:
NOT IMPLEMENTED / IMPLEMENTED / TESTED / INTEGRATION VERIFIED /
PRODUCTION VERIFIED / APPROVAL REQUIRED / BLOCKED / PARTIALLY IMPLEMENTED.

## Repository facts (verified by inspection)

| Fact | Value |
|---|---|
| Working checkout | `/home/user/alo_api_free` |
| Git remote `origin` | `https://github.com/alolabsnet/alo_api_free.git` (fetch/push) |
| Directive-stated repo | `https://github.com/aminulislamcontent-bit/alo-ai.git` — **differs from actual origin**; work was performed in the actual checkout and the discrepancy is recorded here rather than acted on |
| Branch | `arena/90252f5d-alo-api-free` (from `main` @ `211b309`) |
| Base commit | `211b309` — feat(ecosystem): add user session auth and models discovery support |
| Hardening commit | `97ed1f9` — production hardening (see below) |
| Platform commit | `77366da` — organizations/quota/jobs/approvals/AgentOS/Code Agent/integrations |
| Runtime | Node ≥22, Express 4, TypeScript strict, Vite + React frontend, esbuild server bundle |
| State | Single JSON file (`gateway-state.json`, atomic write + fsync + `.bak`), single-instance by design |
| Canonical API (deployment config) | `https://api.alolabs.net/v1`, default alias `alo-auto` (routing policy default; domain supplied by `APP_URL`/reverse proxy, not hard-coded) |

Baseline test state at directive start: 28 unit tests, no HTTP integration
tests, `npm ci` impossible (no lockfile), `npm start` pointed at a
TypeScript file. All of these were closed by commit `97ed1f9` (verified:
clean `npm ci`, 54/54 tests, production boot smoke).

## Subsystem inventory and capability classification

| Subsystem | Evidence inspected | Status after this work |
|---|---|---|
| Inference gateway (`/v1/chat/completions`, `/v1/messages`, `/v1/models`) | `server.ts` pipeline, `router.ts`, `protocols.ts`, `providers.ts`, `gemini.ts` | TESTED (54-test suite covers auth gating, routing, protocols) |
| Provider presets & credentials (API key, OAuth device/PKCE, CLI import) | `providerPresets.ts` (49 presets), `credentialPool.ts`, `oauthHelpers.ts` | TESTED (module tests); live upstream OAuth flows APPROVAL REQUIRED (need real accounts) |
| Streaming + fallback + circuit breakers | `router.ts` selection, provider executors | TESTED (unit + HTTP); mid-stream fallback intentionally not performed |
| Users & API keys (SHA-256 hashes, scopes, expiry, RPM/daily limits) | `types.ts ApiKeyRecord`, admin key routes | TESTED |
| Admin auth (scrypt, sessions, rate limits) | `security.ts`, `/api/auth/*` | TESTED (login rate-limit asserted) |
| Ecosystems catalog (218 seeded resources) | `ecosystemSeed.ts` | IMPLEMENTED (catalog data; entries are metadata, not live connections) |
| Organizations / workspaces / projects | new `platform.ts` + routes | IMPLEMENTED + TESTED (HTTP flows) |
| Quota ledger (append-only, signed entries) | `store.ts appendRequestLog` hook + `/admin/platform/quota/*` | IMPLEMENTED + TESTED |
| Durable jobs | `jobs.ts` (in-state queue, boot drain) | IMPLEMENTED + TESTED |
| Approvals | `agentOs.ts decideApproval`, `/admin/platform/approvals/*` | IMPLEMENTED + TESTED |
| Tool registry + AgentOS orchestration | `agentOs.ts`, `/admin/platform/tools|agents|runs` | IMPLEMENTED + TESTED |
| Code Agent (restricted) | `codeAgent.ts` — contained FS, fixed-argv allowlist, independent verify | IMPLEMENTED + TESTED (real npm runs in tests) |
| Seven mandatory OSS integrations | GitHub API + clones (see `docs/integrations/inspections.md`) | INSPECTED; gateway contracts IMPLEMENTED + TESTED; live apps NOT INTEGRATION VERIFIED (toolchains/GUIs unavailable in sandbox) |
| Dashboard | `src/App.tsx` sections + new Platform & Agents | IMPLEMENTED (all sections call real endpoints; no mock data introduced) |
| Production deployment | Dockerfile/compose/CI present | PARTIALLY IMPLEMENTED — Docker daemon unavailable in sandbox so image build is untested; deploy itself APPROVAL REQUIRED (blocked) |

## Known limits carried into Stage 1 (accepted, documented)

- Single-instance JSON state; in-memory sessions/rate-limit buckets.
  Horizontal scaling requires an external store (out of scope, no paid infra).
- Desktop/GUI upstreams (PhotoCraft, FluidVoice, Freefall) cannot execute in
  a headless sandbox; verification must happen on admin machines.
- Pocket TTS needs `torch>=2.5`; the CPU wheel index host is outside the
  sandbox egress allowlist, so only PyPI wheel availability was proven.
- AFFiNE license is non-SPDX ("NOASSERTION"); embedding blocked pending
  owner license review.

## Verification commands (canonical)

```sh
npm ci
npm run check   # tsc --strict + tsx --test tests/*.test.ts (71) + vite/esbuild build
npm run build && npm start   # production mode requires PROVIDER_CREDENTIAL_ENCRYPTION_KEY + ALO_ADMIN_PASSCODE
```

Current verified result: **71/71 tests pass**, strict typecheck clean,
production bundle boots and serves gated/admin/platform routes (smoke
2026-12-27, temp data dir).
