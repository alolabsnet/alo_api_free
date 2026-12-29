# MCP & A2A

**Date:** 2026-12-28 · **Status: BLOCKED — not implemented.** References:
MCP https://modelcontextprotocol.io/ · A2A https://a2a-protocol.org/latest/ · A2A×MCP https://a2a-protocol.org/latest/topics/a2a-and-mcp/

## Honest current state

There is **no MCP server, MCP gateway, A2A agent card, or A2A task endpoint**
in the live server path (`server.ts` + `src/server/*`) as of 2026-12-28.
The platform's tool registry (`src/server/platform.ts`) and approval engine
are internal precursors, not MCP. Any UI/docs implying MCP/A2A readiness
must be read as roadmap, not capability.

## Responsibilities (keep distinct)

- **MCP** connects agents → tools/resources/data (tool discovery, schemas,
  scoped auth, execution limits, audit).
- **A2A** connects agents → agents (agent cards/discovery, task submission,
  status, result delivery, cancellation, cross-agent authorization).

## Target design (build order)

1. **MCP Gateway (server-side):** registry of MCP servers per tenant;
   each connection authenticated with scoped, revocable credentials;
   tool schemas validated; every call permission-checked against the
   run's tool allowlist and audited; health-checked; **arbitrary public
   MCP servers are never executed with unrestricted access** — allowlist +
   sandbox + egress policy first.
2. **A2A Connector:** publish this platform's agent card; accept tasks only
   from authenticated peer agents; map A2A tasks onto AgentOS runs so
   approvals, deadlines, and cancellation apply uniformly.
3. **SMS/communication adapter (§14):** treat the ALO SMS Gateway as one
   MCP-style tool provider behind the same permission system — send/OTP/
   status actions only with the project's granted scopes; confirmation
   required for bulk/campaign actions; no device secrets ever reach a model;
   the AI platform must keep working when SMS is down (today
   `POST /v1/sms` returns honest 503 without a credential).

## Acceptance

MCP tool-authorization tests (denied tool = no execution), A2A auth tests
(unsigned/foreign task rejected), audit-log assertions, and a sandbox-egress
test — executed and recorded before claiming either protocol is supported.
