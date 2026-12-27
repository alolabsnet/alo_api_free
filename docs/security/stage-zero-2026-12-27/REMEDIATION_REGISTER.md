# ALO AI — Remediation Register

Each item links to a finding in `docs/audit/stage-zero-2026-12-27/SECURITY_FINDINGS.md`. Priority: P0 blocks release, P1 blocks Gate B or C, P2 hardening, P3 hygiene.

| ID | Pri | Finding | Action | Owner decision needed | Verification required | Status |
|---|---|---|---|---|---|---|
| REM-001 | P0 | SF-014 | Propagate client disconnect to upstream via AbortController; real upstream streaming | No | Tests: disconnect aborts upstream; ledger records cancel | OPEN |
| REM-002 | P0 | SF-013 | Global and per-key in-flight cap with 429 and Retry-After | No | Concurrency test with N+1 requests | OPEN |
| REM-003 | P1 | SF-012 | Pre-auth per-IP limit and per-key limit on `/v1` | No | Flood test returns 429 | OPEN |
| REM-004 | P1 | SF-008 | Upgrade cheerio and transitive parse5/htmlparser2 packages | Yes: semver-major impact | `npm audit` clean; full test suite; scraper regression | OPEN |
| REM-005 | P1 | SF-009 | Gate deploy behind a protected environment with required reviewer, or move to manual dispatch | **Yes: owner** | Workflow review; no deploy occurs on merge | OPEN |
| REM-006 | P2 | SF-010 | Pin actions to full commit SHAs | No | Workflow lint; CI green | OPEN |
| REM-007 | P2 | SF-015 | Document sandbox as process-level; add container isolation before any untrusted use | Yes: scope decision | Escape tests in isolated environment | OPEN |
| REM-008 | P2 | SF-011 | Add CSRF token on state-changing admin routes | No | Test: POST without token rejected | OPEN |
| REM-009 | P1 | SF-016 | Shared state (database or Redis) before any multi-instance claim; separate migration plan with backup, rollback and approval | **Yes: owner approval for migration** | Two-process concurrency test; rollback rehearsal | OPEN |
| REM-010 | P1 | SF-007, SF-017 | Either implement `ALO_GATEWAY_PREVIOUS_SECRET` rotation or remove it from `.env.example`; remove `ALO_SANDBOX_FS_ROOT`; document all 42 code variables | No | Env audit script shows 0 gaps | OPEN |
| REM-011 | P1 | Key rotation | Implement master-key rotation with re-encryption and rollback | Yes: approval before running on real data | Rotation test on copy of store | OPEN |
| REM-012 | P2 | Tests | Add provider tests for the 12 provider ids with no test reference | No | Mocked upstream per provider | OPEN |
| REM-013 | P2 | Docs | Regenerate `docs/api/openapi.yaml` from real routes; add a CI check that fails on drift | No | Drift check passes | OPEN |
| REM-014 | P3 | Logs | Audit all log sites for credential redaction | No | Redaction test over log output | OPEN |

## Closed in `a47925a`

- SF-001 corrupt store data loss (REM not needed; FIXED with tests).
- SF-002 quota overspend within one process (FIXED with tests; multi-process remains REM-009).
- SF-003 paid model tier (FIXED with tests).
- SF-004 login brute force (FIXED with tests; in-process).
- SF-005 HSTS (FIXED with tests).
- SF-006 request IDs (FIXED with tests).
