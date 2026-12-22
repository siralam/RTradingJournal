import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { RtjApiClient } from '../client.js';
import {
  isoDaySchema,
  jsonResult,
  READ_ONLY_ANNOTATIONS,
  runTool,
} from './helpers.js';

interface UserSettingsPayload {
  currency: string;
  rPercentage: string;
  timezone: string;
}

export function registerPortfolioTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'get_portfolio_summary',
    {
      title: 'Get portfolio summary (NAV, daily P&L, returns)',
      description:
        'Returns current portfolio KPIs in the user base currency: NAV, today daily P&L (`dayPnl`, `dayPnlReturn`), YTD P&L/returns, since-inception returns, XIRR, market exposure, cash balance, FX staleness, plus baseCurrency, rPercentage, and journal timezone. ' +
        'IMPORTANT UNITS: `dayPnlReturn`, `ytdReturn`, `ytdReturnTwr`, `pnlSinceInceptionReturn`, `pnlSinceInceptionReturnTwr`, `xirr`, `projectedAnnualReturn`, and `exposurePercent` are ALREADY percentages (e.g. "0.35" means 0.35% — do NOT multiply by 100). `null` means genuinely unavailable (never treat as 0).',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const [nav, settings] = await Promise.all([
          client.requestJson<Record<string, unknown>>('GET', '/portfolio/nav'),
          client.requestJson<UserSettingsPayload>('GET', '/user/settings'),
        ]);
        return jsonResult({
          baseCurrency: settings.currency,
          rPercentage: settings.rPercentage,
          timezone: settings.timezone,
          units: {
            monetaryFields: settings.currency,
            returnAndPercentFields:
              'already percent values (e.g. "0.35" = 0.35%, do not multiply by 100)',
          },
          metrics: nav,
        });
      }),
  );

  server.registerTool(
    'get_nav_history',
    {
      title: 'Get daily NAV history',
      description:
        'Returns the daily UTC NAV and P&L equity curve in the portfolio base currency (or a single tag basket when `tag` id is given). Default window is the last 365 days.',
      inputSchema: {
        from: isoDaySchema
          .optional()
          .describe(
            'Inclusive start day YYYY-MM-DD (UTC). Default: 365 days before `to`.',
          ),
        to: isoDaySchema
          .optional()
          .describe('Inclusive end day YYYY-MM-DD (UTC). Default: today.'),
        tag: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional tag ID to inspect a single tag basket series.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ from, to, tag }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/portfolio/nav/history',
          { query: { from, to, tag } },
        );
        return jsonResult(data);
      }),
  );
}
