# MCP & A2A

**Date:** 2026-12-29 · **Status: PARTIAL — narrow authenticated adapter implemented; not production-verified.**

References: MCP https://modelcontextprotocol.io/ · A2A https://a2a-protocol.org/latest/

## Implemented server-path surface

The active `server.ts` path mounts a deliberately small adapter over the existing
AgentOS run and approval store:

- `POST /mcp` accepts MCP-style JSON-RPC `initialize`, `ping`, `tools/list`, and
  `tools/call` requests. MCP GET streaming is not enabled.
- `GET /.well-known/agent-card.json` and `GET /a2a/.well-known/agent-card.json`
  return authenticated agent metadata.
- A2A tasks are available through `POST /a2a/tasks`, `POST /a2a/tasks/send`, and
  the JSON-RPC entry points `POST /a2a` / `POST /a2a/tasks` with
  `message/send`, `tasks/send`, `tasks/get`, and `tasks/cancel`.
- REST task status and cancellation are also available at
  `GET /a2a/tasks/:id` and `POST /a2a/tasks/:id/cancel`.

Authentication requires an administrator session/token or an active ALO key with
the explicit `tools` scope. Key-based callers must select an active agent with
`x-alo-agent-id` (or the corresponding request field), belong to the agent's
tenant, and use an agent with declared `tools` capability and compatible model
metadata. Legacy keys without `tools` do not gain protocol access implicitly.

Only the explicit built-in tool schemas in `src/server/protocolRoutes.ts` are
published. Non-admin callers cannot use recursive `agentos.delegate`; every A2A
step is authorized before a run is created. Workspace writes remain contained
by `codeAgent.ts`, and commands remain fixed-argv allowlisted operations.
Non-admin runs are forced through the existing persisted approval gate. Runs,
approvals, task status, cancellation, and audit events use the canonical
`gateway-state.json` store.

## Contract tests

`tests/integration/protocol.test.ts` exercises authentication and scope denial,
tenant isolation, tool allowlists, denied-step non-execution, approval-gated
real workspace writes, immediate admin execution, A2A send/get/cancel, and audit
records. These are local contract tests, not live-provider or production tests.

## Not implemented or not verified

- Arbitrary public MCP servers, MCP resources/prompts, and unrestricted egress
  are not exposed.
- Peer-agent identity and the complete A2A protocol (including push
  notifications and streaming) are not implemented.
- A sandbox-egress test, live MCP/A2A client interoperability test, deployment,
  and production verification remain outstanding.

Do not describe this adapter as a production-ready MCP/A2A deployment until
those items are separately verified and recorded.
