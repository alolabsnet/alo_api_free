# ALO Product Design Matrix

Scope rule: only projects present in this workspace, or verifiably accessible, are modified. Anything else is listed as BLOCKED with the reason.

Status vocabulary: IMPLEMENTED, PARTIAL, MISSING, FAIL, NOT TESTED, BLOCKED.

## Repository discovery

- Workspace: `/home/user/alo_api_free`, remote `alolabsnet/alo_api_free`. This branch is based on `main` after PR #2 merged the earlier gateway work.
- `gh repo list alolabsnet`: `alo_api_free` is the only repository in the organization.
- The directive names `aminulislamcontent-bit/alo-ai`. That is a different owner, and it was not cloned or changed. Discrepancy recorded. Remotes are unchanged.
- Other public repositories with "alolabs" in the name belong to other owners. They were not used or changed.

## Status per product

| Product (directive) | Where it lives | Status | Evidence and gap |
|---|---|---|---|
| ALO AI Gateway (routing, providers, keys, playground) | This repo, SPA | PARTIAL | Shell, tokens, error boundary, Providers fix, and both themes verified in captures. Views keep their own components. |
| ALO Control Center (health, security, governance, approvals) | Same SPA: Security Center, System Health, Configuration, Approval Queue | PARTIAL | Shell and tokens apply. No Control Center template. |
| AgentOS (agents, workflows, permissions) | Same SPA: Platform & Agents | PARTIAL | Tokens applied. No AgentOS tag in UI. |
| Coding Agent | Backend only (`src/server/codeAgent.ts`). No UI in this repo. | MISSING (UI) | No frontend to migrate. |
| ALO Voice | Same SPA: Voice Studio (real integration views) | PARTIAL | Now reachable from the sidebar "Surfaces" group. |
| Video Factory | Same SPA: Video Factory | PARTIAL | As above. |
| Image Studio | Same SPA: Image Studio | PARTIAL | As above. |
| Knowledge Workspace, Document Signing | Same SPA: Surfaces | PARTIAL | As above. |
| URECE, REA, RVM, Digital Human | Not in this workspace | BLOCKED | Repository access or paths needed. |
| ALO Labs website (alolabs.net) | Not in this workspace. The public site was read for reference only. | BLOCKED | Repository access needed. |
| ALO Developer Platform | Docs view inside the SPA only | PARTIAL | Docs view styled with tokens. No separate portal. |

## Surfaces in this app

The sidebar now renders four groups: Control Plane, Operations, Surfaces, and Views. Before this round it rendered three, and the five Surfaces views were unreachable from the navigation.

## Logo

BLOCKED for every product. See `ALO_LABS_BRAND_GUIDELINES.md` section 2.

## Next steps per product

1. Owner: provide the official SVG logo and a Figma file key or upload.
2. Owner: confirm whether URECE, REA, RVM, Digital Human, the website, and the Developer Platform live in other repositories, and grant access.
3. Engineering: migrate views to `Panel`, `StatusBadge`, `Alert`, `TextField`, `PageHeader`, and `Button`.
4. Engineering: add shared table, tabs, dialog, and dropdown components before migrating Platform and Ecosystem.
