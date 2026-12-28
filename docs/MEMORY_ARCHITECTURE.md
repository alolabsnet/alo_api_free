# Memory Architecture

**Date:** 2026-12-28 · **Status: PARTIAL.** Code today:
`src/core/memory/memoryStore.ts`, `memoryExtractor.ts` (browser-side),
platform memory collections in the state store. This doc records the
target tiering (§10.9–10.12) and what must hold before any tier is trusted.

## Tiers (target)

| Tier | Contents | Persistence | Scope |
|---|---|---|---|
| Working | Current task context handed to the model | Run record only | Single run |
| Session | Events/observations of one agent session | State store (run/event records) | Tenant + project |
| Long-term project | Curated facts/lessons for a project | State store, explicit write path | Tenant + project |
| Knowledge | Retrieved documents/tool evidence with provenance | References, not copies of secrets | Tenant + project |
| Archived | Compacted summaries with provenance links | State store, retention policy | Tenant + project |

## Rules (apply to every tier)

1. **Tenant isolation on every read/write.** Cross-tenant memory access is a
   critical defect; there is no “shared” pool between projects.
2. **Never store secrets** (provider keys, tokens, passwords, SIM/device
   secrets) or sensitive user data in memory, reflections, or summaries.
3. **Context engineering (§10.9):** retrieve relevant memory, prioritize,
   compact long sessions, mask stale observations, summarize with
   provenance, and enforce a token budget. Do not paste whole histories
   into every model call (“lost in the middle” is a real failure mode).
4. **Reflection (§10.12 / Reflexion):** only concise lessons derived from
   *verified* outcomes (tests passed/failed, tool evidence) — not raw
   transcripts, not unverified model self-critique.
5. **Deletion:** memory must be deletable per retention policy; deletion is
   an auditable admin action, scoped to tenant+project.
6. Summaries keep a pointer to source events so a claim can be traced;
   a summary without provenance is not evidence.

## Current gaps (honest)

- Browser-side memory (`src/core/memory/*`) runs in the client and is not a
  server-enforced tenant boundary — do not treat it as such.
- No automated cross-tenant memory isolation test exists yet → **NOT TESTED**.
- Compaction/retrieval quality is unmeasured; no benchmarks recorded.

## Acceptance

Cross-tenant isolation tests, secret-not-stored tests (scan exported state
for key patterns), deletion tests, and a restart-recovery test for session
memory — executed and recorded in `docs/TEST_REPORT.md` before Gate 3.
