import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  ASSET_TYPES,
  compactObject,
  DESTRUCTIVE_ANNOTATIONS,
  isoDateTimeSchema,
  jsonResult,
  nonEmptyIdSchema,
  nonNegativeDecimalStringSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  signedDecimalStringSchema,
  TRANSACTION_TYPES,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerTransactionTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'list_transactions',
    {
      title: 'List transactions',
      description:
        'Returns server-paginated, server-filtered transactions (newest first by default). `dateFrom` (inclusive) and `dateTo` (exclusive) are UTC ISO 8601 instants.',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(25),
        sortBy: z.enum(['date']).optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
        search: z.string().max(100).optional(),
        filter: z.enum(['all', 'buy', 'sell', 'dividend', 'others']).optional(),
        dateFrom: isoDateTimeSchema.optional(),
        dateTo: isoDateTimeSchema.optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (params) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('GET', '/transactions', {
          query: params,
        });
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'list_position_transactions',
    {
      title: 'List transactions for one position',
      description:
        'Returns all non-deleted transactions belonging to a specific position ID, sorted newest first.',
      inputSchema: {
        positionId: nonEmptyIdSchema.describe('Position ID.'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ positionId }) =>
      runTool(async () => {
        const safeId = encodePathSegment(positionId, 'positionId');
        const data = await client.requestJson<unknown>(
          'GET',
          `/transactions/by-position/${safeId}`,
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_transaction',
    {
      title: 'Create a transaction',
      description:
        'Records a BUY, SELL, DIVIDEND, or OTHERS transaction on an existing position and updates cash balances & position totals atomically. For BUY/SELL: `quantity` (> 0) and `price` (>= 0) are REQUIRED, and `fees`/`amount` must be non-negative. For DIVIDEND: `amount` must be > 0. For OTHERS: `amount` may be signed.',
      inputSchema: {
        positionId: nonEmptyIdSchema.describe('Existing Position ID.'),
        type: z.enum(TRANSACTION_TYPES),
        ticker: z.string().trim().min(1).max(50),
        assetType: z.enum(ASSET_TYPES),
        date: isoDateTimeSchema,
        quantity: positiveDecimalStringSchema
          .optional()
          .describe(
            'Required for BUY/SELL (strictly positive decimal string).',
          ),
        price: nonNegativeDecimalStringSchema
          .optional()
          .describe('Required for BUY/SELL (non-negative decimal string).'),
        fees: nonNegativeDecimalStringSchema.describe(
          'Transaction fees (>= 0 decimal string, e.g. "0" or "1.99").',
        ),
        amount: signedDecimalStringSchema.describe(
          'Total transaction amount (decimal string; non-negative for BUY/SELL/DIVIDEND, signed allowed for OTHERS).',
        ),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional().describe('Array of tag IDs.'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        if (input.type === 'BUY' || input.type === 'SELL') {
          if (!input.quantity || !input.price) {
            throw new Error(
              `${input.type} transactions require both positive "quantity" and non-negative "price"`,
            );
          }
          if (input.amount.startsWith('-')) {
            throw new Error(
              `${input.type} transactions require a non-negative "amount"`,
            );
          }
        } else if (
          input.type === 'DIVIDEND' &&
          !positiveDecimalStringSchema.safeParse(input.amount).success
        ) {
          throw new Error(
            'DIVIDEND transactions require a strictly positive "amount"',
          );
        }

        const data = await client.requestJson<unknown>(
          'POST',
          '/transactions',
          { body: compactObject(input) },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_transaction',
    {
      title: 'Update a transaction',
      description:
        'Updates an existing transaction (reverses old balance/position impact and replays new impact atomically). Cannot move a transaction to another position (delete and re-create instead).',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Transaction ID.'),
        type: z.enum(TRANSACTION_TYPES).optional(),
        ticker: z.string().trim().min(1).max(50).optional(),
        assetType: z.enum(ASSET_TYPES).optional(),
        date: isoDateTimeSchema.optional(),
        quantity: positiveDecimalStringSchema.nullable().optional(),
        price: nonNegativeDecimalStringSchema.nullable().optional(),
        fees: nonNegativeDecimalStringSchema.optional(),
        amount: signedDecimalStringSchema.optional(),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, ...rest }) =>
      runTool(async () => {
        if (rest.type === 'BUY' || rest.type === 'SELL') {
          if (rest.quantity === null || rest.price === null) {
            throw new Error(
              `${rest.type} transactions cannot clear "quantity" or "price" to null`,
            );
          }
          if (rest.amount !== undefined && rest.amount.startsWith('-')) {
            throw new Error(
              `${rest.type} transactions require a non-negative "amount"`,
            );
          }
        } else if (
          rest.type === 'DIVIDEND' &&
          rest.amount !== undefined &&
          !positiveDecimalStringSchema.safeParse(rest.amount).success
        ) {
          throw new Error(
            'DIVIDEND transactions require a strictly positive "amount"',
          );
        }
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PUT',
          `/transactions/${safeId}`,
          { body: compactObject(rest) },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'delete_transaction',
    {
      title: 'Soft-delete a transaction',
      description:
        'Soft-deletes a single transaction, reversing its cash balance impact and recomputing its parent position totals. Always confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Transaction ID to soft-delete.'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>('DELETE', `/transactions/${safeId}`);
        return jsonResult({ deleted: true, id });
      }),
  );
}
