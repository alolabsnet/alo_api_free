# ALO AI — Threat Model

Scope: the gateway (`/v1`), the admin control plane (`/api/*`, `/api/gateway`), the stored provider credentials, and the sandbox and agent surfaces. Method: STRIDE over the trust boundaries in `docs/audit/stage-zero-2026-12-27/ARCHITECTURE_MAP.md`.

## Assets

1. Provider API credentials (encrypted at rest).
2. ALO client keys and their quota and budget.
3. Usage ledger and billing-relevant cost data.
4. Admin session and admin token.
5. Host filesystem and network reachable from the sandbox.

## Trust boundaries

- B1: Internet → Express (`/v1`, `/api`).
- B2: Browser → admin session.
- B3: Server → upstream providers (outbound).
- B4: Server → sandbox child process.
- B5: Server → JSON store on disk.

## Threats

| # | Category | Threat | Boundary | Mitigation | Residual risk |
|---|---|---|---|---|---|
| T1 | Tampering / DoS | Corrupt or torn store write wipes credentials | B5 | Quarantine, `.bak` restore, fail closed (SF-001) | Recovery is one commit back, not point-in-time |
| T2 | Repudiation / Elevation | Concurrent requests exceed quota or budget | B1 | In-flight reservations (SF-002) | Per process only; multi-instance NOT SAFE |
| T3 | Spoofing | Brute force of admin token | B2 | Lockout (SF-004) | In-memory; resets on restart; attacker with many IPs not limited |
| T4 | Information disclosure | Upstream error reflects internal paths or keys | B3 | Redacted 500 (tested) | Other log sites NOT TESTED |
| T5 | Spoofing | SSRF via provider base URL | B3 | `ssrf.ts`, DNS pinning, redirect revalidation | Strong; not externally pen-tested |
| T6 | Tampering | Cross-site request forging admin actions | B2 | SameSite=Strict | No token; relies on browser support (SF-011) |
| T7 | Elevation of privilege | Sandboxed code escapes to host | B4 | Process limits only (SF-015) | **High for untrusted code.** Do not expose sandbox to untrusted tenants |
| T8 | Denial of service | Slow upstream exhausts connections | B1 | Per-key RPM only | No in-flight cap (SF-013), no pre-auth /v1 limit (SF-012) |
| T9 | Denial of service | Client disconnect leaves upstream work running | B1 | None | Cost leak on abandoned requests (SF-014) |
| T10 | Tampering | Compromised dependency | Supply chain | Lockfile, `npm ci` | 9 known vulns (SF-008); unpinned actions (SF-010) |
| T11 | Tampering | Merge to `main` deploys unreviewed code | CI/CD | None | **High.** Auto-deploy (SF-009) |
| T12 | Information disclosure | Secrets committed | Repo | Pattern scan clean | Manual review only |
| T13 | Spoofing | Operator loses master key; credentials unrecoverable | B5 | Documented separate storage of secrets | Backups alone cannot decrypt (by design) |
| T14 | Tampering | Two processes write the same store | B5 | In-process lock only | **High if scaled out.** Horizontal scale NOT claimed (SF-016) |
| T15 | Repudiation | Unattributed usage | B1 | Ledger with `requestId` | Ledger is a JSON store, not an append-only audit |

## Out of scope for this model

Physical access to the host, the hosting provider, Cloudflare, DNS, and production secret stores. Changes to these are not authorized for this directive.
