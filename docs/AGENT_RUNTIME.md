# Agent Runtime

**Date:** 2026-12-28 · **Status: PARTIAL.** This doc separates what exists
(verified in code) from the master-prompt target design. Nothing here may
be marketed as production agent infrastructure until the acceptance items
at the bottom pass.

## Principle: Brain / Hands / Harness / Session / Sandbox

- **Brain** = model via the unified `/v1` pipeline (replaceable).
- **Hands** = tools (`src/server/platform.ts` registry, `src/core/tools/*`).
- **Harness** = orchestration (AgentOS in `src/server/agentOs.ts`,
  `platformRoutes.ts` runs; client-side experiments in `src/core/agents/*`,
  `src/core/swarm/*`).
- **Session** = durable run records in the state store (survive restart for
  platform runs/jobs; in-memory pieces do not).
- **Sandbox** = Code Agent workspaces (`src/server/codeAgent.ts`:
  path-contained, fixed-argv allowlist, no shell, independent verify run)
  and `src/core/security/sandboxRunner.ts` (Node permission model).

## What exists today

| Piece | Evidence | Status |
|---|---|---|
| AgentOS runs: create/cancel, deadlines, approval-gated tools, delegation | `src/server/agentOs.ts`, `/admin/platform/runs*`, approvals API | PARTIAL (unit-tested core) |
| Background jobs (durable queue, scheduled, restart recovery) | `src/server/jobs.ts` | PARTIAL→PASS for basic queue |
| Code Agent workspaces: create/list/files/run/verify, containment | `src/server/codeAgent.ts`, `/admin/code-agent/*` | PARTIAL |
| Sandbox runner hardening | `src/core/security/sandboxRunner.ts`, `tests/unit/sandboxContainment.test.ts`, `SANDBOX_SECURITY_POLICY.md` | PARTIAL |
| Client-side agents/swarm/planner | `src/core/agents/*`, `src/core/swarm/*` | EXPERIMENTAL (browser-side; most type errors live here) |
| Memory | `src/core/memory/*` (browser), platform collections | PARTIAL — see `docs/MEMORY_ARCHITECTURE.md` |
| MCP Gateway / A2A Connector | — | **BLOCKED: not implemented** (`docs/MCP_A2A.md`) |
| Skills library with validation/promotion | Self-evolution proposals (`src/server/selfEvolutionEngine.ts`) are adjacent, not a Voyager-style skill runtime | BLOCKED as specified |

## Research strategies (§10) — target design, honest status

None of ReAct / LLMCompiler / ReWOO / Tree-of-Thoughts / CodeAct /
Self-Refine / Reflexion is implemented server-side as a selectable,
individually-tested orchestration strategy today. Required design when
built (each as its own module behind the AgentOS harness, each with tests):

- **ReAct:** bounded think→tool→observe loop; tool allowlist per run;
  concise evidence summaries only (never private chain-of-thought);
  step/deadline/cancel bounds enforced by harness, not prompt.
- **LLMCompiler:** plan → DAG → parallel execution of independent nodes;
  **never** parallelize conflicting writes; shared-file writes serialized
  through one integration owner (manager pattern).
- **ReWOO:** planner emits variable-bound task graph first; executor fills
  variables; solver composes the answer; replan only on evidence failure.
- **Tree of Thoughts:** bounded search (depth/candidates/token budget);
  off by default for ordinary requests.
- **CodeAct:** model code runs **only** inside the sandbox service:
  quotas, no egress by default, FS isolation, timeout, output caps,
  audit, human approval for sensitive ops. Never on the gateway host.
- **Self-Refine:** refine only against external evidence (tests, schema,
  lint, tool results) — a critic model's opinion is not evidence (§10.8).
- **Reflexion:** verified failure summaries stored (no secrets/PII) and
  retrieved into later runs of the same tenant/project only.
- **Multi-agent:** manager–worker only. Read-only subagents may run in
  parallel; writes serialized or worktree-isolated; reviewer gets clean
  scoped context; no agent deploys without approval; no agent swarms.

## Acceptance before claiming “Agent Ready” (Gate 3)

Sandbox escape tests, permission-enforcement tests, session-recovery-after-
restart test, cancellation test, MCP authorization test, A2A auth test,
memory cross-tenant isolation test, approval-workflow test — all executed
and recorded in `docs/TEST_REPORT.md`. Currently **NOT TESTED** end-to-end.
