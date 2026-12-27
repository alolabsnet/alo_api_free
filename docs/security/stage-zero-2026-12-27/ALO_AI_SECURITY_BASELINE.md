# ALO AI — Security Baseline

Baseline for branch `arena/e97b5042-alo-api-free` at `a47925a`. Each control states its evidence. "NOT TESTED" means the control exists or is required but was not exercised.

## Authentication and sessions

| Control | Requirement | Status | Evidence |
|---|---|---|---|
| Admin token required in production | Fail closed | IMPLEMENTED | 503 when unset; `auth.ts` `verifyAdminToken` |
| Admin token strength | ≥16 characters | IMPLEMENTED | `auth.ts` |
| Session cookie flags | HttpOnly, SameSite=Strict, Secure (prod), 12h | IMPLEMENTED | `server.ts` `/api/session` |
| Constant-time token comparison | Timing safety | NOT TESTED | Not reviewed in this pass |
| Login brute-force lockout | Per-client lockout | IMPLEMENTED (single process) | `loginThrottle.ts`; `hardening.test.ts` |
| Unguarded routes | Only session and health | IMPLEMENTED | 41 `/api` routes checked; 3 unguarded (session ×2, health) |
| Gateway client keys | Scoped, quota-bound | IMPLEMENTED | `gatewayStore` key scopes; `gatewayStore.test.ts` |

## Transport and headers

| Control | Status | Evidence |
|---|---|---|
| HSTS in production | IMPLEMENTED (tested locally) | `hardening.test.ts`. Live TLS NOT TESTED |
| CSP | PARTIAL | `buildCsp` drops `unsafe-eval` in production. Full directive review NOT TESTED |
| X-Content-Type-Options nosniff | IMPLEMENTED | `hardening.test.ts` |
| Referrer-Policy | IMPLEMENTED | `server.ts` |
| CORS allowlist | IMPLEMENTED | `corsPolicy.ts`; `CORS_ALLOWED_ORIGINS` |
| CSRF token | MISSING (SameSite=Strict only) | SF-011 |
| Request correlation | IMPLEMENTED | `X-Request-Id` tests |

## Secrets and data at rest

| Control | Status | Evidence |
|---|---|---|
| Provider credentials encrypted (AES-256-GCM) | IMPLEMENTED | `gatewayStore.ts`; `credentials.test.ts` |
| Master key source precedence | PARTIAL | Key file overrides `ALO_GATEWAY_SECRET` when both exist (warned) |
| Key rotation | FAIL | Documented, not implemented (SF-007) |
| Store file mode 0600 | IMPLEMENTED | Atomic write with mode |
| Corruption safety | IMPLEMENTED | `persistenceRecovery.test.ts` |
| Backups exclude `.env` and secrets | IMPLEMENTED | `alo-gateway backup` smoke test |
| Secrets not in Git | IMPLEMENTED | Pattern scan (SF-019) |
| Logs redact credentials | PARTIAL | Redaction helper exists (`redact.ts`); coverage of all log sites NOT TESTED |

## Outbound (SSRF)

| Control | Status | Evidence |
|---|---|---|
| Private and link-local ranges blocked (IPv4, IPv4-mapped IPv6, IPv6) | IMPLEMENTED | `ssrf.ts` |
| DNS pinned at connect time | IMPLEMENTED | `outboundTransport.ts` custom lookup |
| Redirects revalidated; credentials stripped cross-origin | IMPLEMENTED | `safeFetch.ts` |
| Private upstreams disabled by default | IMPLEMENTED | `ALO_ALLOW_PRIVATE_UPSTREAM=false` |

## Code execution

| Control | Status | Evidence |
|---|---|---|
| Sandbox timeout (10 s SIGKILL) | IMPLEMENTED | `sandboxRunner.ts` |
| Sandbox heap cap | IMPLEMENTED | `sandboxRunner.ts` |
| Container or seccomp isolation | MISSING | SF-015 |
| Per-agent permissions and tool limits | MISSING | No AgentOS governance layer |

## Supply chain and CI

| Control | Status | Evidence |
|---|---|---|
| Dependency audit clean | FAIL | 9 prod vulnerabilities (SF-008) |
| Actions pinned to SHA | FAIL | Tag pins (SF-010) |
| Deploy gated by approval | FAIL | Auto-deploy on `main` (SF-009) |
| Non-root container | IMPLEMENTED | `Dockerfile` `USER alo`. Build NOT TESTED |
| Lockfile present and `npm ci` used | IMPLEMENTED | Verified in consolidation |

## Gate B (Security) status

**FAIL.** Mandatory items open: SF-008, SF-009, SF-010, SF-007. Gate B cannot pass until these are closed or formally accepted by the owner.
