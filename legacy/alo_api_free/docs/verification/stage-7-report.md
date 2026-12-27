# Stage 7 — Independent Verification Report (2026-12-27)

Verification was performed against the built artifacts and a live server,
not only unit assertions. Environment: repo checkout on branch
`arena/90252f5d-alo-api-free`, commits `97ed1f9` (hardening) + `77366da`
(platform). Node 22, `npm ci` from committed lockfile.

## Automated evidence

| Check | Command | Result |
|---|---|---|
| Clean install | `rm -rf node_modules && npm ci` | ✅ 0 vulnerabilities |
| Type safety | `npm run lint` (`tsc --noEmit`, strict) | ✅ clean |
| Test suite | `npm test` (`tsx --test tests/*.test.ts`) | ✅ **71/71 pass** (28 gateway unit + 12 HTTP integration + 14 module + 17 platform) |
| Production build | `npm run build` | ✅ Vite assets + `dist/server.js` (~397 KB) |
| Full gate | `npm run check` (lint + test + build) | ✅ |

Platform tests (`tests/platform.test.ts`) exercise: quota balance math,
approval state machine, registry seeding (7 integrations, inspected +
disabled), ledger append via `appendRequestLog`, workspace path-containment
(escape attempts rejected), **real** `node --version`/`npm test`/`npm run
lint` executions in disposable workspaces (pass and fail evidence),
router non-chat-kind rejection, approval-gated AgentOS execution and
rejection over HTTP, and integration promotion only after a real loopback
HTTP probe succeeds.

## Live-server smoke (production bundle)

`NODE_ENV=production node dist/server.js` with a temp data dir and
generated encryption key:

- Boot without `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` → exit 1 with fatal
  message (fail-fast verified in hardening pass).
- `GET /admin/platform/overview` anonymously → **401**.
- Admin login → bearer session; platform overview →
  `integrationsByStatus: { inspected: 7 }`, quota `{ entries: 0, … }`.
- `GET /admin/platform/integrations` → 7 records, all `inspected`.
- `POST /v1/chat/completions` without key → **401** (inference still gated).
- Graceful SIGTERM shutdown (exit 0), state persisted to disk.

Earlier hardening smoke (same method) additionally verified: CSP/HSTS/
nosniff/frame headers, `x-powered-by` absent, public-overview redaction
(no `baseUrl`/`keyHash`/`passwordHash`), admin overview completeness,
login rate-limit 429, SPA deep-link `/admin/ai/providers` → 200,
JSON 404s for unknown API paths.

## Not verified (explicit)

- Docker image build — no Docker daemon in sandbox. Dockerfile is a
  standard multi-stage build; CI on GitHub will exercise it. *(Stage 8 #4)*
- Live upstream provider OAuth/device flows — require real third-party
  accounts; code paths are unit-tested with stubbed transports.
- Desktop-class integrations (PhotoCraft, FluidVoice, Freefall) and the
  Pocket TTS/V2 workers — toolchains/GUIs absent here; see
  `docs/integrations/inspections.md` for the exact evidence still needed.
- Multi-instance behavior — single-instance JSON store is a documented
  design limit, not a defect.

## Classification summary

- Gateway core (inference, routing, auth, quotas, platform): **TESTED**
- Code Agent + AgentOS + jobs + approvals: **TESTED** (real executions)
- Seven OSS integrations: **INSPECTED** (gateway-side contracts tested;
  live promotion path proven against a loopback stand-in endpoint)
- Production deployment: **BLOCKED — APPROVAL REQUIRED** (Stage 8)
