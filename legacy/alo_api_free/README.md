# legacy/alo_api_free — archived snapshot

Read-only archive of the original `alolabsnet/alo_api_free` codebase at commit
`c3d34c0`, kept for reference after the three ALO AI repositories were consolidated
into this repository. The active codebase is at the repository root (the `alo-ai`
implementation).

This directory is **not** part of the build, typecheck, or test suite: the root
`tsconfig.json` only includes `src`, `server.ts`, `tests`, and root `*.ts`/`*.tsx`.
Do not import from it.

It differs from the active codebase in layout (`src/server/*` instead of
`src/core/*`), auth model (`/api/auth/login` passcode instead of `ALO_ADMIN_TOKEN`
session), and build output (`dist/server.js` instead of `dist/server.cjs`).
The 16 files that existed in both repositories are archived here in their
alo_api_free form (e.g. `server.ts`, `package.json`, `README.md`, `src/App.tsx`).

See `MERGE-REPORT.md` at the repository root for the full consolidation details.
