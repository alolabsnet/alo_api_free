# Dependency & License Register

**Date:** 2026-12-28 · Verified via GitHub API + `LICENSE` file inspection where noted.

## External projects

| Project | URL (verified) | License (verified) | Use in ALO platform | Replacement strategy |
|---|---|---|---|---|
| OmniRoute | `github.com/cheaper-inference/OmniRoute` (prompt's `BlockRunAI/omniroute` does **not** resolve) | MIT | Behavioural reference for routing/quota/coding-client compat | ALO-owned router (`src/server/router.ts`) is the implementation; OmniRoute is not a runtime dependency |
| OpenRouter | `openrouter.ai` | Commercial API (not OSS) | API-shape reference only; public $0 catalog sync in free-agent loop | Remove catalog sync if terms change; inference never depends on it |
| LiteLLM | `github.com/BerriAI/litellm` | MIT (core); enterprise dir separate | Optional upstream provider + config export | Gateway speaks to it only as an OpenAI-compatible upstream; can be dropped without code changes |
| vLLM | upstream | Apache-2.0 (verify current release before pinning) | Optional local OpenAI-compatible upstream | Any OpenAI-compatible local server can replace it |
| Ollama | upstream | MIT (verify before pinning) | Optional local upstream | Same as above |
| llama.cpp | upstream | MIT (verify before pinning) | Optional local upstream via server endpoint | Same as above |
| Repo A `don-t-know` | `github.com/aloeducation-org-crm/don-t-know` | **None detected** | None (blocked) | n/a until licensed |
| Repo B `ALO-SMS-Gateway` | `github.com/tech360uk-a/ALO-SMS-Gateway` | **None detected** | None (blocked); future API adapter only | n/a until licensed |

## npm dependencies (this repo)

Runtime and dev dependencies are declared in `package.json` (React 19,
Express 4, `@google/genai`, zod, cookie-parser, multer, etc.) and pinned by
`package-lock.json`. **Fix applied 2026-12-28:** the manifest referenced
`cookie-parser`, `@types/cookie-parser`, `zod` absent from the lockfile, and
the lockfile carried `jsdom`/`@types/jsdom` absent from the manifest
(breaking `npm ci` and the DOM test harness respectively). Both are now
declared and locked consistently; `npm ci` verified exit 0.

`npm audit` at install reported **9 vulnerabilities (1 moderate, 8 high)**.
Do not ship until `scripts/audit-gate.mjs` (critical/high gate) passes on
the release candidate; remediation may require version bumps — record them
here when done.

## Policy

- No new dependency without: purpose, license, operational cost, and
  replacement strategy recorded in this register.
- No code import from unlicensed repositories, however convenient.
- Prefer adapters at provider boundaries so any upstream can be swapped
  without consumer changes (master prompt §5).
