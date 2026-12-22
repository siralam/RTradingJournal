import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  compactObject,
  DESTRUCTIVE_ANNOTATIONS,
  isoDateTimeSchema,
  jsonResult,
  nonEmptyIdSchema,
  nonNegativeDecimalStringSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerFxConversionTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'list_fx_conversions',
    {
      title: 'List FX conversions',
      description:
        'Returns server-paginated currency conversions. Optional `currency` matches rows where `fromCurrency` OR `toCurrency` equals that code.',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(25),
        sortBy: z.enum(['date']).optional(),
        sortDir: z.enum(['asc', 'desc']).optional(),
        search: z.string().max(100).optional(),
        currency: z.string().trim().length(3).optional(),
        dateFrom: isoDateTimeSchema.optional(),
        dateTo: isoDateTimeSchema.optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ currency, ...rest }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/fx-conversions',
          {
            query: {
              ...rest,
              currency: currency?.toUpperCase(),
            },
          },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_fx_conversion',
    {
      title: 'Create an FX conversion',
      description:
        'Records a currency exchange between two cash balances, including optional fee (`transactionCost` in `transactionCostCurrency`).',
      inputSchema: {
        date: isoDateTimeSchema,
        fromCurrency: z.string().trim().length(3),
        fromAmount: positiveDecimalStringSchema,
        toCurrency: z.string().trim().length(3),
        toAmount: positiveDecimalStringSchema,
        transactionCostCurrency: z.string().trim().length(3),
        transactionCost: nonNegativeDecimalStringSchema.describe(
          'Fee amount (>= 0, e.g. "0" or "2.50").',
        ),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/fx-conversions',
          {
            body: compactObject({
              ...input,
              fromCurrency: input.fromCurrency.toUpperCase(),
              toCurrency: input.toCurrency.toUpperCase(),
              transactionCostCurrency:
                input.transactionCostCurrency.toUpperCase(),
            }),
          },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_fx_conversion',
    {
      title: 'Update an FX conversion',
      description:
        'Updates an existing FX conversion and reconciles cash balances atomically.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('FX conversion ID.'),
        date: isoDateTimeSchema.optional(),
        fromCurrency: z.string().trim().length(3).optional(),
        fromAmount: positiveDecimalStringSchema.optional(),
        toCurrency: z.string().trim().length(3).optional(),
        toAmount: positiveDecimalStringSchema.optional(),
        transactionCostCurrency: z.string().trim().length(3).optional(),
        transactionCost: nonNegativeDecimalStringSchema.optional(),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, fromCurrency, toCurrency, transactionCostCurrency, ...rest }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PUT',
          `/fx-conversions/${safeId}`,
          {
            body: compactObject({
              ...rest,
              fromCurrency: fromCurrency?.toUpperCase(),
              toCurrency: toCurrency?.toUpperCase(),
              transactionCostCurrency: transactionCostCurrency?.toUpperCase(),
            }),
          },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'delete_fx_conversion',
    {
      title: 'Soft-delete an FX conversion',
      description:
        'Soft-deletes a single FX conversion and reverses its cash balance changes. Confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('FX conversion ID to soft-delete.'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>('DELETE', `/fx-conversions/${safeId}`);
        return jsonResult({ deleted: true, id });
      }),
  );
}
