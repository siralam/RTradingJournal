import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  CASHFLOW_TYPES,
  compactObject,
  DESTRUCTIVE_ANNOTATIONS,
  isoDateTimeSchema,
  jsonResult,
  nonEmptyIdSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerCashflowTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'list_cashflows',
    {
      title: 'List cashflows',
      description:
        'Returns server-paginated cashflows (DEPOSIT, WITHDRAWAL, COST, PROFIT). DEPOSIT/WITHDRAWAL are capital movements (not P&L); COST/PROFIT are P&L.',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(25),
        sortBy: z.enum(['date']).optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
        search: z.string().max(100).optional(),
        filter: z
          .enum(['all', 'deposit', 'withdrawal', 'cost', 'profit'])
          .optional(),
        dateFrom: isoDateTimeSchema.optional(),
        dateTo: isoDateTimeSchema.optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (params) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('GET', '/cashflows', {
          query: params,
        });
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_cashflow',
    {
      title: 'Create a cashflow',
      description:
        'Records a DEPOSIT, WITHDRAWAL, COST, or PROFIT cashflow and updates the portfolio cash balance in that currency.',
      inputSchema: {
        type: z.enum(CASHFLOW_TYPES),
        date: isoDateTimeSchema,
        currency: z
          .string()
          .trim()
          .length(3)
          .describe('ISO 4217 currency code (e.g. "USD", "HKD").'),
        amount: positiveDecimalStringSchema.describe(
          'Strictly positive decimal string amount (> 0).',
        ),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional().describe('Array of tag IDs.'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('POST', '/cashflows', {
          body: compactObject({
            ...input,
            currency: input.currency.toUpperCase(),
          }),
        });
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_cashflow',
    {
      title: 'Update a cashflow',
      description:
        'Updates an existing cashflow and adjusts balances atomically.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Cashflow ID.'),
        type: z.enum(CASHFLOW_TYPES).optional(),
        date: isoDateTimeSchema.optional(),
        currency: z.string().trim().length(3).optional(),
        amount: positiveDecimalStringSchema.optional(),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, currency, ...rest }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PUT',
          `/cashflows/${safeId}`,
          {
            body: compactObject({
              ...rest,
              currency: currency?.toUpperCase(),
            }),
          },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'delete_cashflow',
    {
      title: 'Soft-delete a cashflow',
      description:
        'Soft-deletes a single cashflow and reverses its cash balance impact. Confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Cashflow ID to soft-delete.'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>('DELETE', `/cashflows/${safeId}`);
        return jsonResult({ deleted: true, id });
      }),
  );
}
