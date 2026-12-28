# Licensing

**Date:** 2026-12-28 · Detail: `docs/audit/DEPENDENCY_AND_LICENSE_REGISTER.md`
and `docs/audit/REUSE_DECISIONS.md`. This file is the short policy record.

## This repository

`alo_api_free` (ALO Labs). No top-level `LICENSE` file was verified in this
engagement — **action for maintainers:** publish the intended license
explicitly. Until then, treat the code as all-rights-reserved by ALO Labs
and do not redistribute outside authorized channels.

## External projects (verified 2026-12-28 via GitHub API)

| Project | License | Position |
|---|---|---|
| OmniRoute (`cheaper-inference/OmniRoute`) | MIT | Reference/adapt allowed with attribution; prompt's `BlockRunAI/omniroute` URL does not resolve — do not cite it |
| LiteLLM (`BerriAI/litellm`) | MIT core; `litellm/enterprise/` separately licensed | Core usable; enterprise code excluded |
| OpenRouter | Commercial API | Reference only; no runtime dependency |
| vLLM / Ollama / llama.cpp | Verify per release before pinning | Optional local upstreams only |

## ALO repositories with NO license — hard rule

- `aloeducation-org-crm/don-t-know` (Repo A): **no license detected → BLOCKED**
- `tech360uk-a/ALO-SMS-Gateway` (Repo B): **no license detected → BLOCKED**

Absence of a license means *no permission to copy*, even between ALO-owned
accounts without a written grant. No code from either repository was copied
in this engagement. Clearance path: rights holder publishes a LICENSE or a
written authorization naming scope (use/modify/redistribute), recorded in
`docs/audit/REUSE_DECISIONS.md`, before any reuse is revisited.

## npm dependencies

Declared in `package.json`, pinned in `package-lock.json`. Any new
dependency requires a register entry (purpose, license, cost, replacement).
`npm audit` highs must be cleared via `scripts/audit-gate.mjs` before release.
