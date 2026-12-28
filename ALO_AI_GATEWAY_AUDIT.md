# ALO AI Gateway — Phase 0 Audit Report

**Audit Date:** 2026-12-26  
**Target Canonical Path:** `/home/user/alolabs`  
**Target Production Domain:** `https://api.alolabs.net`  
**Actual Audited Workspace:** Standalone AI Studio container (`/app/applet`)

---

## 1. Environment Findings (Evidence-Verified)

| Check | Status | Evidence |
| --- | --- | --- |
| Canonical repo `/home/user/alolabs` mounted | **NOT FOUND** | `ls -la /home/user/alolabs` returned `No such file or directory`. |
| Git repository / branch / remote | **NOT FOUND** | `git status` returned `fatal: not a git repository`. |
| Runtime | **VERIFIED** | Node.js `v22.24.0`, React 19, Vite 8, Express 4, Tailwind CSS v4, TypeScript 7. |
| `@google/genai` SDK | **UPGRADED** | Upgraded to `^3.12.0` (`>= 3.2.0`) supporting Interactions API & Decisions API (`v1beta`). |
| `GEMINI_API_KEY` env secret | **SET** | Detected in runtime environment (never printed or exposed). |
| `APP_URL` env variable | **SET** | Detected in runtime environment. |
| `OPENROUTER_API_KEY` | **UNSET** | OpenRouter provider remains `unconfigured` until credential supplied. |
| `OLLAMA_BASE_URL` | **UNSET** | Local Ollama endpoint unprobed / unavailable inside hosted container. |
| `VLLM_BASE_URL` | **UNSET** | Local vLLM engine unconfigured. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | **UNSET** | Paid providers disabled by default. |
| Ubuntu production server / DNS / TLS | **BLOCKED** | No SSH/infrastructure access available inside this sandbox. |

## 2. Architecture Compatibility Note

Because `/home/user/alolabs` (Next.js + SQLite/Drizzle) is not accessible here, this build implements the **standalone, production-structured ALO AI Gateway control plane and Express inference proxy** so every contract (`/v1/messages`, `/v1/chat/completions`, `/v1/models`, `/admin/*`, `sk-alo-ai-...` SHA-256 keys, AES-256-GCM credentials, Decisions API router, and High Thinking diagnostics) can be exercised immediately and ported cleanly into the canonical Next.js/Drizzle repository once mounted.

## 3. Explicit Blockers

1. **GATE 0 (BLOCKED):** Canonical `/home/user/alolabs` repo inspection, existing user/session schema mapping, and Git feature branch creation require workspace access to the ALO Labs repository.
2. **GATE 6 (BLOCKED):** Production deployment to `https://api.alolabs.net`, reverse proxy config, TLS verification, PM2/systemd checks, and live Claude Code CLI binary tests require Ubuntu host access.
