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
  nonNegativeDecimalStringSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  RECURRENCE_END_TYPES,
  RECURRENCE_FREQUENCIES,
  runTool,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerRecurringTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  // --- Recurring Cashflows ---

  server.registerTool(
    'list_recurring_cashflows',
    {
      title: 'List recurring cashflow templates',
      description: 'Returns all recurring cashflow templates for the user.',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/recurring-cashflows',
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_recurring_cashflow',
    {
      title: 'Create a recurring cashflow template',
      description:
        'Creates a repeating cashflow schedule (DAILY, WEEKLY, MONTHLY, YEARLY).',
      inputSchema: {
        type: z.enum(CASHFLOW_TYPES),
        currency: z.string().trim().length(3),
        amount: positiveDecimalStringSchema,
        frequency: z.enum(RECURRENCE_FREQUENCIES),
        interval: z.number().int().min(1),
        startDate: isoDateTimeSchema,
        endType: z.enum(RECURRENCE_END_TYPES),
        endCount: z.number().int().min(1).optional(),
        endDate: isoDateTimeSchema.optional(),
        isActive: z.boolean().optional(),
        backfillFromStartDate: z.boolean().optional(),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/recurring-cashflows',
          {
            body: compactObject({
              ...input,
              currency: input.currency.toUpperCase(),
            }),
          },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_recurring_cashflow',
    {
      title: 'Update a recurring cashflow template',
      description:
        'Updates a recurring cashflow template (can also pause/resume via `isActive`).',
      inputSchema: {
        id: nonEmptyIdSchema,
        type: z.enum(CASHFLOW_TYPES).optional(),
        currency: z.string().trim().length(3).optional(),
        amount: positiveDecimalStringSchema.optional(),
        frequency: z.enum(RECURRENCE_FREQUENCIES).optional(),
        interval: z.number().int().min(1).optional(),
        startDate: isoDateTimeSchema.optional(),
        endType: z.enum(RECURRENCE_END_TYPES).optional(),
        endCount: z.number().int().min(1).optional(),
        endDate: isoDateTimeSchema.optional(),
        isActive: z.boolean().optional(),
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
          `/recurring-cashflows/${safeId}`,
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
    'delete_recurring_cashflow',
    {
      title: 'Soft-delete a recurring cashflow template',
      description:
        'Soft-deletes a recurring cashflow template (existing generated cashflows stay intact). Confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema,
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>(
          'DELETE',
          `/recurring-cashflows/${safeId}`,
        );
        return jsonResult({ deleted: true, id });
      }),
  );

  server.registerTool(
    'regenerate_recurring_cashflows',
    {
      title: 'Generate due recurring cashflows now',
      description:
        'Generates any due cashflows from active recurring templates up to now.',
      annotations: WRITE_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/recurring-cashflows/regenerate',
        );
        return jsonResult(data);
      }),
  );

  // --- Recurring FX Conversions ---

  server.registerTool(
    'list_recurring_fx_conversions',
    {
      title: 'List recurring FX conversion templates',
      description:
        'Returns all recurring FX conversion templates for the user.',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/recurring-fx-conversions',
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_recurring_fx_conversion',
    {
      title: 'Create a recurring FX conversion template',
      description:
        'Creates a repeating FX conversion schedule (each generated entry computes `toAmount` from live FX at generation time).',
      inputSchema: {
        fromCurrency: z.string().trim().length(3),
        fromAmount: positiveDecimalStringSchema,
        toCurrency: z.string().trim().length(3),
        transactionCostCurrency: z.string().trim().length(3),
        transactionCost: nonNegativeDecimalStringSchema,
        frequency: z.enum(RECURRENCE_FREQUENCIES),
        interval: z.number().int().min(1),
        startDate: isoDateTimeSchema,
        endType: z.enum(RECURRENCE_END_TYPES),
        endCount: z.number().int().min(1).optional(),
        endDate: isoDateTimeSchema.optional(),
        isActive: z.boolean().optional(),
        backfillFromStartDate: z.boolean().optional(),
        remarks: z.string().optional(),
        tags: z.array(z.string()).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/recurring-fx-conversions',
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
    'update_recurring_fx_conversion',
    {
      title: 'Update a recurring FX conversion template',
      description:
        'Updates a recurring FX conversion template (can also pause/resume via `isActive`).',
      inputSchema: {
        id: nonEmptyIdSchema,
        fromCurrency: z.string().trim().length(3).optional(),
        fromAmount: positiveDecimalStringSchema.optional(),
        toCurrency: z.string().trim().length(3).optional(),
        transactionCostCurrency: z.string().trim().length(3).optional(),
        transactionCost: nonNegativeDecimalStringSchema.optional(),
        frequency: z.enum(RECURRENCE_FREQUENCIES).optional(),
        interval: z.number().int().min(1).optional(),
        startDate: isoDateTimeSchema.optional(),
        endType: z.enum(RECURRENCE_END_TYPES).optional(),
        endCount: z.number().int().min(1).optional(),
        endDate: isoDateTimeSchema.optional(),
        isActive: z.boolean().optional(),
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
          `/recurring-fx-conversions/${safeId}`,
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
    'delete_recurring_fx_conversion',
    {
      title: 'Soft-delete a recurring FX conversion template',
      description:
        'Soft-deletes a recurring FX conversion template. Confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema,
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>(
          'DELETE',
          `/recurring-fx-conversions/${safeId}`,
        );
        return jsonResult({ deleted: true, id });
      }),
  );

  server.registerTool(
    'regenerate_recurring_fx_conversions',
    {
      title: 'Generate due recurring FX conversions now',
      description:
        'Generates any due FX conversions from active recurring templates up to now.',
      annotations: WRITE_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/recurring-fx-conversions/regenerate',
        );
        return jsonResult(data);
      }),
  );
}
