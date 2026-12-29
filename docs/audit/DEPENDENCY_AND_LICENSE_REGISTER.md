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

## Addendum 2026-12-28 (second) — user-supplied repositories

Verified via GitHub API on 2026-12-28. "Use" below is the maximum permitted;
default is no use until a per-item decision is recorded in
`REUSE_DECISIONS.md`.

| Project | URL | License (verified) | Use in ALO platform | Replacement strategy |
|---|---|---|---|---|
| Brahma-Ai-Evo | `github.com/titechprabhasolutions/Brahma-Ai-Evo` | **Source-available personal-use v2.0 "Strict Non-Distribution Edition"** (LICENSE file read: personal local non-commercial use only; distribution, redistribution, re-upload/mirroring, derivative distribution and any commercial use expressly prohibited; GitHub API `NOASSERTION`) | **None — code reuse blocked.** Windows desktop assistant (PyQt6/Gemini/MCP, 177★, pushed 2026-12-20). Concepts (sandboxed on-the-fly skill synthesis, auto-heal) are prior art only and must be re-implemented ALO-side if ever wanted | ALO-owned sandbox/CodeAct design in `docs/AGENT_RUNTIME.md`; never fork/vendor/mirror this code into `alo_api_free` |
| atlas | `github.com/papapitufo/atlas` | MIT (LICENSE + `package.json` `license: MIT`, v0.9.0) | Reference / optional dev tool only: Claude Code / pi coding-agent plugin that visualizes a codebase as nested boxes + flows + git timeline (1,017★, pushed 2026-12-28). Not a gateway runtime dependency; no runtime deps (optional peer only) | If ever vendored for the Phase 5 coding workspace, keep MIT attribution; use local/no-source mode on private repos (default publishes code/prompts to a Claude artifact) |
| social-login-react | `github.com/papapitufo/social-login-react` | **No LICENSE file in repo (GitHub license API 404)**; `package.json` declares `ISC` with no license text present — unverified | **None (blocked).** React 18/webpack Facebook + Google GSI components (0★, `master`). Social login is consumer/dashboard-side only; the API must keep working without `alolabs.net` | Implement own Google GSI/Facebook buttons if ever needed (trivial surface) or obtain the license text from the author first |
| AnubhavChaturvedi-GitHub | `github.com/AnubhavChaturvedi-GitHub` (profile, 25 public repos) | Mixed per repo: profile MIT; `telegram-mcp` MIT; `jarvis-ai-assistant` GPL-3.0 (copyleft — avoid); `OpenJarvis` Apache-2.0; most demos **no license** | No blanket reuse; evaluate per repo. `telegram-mcp`'s confirm-before-change pattern is a concept reference for tool approvals only — personal Telegram account automation is out of platform scope and ToS-sensitive | Per-repo license pin + dedicated audit before any use; default reference-only |

Research sources supplied with the same message (ReAct 2210.03629,
LLMCompiler 2312.04511, ReWOO 2305.18323, Tree of Thoughts 2305.10601,
CodeAct 2402.01030, self-correction 2310.01798, Self-Refine 2303.17651,
Reflexion 2303.11366, Lost in the Middle 2307.03172, MemGPT 2310.08560,
Voyager 2305.16291, Generative Agents 2304.03442, Cognition multi-agent
post, Anthropic managed-agents post, A2A×MCP topic page): papers/posts are
cited as design references in `docs/AGENT_RUNTIME.md`,
`docs/MEMORY_ARCHITECTURE.md` and `docs/MCP_A2A.md`. No paper code is
vendored; implementations must be ALO-owned. Note: the Cognition/Anthropic
URLs in the pasted message were truncated and redirect-wrapped; canonical
targets were recovered from the redirect parameters, not fetched.

## Addendum 2026-12-29 — free-alternatives path guide

| Project | URL | License (verified) | Use in ALO platform | Replacement strategy |
|---|---|---|---|---|
| open-fable-alternatives | `github.com/RitOnchain/open-fable-alternatives` | `NOASSERTION` (`Other` — curated guide; scripts/examples/configs/notebooks MIT; listed third-party services carry their own licenses) | Seeded as `eco_open_fable_alternatives` (`reference`) and UX inspiration for ALO's "Free Alternatives by Path" overview strip. Zero code or listings vendored | ALO's own `ecosystemSeed.ts` catalog and `LiveGatewayHero.tsx` UI; can be removed from the seed without code changes |
