import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  CASHFLOW_TYPES,
  compactObject,
  isoDateTimeSchema,
  isoDaySchema,
  jsonResult,
  nonNegativeDecimalStringSchema,
  positiveDecimalStringSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

// Mirrors backend `src/portfolio/constants.ts` (`SUPPORTED_CURRENCIES`).
const SUPPORTED_CURRENCIES = [
  'AUD',
  'CAD',
  'CHF',
  'CNY',
  'EUR',
  'GBP',
  'HKD',
  'JPY',
  'USD',
] as const;

const BROKER_PENDING_ITEM_STATUSES = [
  'PENDING',
  'APPROVED',
  'DISMISSED',
] as const;

const BROKER_PENDING_RECORD_KINDS = [
  'TRADE',
  'DIVIDEND',
  'CASHFLOW',
  'FX_CONVERSION',
] as const;

const BROKER_TARGET_MODES = ['CREATE_NEW', 'EXISTING_POSITION'] as const;
const TRADE_SIDES = ['BUY', 'SELL'] as const;

const BROKER_PENDING_REMARKS_MAX_LENGTH = 500;
const BROKER_PENDING_TAGS_MAX_COUNT = 20;
const BROKER_BATCH_IDS_MAX_COUNT = 200;
const MAX_BROKER_SYNC_RUNS_PAGE_SIZE = 100;
const MAX_BROKER_PENDING_ITEMS_PAGE_SIZE = 100;

const uuidSchema = z.string().uuid();
const currencySchema = z.enum(SUPPORTED_CURRENCIES);

const pendingItemDraftPatchSchema = z
  .object({
    date: isoDateTimeSchema.optional(),
    symbol: z.string().trim().min(1).max(32).optional(),
    side: z.enum(TRADE_SIDES).optional(),
    quantity: positiveDecimalStringSchema.optional(),
    price: nonNegativeDecimalStringSchema.optional(),
    fees: nonNegativeDecimalStringSchema.optional(),
    type: z.enum(CASHFLOW_TYPES).optional(),
    amount: positiveDecimalStringSchema.optional(),
    currency: currencySchema.optional(),
    fromCurrency: currencySchema.optional(),
    fromAmount: positiveDecimalStringSchema.optional(),
    toCurrency: currencySchema.optional(),
    toAmount: positiveDecimalStringSchema.optional(),
    transactionCost: nonNegativeDecimalStringSchema.optional(),
    transactionCostCurrency: currencySchema.optional(),
    remarks: z
      .string()
      .max(BROKER_PENDING_REMARKS_MAX_LENGTH)
      .nullable()
      .optional(),
    tags: z.array(uuidSchema).max(BROKER_PENDING_TAGS_MAX_COUNT).optional(),
  })
  .strict();

