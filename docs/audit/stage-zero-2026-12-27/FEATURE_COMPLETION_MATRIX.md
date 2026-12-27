# ALO AI — Feature Completion and Master Requirement Matrix

Branch `arena/e97b5042-alo-api-free` at `a47925a`. Date 2026-12-27.

Status vocabulary: **IMPLEMENTED** (code exists AND an automated test exercises it), **PARTIAL** (some code or tests, gaps remain), **MISSING** (no code), **FAIL** (code exists and is wrong, or a documented claim is false), **NOT TESTED** (not exercised here), **BLOCKED** (needs owner approval, credentials, or a decision).

A UI page, route, or config key alone is never IMPLEMENTED.

## A. Gateway (Gate C)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| GW-001 | P0 | Canonical base `https://api.alolabs.net/v1` | PARTIAL | Constant `CANONICAL_ALO_BASE_URL` (`gatewayStore.ts`). Live endpoint NOT TESTED. |
| GW-002 | P0 | OpenAI-compatible `/v1/chat/completions` (non-streaming) | PARTIAL | Route exists; failover and ledger tests pass. Real provider calls NOT TESTED. |
| GW-003 | P0 | Real token streaming (SSE) | FAIL | Upstream `stream: false`; output is sliced into 48-char chunks after completion (`gatewayRouter.ts` ~257). |
| GW-004 | P0 | Client disconnect and cancellation propagate upstream | MISSING | No AbortController or close handler in gateway path. |
| GW-005 | P0 | Request IDs | IMPLEMENTED | `hardening.test.ts` (4 HTTP tests); `requestContext.test.ts`. |
| GW-006 | P1 | OpenAI-shaped error normalization | PARTIAL | `request_id` added to error bodies; full error-schema conformance NOT TESTED. |
| GW-007 | P1 | `/v1/models` | PARTIAL | Route exists; contract test NOT TESTED. |
| GW-008 | P1 | `/v1/embeddings`, `/v1/images/generations`, `/v1/audio/*`, `/v1/videos/generations` | PARTIAL | Routes exist; per-provider support NOT TESTED. |
| GW-009 | P0 | Per-key token quota and USD budget, enforced under concurrency | PARTIAL | Reservations fixed (`capacityReservation.test.ts`). In-process only (REM-009). |
| GW-010 | P0 | In-flight concurrency limit | MISSING | No counter or semaphore (REM-002). |
| GW-011 | P1 | `/v1` rate limiting (per IP and per key) | PARTIAL | Per-key RPM in memory (`keyRpmBuckets`). No pre-auth per-IP limit (REM-003). |
| GW-012 | P0 | Durable store with corruption safety | IMPLEMENTED | `persistenceRecovery.test.ts`. Single file, single process. |
| GW-013 | P1 | Horizontal scale with shared state | MISSING | Not claimed. REM-009. |
| GW-014 | P1 | Usage ledger with request id | IMPLEMENTED | Failover test asserts one ledger row with `failover` status. |
| GW-015 | P1 | Accurate cost accounting for paid models | PARTIAL | Tier fix tested (`tierClassification.test.ts`). Price table accuracy NOT TESTED. |
| GW-016 | P1 | Failover across accounts, with unhealthy marking | PARTIAL | `failover.test.ts` (4 pass). A generic circuit breaker exists (`src/core/utils/resilience.ts`) but the gateway engine does not use it. |
| GW-017 | P2 | Health endpoints | IMPLEMENTED | `/healthz` tested. |
| GW-018 | P2 | Graceful shutdown with drain | NOT TESTED | Not verified. |

## B. Router (Gate D)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| RT-001 | P0 | `alo-*` stable aliases (`alo-auto`, `alo-free`, `alo-coding`, `alo-reasoning`, `alo-fast`, `alo-image`, `alo-video`, `alo-audio`, `alo-local`) | PARTIAL | Defined in `getDefaultCombos`. Each alias's routing to a live provider NOT TESTED. |
| RT-002 | P0 | `alo/*` combos (`alo/coding-free-cascade`, `alo/reasoning-pro`, `alo/ultra-fast`, `alo/vision-omni`) | PARTIAL | Defined. Routing NOT TESTED. |
| RT-003 | P0 | `alo-free` never falls back to paid providers | NOT TESTED | `allowPaidFallback: false` is set; no test asserts it. |
| RT-004 | P1 | Unknown model names fail with a clear error | FAIL | Unknown names and any name containing `/` route to openrouter (`inferProviderFromModel`). Silent provider selection. |

