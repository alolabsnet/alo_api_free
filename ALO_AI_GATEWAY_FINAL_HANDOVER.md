# ALO AI Gateway — Final Project Handover

## Status Summary

**ALO AI Gateway** is a standalone full-stack AI infrastructure platform (Express 4, Vite 8, React 19, Tailwind v4, TypeScript) completely independent of ALAMINN Personal Branding, ALO Education, and other business apps.

- **Git Commit**: Not applicable (this sandbox workspace is not a Git repository).
- **Production Ubuntu Deployment**: **BLOCKED** (requires external Ubuntu host, DNS `api.alolabs.net`, and TLS).
- **Preview Runtime URLs**:
  - Development: `https://ais-dev-6hf2dthgieuwgwd3zi2mzq-110049270119.asia-southeast1.run.app`
  - Shared: `https://ais-pre-6hf2dthgieuwgwd3zi2mzq-110049270119.asia-southeast1.run.app`

## Completed Capabilities

1. **Unified Inference API & Virtual Keys**
   - Anthropic Messages API: `POST /v1/messages`, `POST /v1/messages/count_tokens`
   - OpenAI Chat Completions API: `POST /v1/chat/completions`
   - Discovery & Health: `GET /health`, `GET /ready`, `GET /v1/models`, `GET /v1/providers`, `GET /v1/models/availability`, `GET /v1/usage`
   - Issued virtual keys use `sk-alo-ai-...` prefix, stored solely as SHA-256 hashes with RPM and daily token caps, model allowlists, and per-key `allowPaidModels` lock.
2. **Free-First Intelligent Routing & Failover**
   - Strict paid-fallback lock (`allowPaidFallback: false`, `enablePaidModels: false` by default).
   - Capability filtering (tools, vision, streaming, reasoning, structured JSON, context window), circuit breakers (`CLOSED`/`OPEN`/`HALF_OPEN`), concurrency limits, jittered retry, and zero mid-stream model switching.
   - Route aliases: `alo-auto`, `alo-free`, `alo-coding`, `alo-local`, `alo-fast`, `alo-reasoning`.
   - Auxiliary Gemini endpoints: `POST /api/decisions/classify` (`gemini-decision-2`), `POST /api/thinking/analyze` (`gemini-4-carbon`, `thinking_level: "high"`).
3. **Universal Provider Auth Center**
   - 5 official authentication categories: OAuth 2.0 + PKCE (`S256`), RFC 8628 GitHub Device Flow, AES-256-GCM API Keys, explicit `gemini_cli`/`opencode` JSON imports, and local no-auth engines (Ollama, vLLM, LM Studio).
   - Exact callback URLs registered: `/auth/callback` and `/auth/callback/`.
4. **Credential Pool, 8-State Quota Engine & Automatic Rotation**
   - Wired directly into live `executeUnifiedInference()` for quota reservation, release, and automatic `429` cooldown vs `401`/`403` `AUTH_REVOKED` classification.
   - Single-flight token refresh lock, ownership isolation (`platform`, `user`, `organization`), 7 rotation algorithms, and dry-run trace simulator (`POST /admin/rotation/simulate`).
5. **Curated Ecosystem Hub**
   - 125 deduplicated, categorized repositories and tools with search, category/status filters, pin toggles, and admin CRUD (`/api/ecosystem`, `/admin/ecosystem`), excluding duplicate links, adult-content repos, and offensive cracking tools.
6. **Super Admin Control Plane & Backups**
   - Full views: Overview, Providers, Auth Center, Credential Pool, Ecosystem Hub, Model Registry, Routing & Decisions, API Keys, Playground & Thinking, Logs/Audit/Backups & Rollback, Docs & Guides, User Portal.
   - Redacted SHA-256 checksummed snapshots, verify, restore with automatic `pre-restore-*.json` rollback (`/admin/backup/*`).

## Client Connection Workflow

1. Unlock Super Admin and issue a virtual key under **API Keys**.
2. Copy the key once (shown only at creation).
3. Configure your client using the exact snippets in **Docs & Guides**:
   - Claude Code CLI (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL=alo-auto`)
   - OpenCode (`opencode.json` custom `@ai-sdk/openai-compatible` provider)
   - OpenAI SDK (TypeScript & Python, `baseURL: <gateway>/v1`)
   - Antigravity / custom agents supporting OpenAI or Anthropic base URLs

## Known Limitations & Honest Blockers

- **Git repository & `/home/user/alolabs`**: Not mounted inside this sandbox; no commit hash exists here.
- **External OAuth live tests**: Require `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, and `GOOGLE_OAUTH_CLIENT_SECRET` configured in Secrets.
- **Secondary live providers**: OpenRouter, Ollama, vLLM, and LM Studio are unconfigured in the preview sandbox; multi-provider live failover awaits a second live provider credential/host.
- **Closed-binary desktop clients**: Claude Desktop and Antigravity native binaries are **NOT TESTED** inside this headless Linux container.
- **Production persistence**: File-backed atomic store (`data/gateway-state.json`, gitignored) is active here; bind to managed PostgreSQL/Firestore when deploying multi-instance production clusters.
