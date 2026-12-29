import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ALLOWED_COMBOS,
  ALLOWED_ROOMS,
  checkGatewayHealth,
  getQuotaStatus,
  getWorkspaceStatus,
  listGatewayModels,
  memoryRecall,
  memoryRemember,
  ragIngest,
  ragQuery,
  switchGatewayCombo,
  testGatewayCompletion,
  type ServiceConfig,
} from './clients.ts';

function jsonContent(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export function createAloMcpServer(cfg: ServiceConfig): McpServer {
  const server = new McpServer({
    name: 'alolabs-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'gateway_health',
    {
      title: 'ALO Gateway & Redis Health',
      description: 'Checks live OmniRoute HTTP health and Redis TCP PING latency.',
      inputSchema: {},
    },
    async () => jsonContent(await checkGatewayHealth(cfg)),
  );

  server.registerTool(
    'gateway_list_models',
    {
      title: 'List Gateway Models',
      description: 'Lists live /v1/models exposed by alolabs-gateway.',
      inputSchema: {},
    },
    async () => jsonContent(await listGatewayModels(cfg)),
  );

  server.registerTool(
    'gateway_test_completion',
    {
      title: 'Test Live Completion',
      description: 'Sends a tiny real ping prompt to verify active routing and return the routing decision header.',
      inputSchema: {
        prompt: z.string().min(1).max(500).optional(),
        model: z.string().min(1).max(120).optional(),
      },
    },
    async ({ prompt, model }) => jsonContent(await testGatewayCompletion(cfg, prompt, model)),
  );

  server.registerTool(
    'memory_remember',
    {
      title: 'Remember in Uteke Room',
      description: 'Persists an internal ALO Labs note into an allowlisted Uteke Room.',
      inputSchema: {
        room: z.enum(ALLOWED_ROOMS),
        text: z.string().min(1).max(8000),
        tags: z.array(z.string().min(1).max(64)).max(12).optional(),
      },
    },
    async ({ room, text, tags }) => jsonContent(await memoryRemember(cfg, room, text, tags || [])),
  );

  server.registerTool(
    'memory_recall',
    {
      title: 'Recall from Uteke Room',
      description: 'Searches zero-token long-term memory in an allowlisted Uteke Room.',
      inputSchema: {
        room: z.enum(ALLOWED_ROOMS),
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async ({ room, query, limit }) => jsonContent(await memoryRecall(cfg, room, query, limit ?? 10)),
  );

  server.registerTool(
    'gateway_quota_status',
    {
      title: 'Gateway Quota Ledger Status',
      description: 'Reads non-secret account/bucket counts from quota-ledger.json and active Redis alo:gw:cooldown:* keys.',
      inputSchema: {},
    },
    async () => jsonContent(await getQuotaStatus(cfg)),
  );

  server.registerTool(
    'gateway_switch_combo',
    {
      title: 'Switch Active Gateway Combo',
      description: 'Persists an allowlisted fallback combo or routing mode in Redis under alo:gw:combo:active.',
      inputSchema: {
        combo: z.enum(ALLOWED_COMBOS),
      },
    },
    async ({ combo }) => jsonContent(await switchGatewayCombo(cfg, combo)),
  );

  server.registerTool(
    'rag_ingest',
    {
      title: 'Ingest Local Hybrid RAG Document',
      description: 'Indexes a redacted internal document into the gateway zero-token local RAG store.',
      inputSchema: {
        room: z.enum(ALLOWED_ROOMS),
        title: z.string().min(1).max(200),
        content: z.string().min(1).max(200000),
        tags: z.array(z.string().min(1).max(48)).max(12).optional(),
      },
    },
    async ({ room, title, content, tags }) => jsonContent(await ragIngest(cfg, room, title, content, tags || [])),
  );

  server.registerTool(
    'rag_query',
    {
      title: 'Query Local Hybrid RAG Store',
      description: 'Searches indexed internal documents via Ollama vector + BM25 hybrid ranking.',
      inputSchema: {
        query: z.string().min(1).max(2000),
        room: z.enum(ALLOWED_ROOMS).optional(),
        topK: z.number().int().min(1).max(20).optional(),
      },
    },
    async ({ query, room, topK }) => jsonContent(await ragQuery(cfg, query, room, topK ?? 5)),
  );

  server.registerTool(
    'system_status',
    {
      title: 'Read-Only System & PM2 Status',
      description: 'Reports read-only git status, Docker status, PM2 alo-api-gateway status, and Node runtime health.',
      inputSchema: {},
    },
    async () => jsonContent(getWorkspaceStatus()),
  );

  server.registerTool(
    'workspace_status',
    {
      title: 'Read-Only Workspace Status',
      description: 'Alias for system_status (git, Docker, PM2 alo-api-gateway, and Node runtime health).',
      inputSchema: {},
    },
    async () => jsonContent(getWorkspaceStatus()),
  );

  return server;
}