export function registerBrokerSyncTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'get_broker_sync_runs',
    {
      title: 'List broker sync runs',
      description:
        'Returns server-paginated IBKR Flex sync runs (newest first), including status, staged/duplicate/unsupported counts, unsupported breakdown, and error codes. Requires the `broker:sync` token scope.',
      inputSchema: {
        page: z.number().int().min(1).default(1),
        pageSize: z
          .number()
          .int()
          .min(1)
          .max(MAX_BROKER_SYNC_RUNS_PAGE_SIZE)
          .default(20),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (params) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/broker-sync/runs',
          { query: params },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'trigger_broker_sync',
    {
      title: 'Trigger IBKR Flex sync',
      description:
        'Starts an asynchronous IBKR Flex sync run (returns HTTP 202 with the RUNNING run). Omit both dates for an incremental sync; pass both `fromDate` and `toDate` (UTC YYYY-MM-DD, up to 5 years back) for a bulk period sync. Poll `get_broker_sync_runs` until status leaves RUNNING. Requires `broker:sync`.',
      inputSchema: {
        fromDate: isoDaySchema
          .optional()
          .describe('UTC start date (YYYY-MM-DD) for bulk period sync.'),
        toDate: isoDaySchema
          .optional()
          .describe('UTC end date (YYYY-MM-DD) for bulk period sync.'),
      },
      annotations: { ...WRITE_ANNOTATIONS, openWorldHint: true },
    },
    (input) =>
      runTool(async () => {
        const hasFrom = input.fromDate !== undefined;
        const hasTo = input.toDate !== undefined;
        if (hasFrom !== hasTo) {
          throw new Error(
            'Provide both "fromDate" and "toDate" for a bulk period sync, or omit both for an incremental sync.',
          );
        }
        if (hasFrom && hasTo && input.fromDate! > input.toDate!) {
          throw new Error('"fromDate" must be on or before "toDate".');
        }
        const data = await client.requestJson<unknown>(
          'POST',
          '/broker-sync/ibkr/sync',
          { body: compactObject(input) },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'list_broker_pending_items',
    {
      title: 'List staged broker inbox items',
      description:
        'Returns server-paginated staged IBKR inbox items (newest first), including `draftPayload`, `rawPayload`, position target fields, and `validationErrors`. Requires `broker:sync`.',
      inputSchema: {
        status: z.enum(BROKER_PENDING_ITEM_STATUSES).optional(),
        recordKind: z.enum(BROKER_PENDING_RECORD_KINDS).optional(),
        syncRunId: uuidSchema
          .optional()
          .describe('Filter to items created by one sync run UUID.'),
        hasErrors: z
          .boolean()
          .optional()
          .describe('When true, return only items with validation errors.'),
        page: z.number().int().min(1).default(1),
        pageSize: z
          .number()
          .int()
          .min(1)
          .max(MAX_BROKER_PENDING_ITEMS_PAGE_SIZE)
          .default(50),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (params) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/broker-sync/pending',
          { query: params },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_broker_pending_item',
    {
      title: 'Edit a staged broker inbox item',
      description:
        'Updates editable draft fields and/or position target (`targetMode`, `targetPositionId`) on a PENDING broker item and re-runs server validation. Pass `null` for `draft.remarks` or `targetPositionId` to clear them. Requires `broker:sync`.',
      inputSchema: {
        id: uuidSchema.describe('Pending broker item UUID.'),
        draft: pendingItemDraftPatchSchema.optional(),
        targetMode: z.enum(BROKER_TARGET_MODES).optional(),
        targetPositionId: uuidSchema
          .nullable()
          .optional()
          .describe(
            'Target position UUID. Pass null to clear (CREATE_NEW for TRADE; re-auto-match for DIVIDEND).',
          ),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, draft, targetMode, targetPositionId }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const body = compactObject({
          draft: draft ? compactObject(draft) : undefined,
          targetMode,
          targetPositionId,
        });
        const data = await client.requestJson<unknown>(
          'PATCH',
          `/broker-sync/pending/${safeId}`,
          { body },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'approve_broker_pending_items',
    {
      title: 'Approve staged broker inbox items',
      description:
        'Commits one or more valid PENDING broker items into real journal entries (positions, transactions, cashflows, or FX conversions) in one atomic transaction. Fails all-or-nothing if any selected item has validation errors. Confirm with the user before calling unless they explicitly asked to approve these items. Requires `broker:sync`.',
      inputSchema: {
        ids: z
          .array(uuidSchema)
          .min(1)
          .max(BROKER_BATCH_IDS_MAX_COUNT)
          .describe('UUIDs of pending broker items to approve (1–200).'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    ({ ids }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/broker-sync/pending/approve',
          { body: { ids } },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'dismiss_broker_pending_items',
    {
      title: 'Dismiss staged broker inbox items',
      description:
        'Moves one or more PENDING broker items to DISMISSED so they leave the review queue without importing. Dismissed rows still prevent duplicate re-staging and can be restored in the Broker Sync web page. Requires `broker:sync`.',
      inputSchema: {
        ids: z
          .array(uuidSchema)
          .min(1)
          .max(BROKER_BATCH_IDS_MAX_COUNT)
          .describe('UUIDs of pending broker items to dismiss (1–200).'),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ ids }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'POST',
          '/broker-sync/pending/dismiss',
          { body: { ids } },
        );
        return jsonResult(data);
      }),
  );
}
