import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadServiceConfig } from './clients.ts';
import { createAloMcpServer } from './mcpServer.ts';

async function main() {
  const cfg = loadServiceConfig();
  const server = createAloMcpServer(cfg);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[alolabs-mcp] fatal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
