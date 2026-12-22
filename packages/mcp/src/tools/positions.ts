import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  ASSET_TYPES,
  benchmarkSymbolSchema,
  compactObject,
  DESTRUCTIVE_ANNOTATIONS,
  isoDateTimeSchema,
  jsonResult,
  nonEmptyIdSchema,
  nonNegativeDecimalStringSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  SUPPORTED_BENCHMARKS,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerPositionTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'list_open_positions',
    {
      title: 'List open positions',
      description:
        'Returns all currently open positions enriched with live price, market value, P&L, %NAV, and R units. ' +
        'IMPORTANT UNITS: `changePercent` is a decimal FRACTION (e.g. "0.0095" = 0.95%, multiply by 100 for %), whereas `percentOfNav` and `targetNavPercent` are ALREADY percentages (e.g. "12.5" = 12.5%, do NOT multiply by 100). `null` means unavailable.',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/positions/open',
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'list_closed_positions',
    {
      title: 'List closed positions',
      description:
        'Returns server-paginated, server-filtered closed positions. `dateFrom` (inclusive) and `dateTo` (exclusive) are UTC ISO 8601 instants.',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(25),
        sortBy: z
          .enum(['entryDate', 'lastTransactionDate', 'realisedPnl'])
          .optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
        search: z.string().max(100).optional(),
        filter: z.enum(['all', 'wins', 'losses']).optional(),
        dateFrom: isoDateTimeSchema.optional(),
        dateTo: isoDateTimeSchema.optional(),
        tagIds: z.array(z.string().uuid()).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (params) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/positions/closed',
          { query: params },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_position',
    {
      title: 'Create a position',
      description:
        'Creates a new position (STOCK, CRYPTO, or CUSTOM). For STOCK: call `search_stocks` first and pass `exchangeId` (from `exchange.id`), `canonicalSymbol`, and `currency` (from `exchange.currency`). For CRYPTO: call `list_crypto_coins` first and pass `cryptoAssetId`. For CUSTOM: pass `currency` and optional `customName`. Does not create transactions — follow with `create_transaction` to record buys/sells.',
      inputSchema: {
        ticker: z.string().trim().min(1).max(50),
        assetType: z.enum(ASSET_TYPES),
        entryDate: isoDateTimeSchema,
        currency: z.string().trim().length(3).optional(),
        exchangeId: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'Required for STOCK (from `search_stocks` -> `exchange.id`). Omit for CRYPTO/CUSTOM.',
          ),
        canonicalSymbol: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'Required for STOCK (from `search_stocks`, e.g. "2828.HK"). Omit for CRYPTO/CUSTOM.',
          ),
        cryptoAssetId: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'Required for CRYPTO (internal ID from `list_crypto_coins`).',
          ),
        customName: z
          .string()
          .max(200)
          .optional()
          .describe('Optional display name for CUSTOM positions only.'),
        exitDate: isoDateTimeSchema.optional(),
        initialStopLoss: positiveDecimalStringSchema.optional(),
        currentStopLoss: positiveDecimalStringSchema.optional(),
        tags: z.array(z.string()).optional().describe('Array of tag IDs.'),
        remarks: z.string().optional(),
        benchmark: benchmarkSymbolSchema
          .nullable()
          .optional()
          .describe(
            `Optional benchmark ticker (${SUPPORTED_BENCHMARKS.join(', ')}).`,
          ),
        targetNavPercent: positiveDecimalStringSchema
          .nullable()
          .optional()
          .describe(
            'Optional target % of NAV (0.01..100, max 2 decimals, e.g. "12.50").',
          ),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    ({ currency, ...rest }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('POST', '/positions', {
          body: compactObject({
            ...rest,
            currency: currency?.toUpperCase(),
          }),
        });
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_position',
    {
      title: 'Update a position',
      description:
        'Updates editable metadata on an existing position (entryDate, stop losses, tags, remarks, customName for CUSTOM, benchmark, targetNavPercent). Pass explicit `null` to clear nullable fields (`initialStopLoss`, `currentStopLoss`, `customName`, `benchmark`, `targetNavPercent`).',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Position ID.'),
        entryDate: isoDateTimeSchema.optional(),
        initialStopLoss: positiveDecimalStringSchema.nullable().optional(),
        currentStopLoss: positiveDecimalStringSchema.nullable().optional(),
        tags: z.array(z.string()).optional(),
        remarks: z.string().optional(),
        customName: z.string().max(200).nullable().optional(),
        benchmark: benchmarkSymbolSchema.nullable().optional(),
        targetNavPercent: positiveDecimalStringSchema.nullable().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, ...rest }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PUT',
          `/positions/${safeId}`,
          { body: compactObject(rest) },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_position_manual_price',
    {
      title: 'Update manual price on a CUSTOM position',
      description:
        'Sets the latest manual price on a CUSTOM position (plain decimal string >= 0, e.g. "105.50" or "0"). Rejected for STOCK/CRYPTO positions.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('CUSTOM Position ID.'),
        price: nonNegativeDecimalStringSchema.describe(
          'New manual price (>= 0).',
        ),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, price }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PATCH',
          `/positions/${safeId}/manual-price`,
          { body: { price } },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'delete_position',
    {
      title: 'Soft-delete a position',
      description:
        'Soft-deletes a single position AND cascade-archives all of its live transactions while reversing their cash balance effects. Always confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Position ID to soft-delete.'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>('DELETE', `/positions/${safeId}`);
        return jsonResult({ deleted: true, id });
      }),
  );
}