## C. Providers (Gate D)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| PV-001 | P0 | Provider registry (24 ids) | IMPLEMENTED | `providerRegistry.ts`. |
| PV-002 | P0 | Live verification of any provider with real credentials | NOT TESTED | No authorized credentials. Do not claim any provider works live. |
| PV-003 | P1 | Mocked tests per provider | PARTIAL | 12 of 24 ids have no test reference: gemini-openai, nvidia, deepseek, xai, huggingface, cerebras, together, opencode, vllm, lmstudio, elevenlabs, tavily. (grep by id, not exhaustive.) |
| PV-004 | P1 | Explicit dispatch for each provider | PARTIAL | Explicit branches seen for openrouter, google, anthropic, elevenlabs, deepseek. Others unverified. |
| PV-005 | P1 | Protocol translation (OpenAI, Anthropic, Gemini) | PARTIAL | `translator.ts` exists; conformance NOT TESTED. |

## D. Security (Gate B)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| SEC-001 | P0 | Admin auth fails closed in production | IMPLEMENTED | 503 when unset; tests. |
| SEC-002 | P0 | Session cookie hardening | IMPLEMENTED | HttpOnly, SameSite=Strict, Secure in prod. |
| SEC-003 | P0 | Login brute-force protection | IMPLEMENTED | `loginThrottle.test.ts`, `hardening.test.ts`. In process only. |
| SEC-004 | P0 | Credentials encrypted at rest | IMPLEMENTED | AES-256-GCM; `credentials.test.ts`. |
| SEC-005 | P0 | Credential key rotation | FAIL | Documented, not implemented (REM-010, REM-011). |
| SEC-006 | P1 | SSRF protection | IMPLEMENTED | `ssrf.ts`, `outboundTransport.ts`, `safeFetch.ts`. Not externally tested. |
| SEC-007 | P1 | HSTS in production | IMPLEMENTED | Tested locally. Live NOT TESTED. |
| SEC-008 | P1 | CSRF protection beyond SameSite | MISSING | REM-008. |
| SEC-009 | P1 | Dependency audit clean | FAIL | 9 prod vulnerabilities (REM-004). |
| SEC-010 | P1 | Actions pinned to SHA | FAIL | REM-006. |
| SEC-011 | P1 | Deploy requires approval | FAIL | Auto-deploy on `main` (REM-005). |
| SEC-012 | P1 | Sandbox isolation for untrusted code | PARTIAL | Process-level only (REM-007). |
| SEC-013 | P2 | Non-root container | IMPLEMENTED | `Dockerfile` `USER alo`. Build NOT TESTED. |
| SEC-014 | P1 | Secret scan clean | IMPLEMENTED | Pattern scan (one fake fixture). |
| SEC-015 | P2 | Log redaction across all sites | PARTIAL | REM-014. |

## E. Reliability (Gate I)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| REL-001 | P0 | Atomic persistence | IMPLEMENTED | temp file and rename; `.bak` refresh. |
| REL-002 | P0 | Multi-process write safety | MISSING | In-process `writeChain` only. |
| REL-003 | P1 | Backups with restore | PARTIAL | `alo-gateway backup` smoke-tested. Restore drill NOT TESTED. Backup excludes `.env` by design. |
| REL-004 | P1 | Recovery on corruption | IMPLEMENTED | Quarantine and `.bak` restore; one commit back, not point-in-time. |
| REL-005 | P2 | Storage failure yields redacted 500 | IMPLEMENTED | `asyncResilience.test.ts`. |

## F. AgentOS (Gate E)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| AG-001 | P0 | Agent registry (persistent) | MISSING | No registry found. |
| AG-002 | P0 | Per-agent permissions | MISSING | None found. |
| AG-003 | P0 | Tool-call limits and concurrency limits | MISSING | None found. |
| AG-004 | P0 | Approval gates for risky actions | MISSING | No approval queue in UI or backend (0 hits for Approval Queue). |
| AG-005 | P0 | Escalation prevention | MISSING | None found. |
| AG-006 | P1 | Agent and swarm backend | PARTIAL | `src/core/agents`, `src/core/swarm` (~1,700 lines). Governance absent. |
| AG-007 | P1 | AgentOS UI | MISSING | No page. |

