import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { RtjApiClient } from '../client.js';
import {
  isoDaySchema,
  jsonResult,
  READ_ONLY_ANNOTATIONS,
  runTool,
  textResult,
} from './helpers.js';

const EXPORT_RECORD_TYPES = [
  'transactions',
  'cashflows',
  'fxConversions',
] as const;

export function registerExportTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'export_transactions',
    {
      title: 'Export transactions, cashflows, and FX conversions',
      description:
        'Exports non-deleted transactions, cashflows, and/or FX conversions oldest-first in JSON (default) or CSV. `from` and `to` are inclusive YYYY-MM-DD days in the user journal timezone. For CSV with multiple `types`, set `merge: true` to combine them into one CSV file.',
      inputSchema: {
        types: z
          .array(z.enum(EXPORT_RECORD_TYPES))
          .min(1)
          .describe(
            'Record kinds to include: transactions, cashflows, fxConversions.',
          ),
        from: isoDaySchema
          .optional()
          .describe('Inclusive start day YYYY-MM-DD in journal timezone.'),
        to: isoDaySchema
          .optional()
          .describe('Inclusive end day YYYY-MM-DD in journal timezone.'),
        format: z
          .enum(['json', 'csv'])
          .default('json')
          .describe('Output format: json (default) or csv.'),
        merge: z
          .boolean()
          .optional()
          .describe(
            'CSV only: true puts multiple record kinds into one file with a recordType column.',
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ types, from, to, format, merge }) =>
      runTool(async () => {
        const query = {
          types,
          from,
          to,
          format,
          merge: merge !== undefined ? String(merge) : undefined,
        };
        if (format === 'csv') {
          const csv = await client.requestText('GET', '/export/transactions', {
            query,
            accept: 'text/csv',
          });
          return textResult(csv);
        }
        const data = await client.requestJson<unknown>(
          'GET',
          '/export/transactions',
          { query },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'export_performance',
    {
      title: 'Export daily NAV, P&L, and TWRR performance',
      description:
        'Exports daily UTC NAV, window P&L, and time-weighted return (TWRR) in base currency using the exact dashboard performance maths. ' +
        'IMPORTANT UNIT: `twrrReturn` is a decimal FRACTION (e.g. "0.0523" means 5.23% — multiply by 100 when displaying as %). `null` denotes a data gap, never 0.',
      inputSchema: {
        from: isoDaySchema
          .optional()
          .describe(
            'Window start day YYYY-MM-DD (UTC). For YTD, pass prior-year Dec 31 (e.g. "2025-12-31"). Omit for all-time.',
          ),
        to: isoDaySchema
          .optional()
          .describe('Inclusive end day YYYY-MM-DD (UTC). Default: today.'),
        format: z
          .enum(['json', 'csv'])
          .default('json')
          .describe('Output format: json (default) or csv.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ from, to, format }) =>
      runTool(async () => {
        const query = { from, to, format };
        if (format === 'csv') {
          const csv = await client.requestText('GET', '/export/performance', {
            query,
            accept: 'text/csv',
          });
          return textResult(csv);
        }
        const data = await client.requestJson<unknown>(
          'GET',
          '/export/performance',
          { query },
        );
        return jsonResult(data);
      }),
  );
}
