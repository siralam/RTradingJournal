#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { RtjApiClient } from './client.js';
import { loadConfig } from './config.js';
import { createMcpServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const client = new RtjApiClient(config);
  const server = createMcpServer(client);
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // Best-effort teardown on signal.
    }
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });

  await server.connect(transport);
}

main().catch((err: unknown) => {
  console.error(
    `[rtj-mcp] Fatal startup error: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
