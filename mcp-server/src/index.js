#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ExtensionBridge } from './ws-bridge.js';
import { registerOpenEduTools } from './tools.js';

const PORT = Number.parseInt(process.env.OPENEDU_MCP_PORT || '8765', 10);
const HOST = process.env.OPENEDU_MCP_HOST || '127.0.0.1';
const TOKEN = process.env.OPENEDU_MCP_TOKEN || '';

async function main() {
  const bridge = new ExtensionBridge({
    host: HOST,
    port: Number.isFinite(PORT) ? PORT : 8765,
    token: TOKEN,
  });

  await bridge.start();

  const server = new McpServer({
    name: 'openedu-mcp',
    version: '1.0.0',
  });

  registerOpenEduTools(server, bridge);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[openedu-mcp] MCP stdio server ready');

  const shutdown = async () => {
    console.error('[openedu-mcp] Shutting down...');
    await bridge.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[openedu-mcp] Fatal startup error:', err);
  process.exit(1);
});
