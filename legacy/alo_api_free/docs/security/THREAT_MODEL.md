# Threat Model (Directive §9)

## Assets
Provider credentials & API keys (crown jewels); admin sessions; gateway
state (users, keys, quota ledger, audit); Code Agent workspaces (operator
code); integration endpoint configs; service availability (provider quota
burn is an asset-loss vector).

## Actors
Unauthenticated internet client; malicious/compromised API-key holder;
hostile website in operator's browser; malicious upstream provider
endpoint (SSRF bait); malicious workspace content (npm scripts); insider
with admin session (trusted — out of scope except actions must be
audit-logged and, for AgentOS, approval-gated).

## Trust boundaries
1. Internet → reverse proxy → Express (authn/z at every route family).
2. Gateway → provider upstreams (safe-fetch client; secrets only to the
   configured provider origin; auth stripped cross-origin on redirects).
3. Gateway → Code Agent workspaces (contained FS; fixed argv; no shell).
4. Gateway → integration workers (admin-configured; loopback by hostname;
   metadata blocked).
5. Browser storage (admin token in memory only — no persistence theft).

## STRIDE by surface

| Surface | S | T | R | I | D | E | Key controls |
|---|---|---|---|---|---|---|---|
| `/v1/*` inference | API-key auth, timing-safe hash compare | — | Request logs bind key+model+status | No secret echo; redacted logs | RPM/daily limits, concurrency, timeouts, circuit breakers | Key scopes/allowlist/paid-gate | F-01/F-03/F-08 tests |
| `/admin/*` | Bearer sessions, scrypt, dummy-verify | State writes atomic+fsync | Audit events on mutations | Public/admin overview split | Login/claim throttles, 429s | requireAdmin on every route (401 tested) | F-02/F-10 tests |
| `/api/account/*` | User sessions | — | Submissions/saved audited | Public payloads minimal | Rate limits (fixed F-03) | Account scoping by session | http tests |
| SPA/static | — | CSP prevents script injection shaping | — | Headers; no directory listing | JSON 404 vs HTML confusion fixed | frame-ancestors none | header tests |
| Outbound fetch | — | DNS-rebinding re-check at connect | — | Auth strip on cross-origin redirect | Timeouts everywhere | Private/metadata blocking (v4+v6+mapped) | modules tests |
| Code Agent | Admin auth | Path containment on every op | Every run audit-logged w/ evidence | Caps (1 MiB files, 64 KiB output) | Command timeouts, no shell | Approval gate for AgentOS path; allowlist only | platform tests |
| Jobs/AgentOS | Admin auth | Terminal approval state machine | Runs/steps/decisions persisted | Result excerpts capped | Deadlines, depth bounds, attempt caps | Delegate depth ≤2; agents cannot self-approve gated tools | agentos2 tests |
| Media endpoints | API-key auth | Policy+allowlist model selection | Capability requests logged | Upstream errors sanitized to envelope | 5 MB/25 MB response caps, 60 s timeout | Paid gate applies | media tests |
| Specialty providers (ElevenLabs TTS, Tavily search) | Server-held keys only (env or encrypted store); client `api_key` in search bodies dropped | Host allowlist (`api.elevenlabs.io`, `api.tavily.com`); voice-id charset check blocks path injection; search body rebuilt from field whitelist | Capability requests logged; upstream usage not yet in quota ledger | Upstream errors sanitized; 2 MB JSON cap | Client disconnect aborts upstream fetch (mutation-tested); 60 s timeout | search kind never chat- or pass-through-eligible | `tests/specialty.test.ts` |
| Alerts (`/admin/alerts*`) | Admin session (requireAdmin) | Strict Zod rule patch (unknown fields rejected) | Audited open/resolve/rule changes; failed logins audited without password | Webhook URL and secrets never returned; channel names only | Bounded history (200), bounded signal counters, 30-min reminder cooldown | Webhook must be HTTPS and pass the SSRF-safe client | `tests/alerts.test.ts` |
| Security headers / CORS | — | Exact-match origin; `Vary: Origin` on every response | — | CSP, nosniff, frame-ancestors none; HSTS in production only | JSON 413/400/404 envelopes | — | `tests/webSecurity.test.ts` |
| Backup/restore | Admin auth | Zod-validated restore payloads | Audit on restore | Secrets stay encrypted | — | — | hardening tests |

## Abuse cases explicitly considered
- Quota burn via unauthenticated or stolen-key inference → auth + RPM +
  daily token limits + ledger visibility (F-01, quota engine).
- SSRF via provider baseUrl pointing at `169.254.169.254` or `localhost`
  admin services → create-time DNS validation + fetch-time re-checks,
  redirects revalidated, embedded credentials rejected (F-08).
- Browser-based attacks on the dashboard → exact-match CORS, CSP,
  frame-ancestors none, bearer-header auth (no cookie CSRF), memory-only
  tokens (F-05/F-06/F-20/F-21).
- Malicious workspace weaponizing the agent → containment + fixed argv +
  approvals + audit (F-16 accepted residual: npm scripts run by design).
- Approval bypass (agent escalating itself) → registry-side requiresApproval
  flags; agents cannot mint approvals; terminal decisions (F-13).
- Log/ledger tampering via API → append-only ledger, no update/delete
  endpoints for history (F-22 windows are retention-capped, not mutable).

## Residual risk statement
Single-instance JSON persistence (F-15) bounds availability/scale claims;
workspace script execution (F-16) is the feature's purpose, gated but real;
loopback probes (F-17) trust admin config. No external penetration test has
been performed — this model covers the tested scope in SECURITY_FINDINGS.md.