## G. Coding Agent (Gate F)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| CA-001 | P0 | Sandboxed code execution | PARTIAL | `sandboxRunner.ts`: 10 s kill, heap cap. See SEC-012. |
| CA-002 | P1 | Workspace file operations | PARTIAL | `/api/codebase` exists. Path-safety tests exist (`paths.ts`). Coverage NOT TESTED end-to-end. |
| CA-003 | P1 | Verify and run loop | PARTIAL | Routes exist. End-to-end NOT TESTED. |

## H. Control Center (Gate H)

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| CC-001 | P1 | 28 required sections | FAIL | 11 top-level tabs found (`Sidebar.tsx`). |
| CC-002 | P1 | Approval Queue | MISSING | 0 files. |
| CC-003 | P1 | Background Jobs | MISSING | 0 files. |
| CC-004 | P1 | System Health | MISSING | 0 files. |
| CC-005 | P1 | Security Center | MISSING | 0 files. |
| CC-006 | P1 | Image Studio | MISSING | 0 files. |
| CC-007 | P1 | AgentOS page | MISSING | See AG-007. |
| CC-008 | P2 | Document signing | MISSING | Re-checked: the only "signing" hits are session-cookie signing in `server.ts`, not document signing. Legal validity would require jurisdiction-specific verification and is NOT CLAIMED. |

## I. Integrations (Gate G)

None of the seven projects exists in this repository. Status for each is MISSING. No integration is claimed.

| ID | Project | Status | Evidence |
|---|---|---|---|
| INT-01 | Pocket TTS | MISSING | 0 references in repository. |
| INT-02 | V2 | MISSING | 0 references. |
| INT-03 | PhotoCraft | MISSING | 0 references. |
| INT-04 | FluidVoice | MISSING | 0 references. |
| INT-05 | Freefall | MISSING | 0 references. |
| INT-06 | AFFiNE | MISSING | 0 references. |
| INT-07 | SignuDoc | MISSING | 0 references. Legal validity of signatures is NOT claimed. |

## J. Observability, docs, tests, CI, release

| ID | Pri | Requirement | Status | Evidence / gap |
|---|---|---|---|---|
| OBS-001 | P1 | Audit log | PARTIAL | `server.ts` audit log exists. Coverage NOT TESTED. |
| OBS-002 | P1 | Metrics export | MISSING | Not found. |
| DOC-001 | P0 | Accurate OpenAPI spec | FAIL | 38 of 45 documented paths do not exist (REM-013). |
| DOC-002 | P1 | Env var governance | FAIL | 6+ undocumented, 2 dead (REM-010). |
| DOC-003 | P1 | Integration status per project | IMPLEMENTED | Section I of this file. |
| TST-001 | P0 | Unit tests | IMPLEMENTED | 246 pass, 4 documented todo. |
| TST-002 | P0 | Integration tests | IMPLEMENTED | 87 pass. |
| TST-003 | P0 | Gateway failover tests | IMPLEMENTED | 4 pass. |
| CI-001 | P1 | CI on pull requests | PARTIAL | `ci.yml` runs on `main` pushes and pull requests. This branch has no open PR, so no remote CI run exists for `a47925a`. Local equivalents pass (see FULL_REPOSITORY_AUDIT §3). |
| REL-006 | P0 | Docker image builds and runs | NOT TESTED | Docker not run. Must not be claimed as passing. |
| REL-007 | P0 | Production deploy | BLOCKED | Not authorized. Owner approval required. |

## Gate status

| Gate | Area | Status | Reason |
|---|---|---|---|
| A | Repository | PARTIAL | Audit in progress; this directory is the deliverable. |
| B | Security | FAIL | SEC-005, SEC-009, SEC-010, SEC-011. |
| C | Gateway | FAIL | GW-003 (no real streaming), GW-004, GW-010. |
| D | Providers and routing | FAIL | RT-003 NOT TESTED, RT-004 FAIL, PV-002 NOT TESTED. |
| E | AgentOS | FAIL | AG-001 through AG-005 MISSING. |
| F | Coding Agent | PARTIAL | Sandbox partial; no end-to-end test. |
| G | Integrations | FAIL | 0 of 7 present. |
| H | Control Center | FAIL | CC-001, CC-002 through CC-006 MISSING. |
| I | Reliability | FAIL | REL-002 MISSING. |
| J | Release | BLOCKED | Owner approval, Docker NOT TESTED, deploy workflow issue. |

**No gate is declared PASSED.**
