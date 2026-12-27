# Mandatory Integration Inspections (Stage 4)

Inspected 2026-12-27 via the GitHub REST API for all seven repositories,
plus shallow clones for `kyutai-labs/pocket-tts`, `agentnativeinc/v2`, and
`NYLLON-SOFTWARE/SignuDoc`. Registry records live in
`src/server/platform.ts` (`seedIntegrations`) and surface in the dashboard
under **Platform & Agents → Integrations**. Every record starts
`verificationStatus: inspected`, `enabled: false`, no endpoint — promotion
requires a live probe (see `docs/architecture/system-overview.md`).

Sandbox constraints that bound what could be executed here: egress only to
GitHub/PyPI/npm hosts; no Go, Rust, or Docker toolchains; no GUI/display;
no external accounts. Anything requiring those is classified honestly
below rather than claimed.

## 1. Pocket TTS → Voice Studio — `kyutai-labs/pocket-tts`

- Metadata: Python, MIT, default branch `main`, created 2026-01-07, active.
- Evidence: `pyproject.toml` deps (`torch>=2.5.0`, `fastapi>=0.100`,
  `uvicorn`, `typer`); `pocket_tts/models/tts_model.py` exposes
  `TTSModel.generate_audio` / `generate_audio_stream`; `pocket_tts/main.py`
  defines both a Typer CLI (`generate`, `serve` on localhost:8000) and a
  FastAPI app (`web_app`). PyPI wheel `pocket_tts-4.0.1` (100.7 KB)
  downloaded successfully in-sandbox — installability proven.
- Boundary: **local worker sidecar**. Admin runs Pocket TTS on a worker
  host (CPU-only install per upstream docs); gateway admin configures its
  HTTP endpoint; probe = `integration-healthcheck`.
- Status: `inspected`. NOT integration-verified: torch CPU wheels come from
  `download.pytorch.org`, outside sandbox egress. Next evidence needed:
  run worker, set endpoint, probe job `reachable`, then promote.

## 2. V2 → Video Factory — `agentnativeinc/v2`

- Metadata: Go, MIT, created 2026-11-23, active; homepage v2.video.
- Evidence (cloned source): Cobra command tree in `cmd/v2/` — `init`,
  `log`, `diff`, `restore <vN>`, `push`, `branch`, `switch`, `save`, `add`,
  `status`, `review`, `comments`, `folders`. Requires git + ffmpeg; build
  needs Go + Node 24 (`web` embedded page).
- Boundary: **CLI inside Code Agent workspaces**. Gateway Code Agent
  provides the contained workspace + allowlisted execution surface; adding
  `v2` verbs to the allowlist is a small follow-up once a worker host with
  Go/ffmpeg exists. Version save/restore semantics stay inside v2.
- Status: `inspected`. NOT integration-verified: no Go toolchain in sandbox.

## 3. PhotoCraft → Image Studio — `storytold/photocraft`

- Metadata: Rust, repo license `LICENSE-APACHE` (Apache-2.0; badge states
  MIT OR Apache-2.0), ~370 MB, created 2026-09-30, very active, early alpha.
- Evidence: README describes a pure-Rust clean-room Photoshop
  reimplementation (layers, masks, PSD) for macOS/Windows/Linux/FreeBSD/Web.
- Boundary: **external desktop editor**. No server component exists to
  embed or probe; the gateway contract is file handoff (PSD/project assets
  through Code Agent workspaces / project storage) plus registry metadata.
- Status: `inspected`. Live verification requires a desktop machine with
  the app installed — recorded as the verification prerequisite.

## 4. FluidVoice → Desktop Dictation — `altic-dev/FluidVoice`

- Metadata: Swift, **GPL-3.0**, ~127 MB, created 2025-09-21, active.
- Evidence: README — macOS app (this repo) with on-device STT ("Fluid
  Speech" models), Windows/iOS/Linux betas; local-first dictation with AI
  cleanup (Fluid 1.1 models on Hamming/llama.cpp stack).
- Boundary: **separate desktop companion, network boundary only**. GPL-3.0
  copyleft prohibits incorporating its code into the gateway; the gateway
  exposes streaming speech/cleanup-compatible HTTP endpoints and the app
  pairs to them. No upstream code was copied.
- Status: `inspected`. Verification requires a macOS (or beta-platform)
  device running the app against a staging gateway url.

## 5. Freefall → Computer Agent — `walidboulanouar/freefall`

- Metadata: Python (+ SwiftUI shell), MIT, ~25 MB, created 2026-12-15,
  very active; topics include `mcp`, `computer-use`, `desktop-agent`.
- Evidence: README — voice + screen computer-use agent for
  macOS 14+/Windows/Linux preview that "works with any model: OpenAI,
  Anthropic, Google Gemini, OpenRouter or a model running on your own
  machine"; streams screen/voice, fast decision model hands off to planner.
- Boundary: **gateway as model endpoint**. Point Freefall's OpenAI-compatible
  provider config at `https://api.alolabs.net/v1` with an ALO API key
  (model `alo-auto`); gateway-side, AgentOS approval records govern
  consequential sessions and every inference is quota-ledgered.
- Status: `inspected`. Verification requires the desktop app on a real
  machine driving a staging endpoint.

## 6. AFFiNE → Knowledge Workspace — `toeverything/AFFiNE`

- Metadata: TypeScript/Rust monorepo, ~473 MB, default branch `canary`,
  created 2022-07-31, license field `NOASSERTION` (project LICENSE file).
- Evidence: README — Notion/Miro-alternative knowledge workspace, CRDT,
  local-first, self-hostable; docs at docs.affine.pro.
- Boundary: **separate self-hosted deployment**. Embedding is explicitly
  not attempted: size, mixed components, and non-SPDX license terms.
  Gateway provides OpenAI-compatible provider configuration for AFFiNE's
  AI features; knowledge content remains in AFFiNE.
- Status: `inspected`. **BLOCKED for embedding pending owner license
  review**; API-boundary verification needs a staged AFFiNE deployment.

## 7. SignuDoc → E-Sign — `NYLLON-SOFTWARE/SignuDoc`

- Metadata: TypeScript, MIT, ~22 MB, created 2026-03-26, active.
- Evidence (cloned): Next.js app (`dev`/`build`/`start`), `db:migrate`
  via `node db/migrate.mjs`, docker-compose database for local dev,
  better-auth, `@signpdf/*` signing libs, Playwright e2e. Upstream's
  primary deploy path is Vercel + Neon + Resend free tiers.
- Boundary: **separate self-hosted Next.js service**. Gateway links to the
  deployment and records signing sessions; deploying to Vercel/Neon/Resend
  or any external account is an **owner-approval action** (directive §0)
  and was not performed.
- Status: `inspected`. Verification path: owner-approved staging deploy →
  configure endpoint → probe → promote.

## Promotion rule (applies to all seven)

`inspected → integration_verified` only after a successful live probe or
run recorded by the gateway (healthcheck job). `→ production_verified`
only with production evidence reviewed by the owner. Current state:
**0 integration_verified, 0 production_verified** — by design, pending
worker hosts / desktop machines / owner-approved deployments.
