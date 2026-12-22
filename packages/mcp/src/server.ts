import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RtjApiClient } from './client.js';
import { registerCashflowTools } from './tools/cashflows.js';
import { registerExportTools } from './tools/export.js';
import { registerFxConversionTools } from './tools/fx-conversions.js';
import { registerMarketTools } from './tools/market.js';
import { registerPortfolioTools } from './tools/portfolio.js';
import { registerPositionTools } from './tools/positions.js';
import { registerRecurringTools } from './tools/recurring.js';
import { registerTagTools } from './tools/tags.js';
import { registerTransactionTools } from './tools/transactions.js';

export const MCP_SERVER_NAME = 'r-trading-journal';
export const MCP_SERVER_VERSION = '0.1.0';

/**
 * Builds the R Trading Journal MCP server with all allowed portfolio, export,
 * market-data, and journal CRUD tools bound to a single `RtjApiClient`.
 */
export function createMcpServer(client: RtjApiClient): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  registerPortfolioTools(server, client);
  registerExportTools(server, client);
  registerMarketTools(server, client);
  registerPositionTools(server, client);
  registerTransactionTools(server, client);
  registerCashflowTools(server, client);
  registerFxConversionTools(server, client);
  registerTagTools(server, client);
  registerRecurringTools(server, client);

  return server;
}
