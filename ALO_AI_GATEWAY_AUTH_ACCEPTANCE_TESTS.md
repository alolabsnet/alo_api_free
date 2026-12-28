# ALO AI Gateway — Section 38 Acceptance Test Matrix (25 Checks)

Status reflects actual verification executed inside this sandbox environment. Blocked live checks remain explicitly marked `BLOCKED` until real upstream credentials or the Ubuntu host are configured.

| # | Section 38 Acceptance Check | Status | Evidence / Blocker |
| --- | --- | --- | --- |
| 1 | OAuth authorization URL uses PKCE `S256` & `APP_URL`-derived callback | **PASS (unit)** | `tests/gateway.test.ts` |
| 2 | Invalid / mismatched OAuth CSRF `state` & nonce cookie rejected | **PASS (live + unit)** | `tests/gateway.test.ts` + live `/auth/callback` HTTP 400 check |
| 3 | Replay of consumed OAuth `state` rejected | **PASS (unit)** | `tests/gateway.test.ts` |
| 4 | Callback HTML posts strictly to `window.location.origin`, zero tokens | **PASS (unit)** | `tests/gateway.test.ts` |
| 5 | Live Google OAuth round-trip | **BLOCKED** | Requires `GOOGLE_OAUTH_CLIENT_ID` & `GOOGLE_OAUTH_CLIENT_SECRET` |
| 6 | Live GitHub OAuth round-trip | **BLOCKED** | Requires `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` |
| 7 | Live GitHub RFC 8628 Device Flow | **BLOCKED** | Requires `GITHUB_CLIENT_ID` |
| 8 | Encrypted AES-256-GCM credential blob storage & stripped API view | **PASS (unit)** | `tests/gateway.test.ts` |
| 9 | Ownership isolation (`user` non-shared vs `platform`) | **PASS (unit)** | `tests/gateway.test.ts` |
| 10 | Expiring token detection (`isTokenExpiringSoon`) | **PASS (unit)** | `tests/gateway.test.ts` |
| 11 | Single-flight refresh lock (3 concurrent calls → 1 upstream fetch) | **PASS (unit)** | `tests/gateway.test.ts` |
| 12 | Quota reservation guard prevents concurrent overspend | **PASS (unit)** | `tests/gateway.test.ts` |
| 13 | HTTP 429 triggers `RATE_LIMITED` temporary cooldown | **PASS (unit)** | `tests/gateway.test.ts` |
| 14 | HTTP 401/`invalid_grant` triggers `AUTH_REVOKED` (no blind retry) | **PASS (unit)** | `tests/gateway.test.ts` |
| 15 | Rotation skips revoked and disabled accounts with `SKIPPED` trace | **PASS (unit)** | `tests/gateway.test.ts` |
| 16 | Rotation strategies (`quota_aware_priority`, `least_recently_used`, `health_based`) | **PASS (unit)** | `tests/gateway.test.ts` |
| 17 | `weighted_round_robin` cycles eligible credentials proportional to weight | **PASS (unit)** | `tests/gateway.test.ts` (4:2 ratio across weights 2:1) |
| 18 | Disconnected/deleted credential immediately excluded from pool | **PASS (unit)** | `tests/gateway.test.ts` |
| 19 | Explicit CLI import validates `gemini_cli` & `opencode` JSON | **PASS (unit)** | `tests/gateway.test.ts` |
| 20 | `alo-free-coding` alias blocks `paid_hosted` & non-tool-calling models | **PASS (unit)** | `tests/gateway.test.ts` |
| 21 | Post-connect credential validation endpoint requires admin auth | **PASS (live)** | `POST /admin/credentials/:id/validate` returns 401 unauthenticated |
| 22 | Usage / request logs record `selectedCredentialId` & `selectedCredentialLabel` | **PASS (unit)** | `server.ts` inference logging + `LogsView.tsx` + `tests/gateway.test.ts` |
| 23 | Streaming chat completion over `alo-free` without mid-stream model switch | **PASS (live)** | Real SSE stream verified via `/api/playground/run` (`gemini:gemini-helium`) |
| 24 | Live multi-provider rotation across 2+ live accounts | **BLOCKED** | Requires 2+ live configured provider credentials |
| 25 | Production Ubuntu deployment (`api.alolabs.net`) & TLS verification | **BLOCKED** | Sandbox container only; Ubuntu host SSH/DNS not mounted |
