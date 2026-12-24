import {
  BrokerProvider,
  type BrokerConnection,
  type BrokerPendingItem,
  type BrokerSyncRun,
} from '@prisma/client';
import { isoDay } from '../common/nearest-prior-resolver';
import type {
  BrokerConnectionResponseDto,
  BrokerPendingItemResponseDto,
  BrokerSyncRunResponseDto,
} from './dto';
import type { BrokerRawPayload, StagedBrokerDraft } from './broker-sync.types';
import { parseFutuProviderConfig } from './futu/futu-sync.adapter';
import {
  FUTU_DEFAULT_REPORT_TIMEZONE,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  type BrokerValidationErrorCode,
} from './broker-sync.constants';

const ALLOWED_RAW_PAYLOAD_KEYS = new Set([
  // IBKR fields
  'symbol',
  'conid',
  'isin',
  'listingExchange',
  'currency',
  'assetCategory',
  'subCategory',
  'ibOrderID',
  'ibExecID',
  'tradeID',
  'transactionID',
  'dateTime',
  'tradeDate',
  'settleDate',
  'quantity',
  'tradePrice',
  'proceeds',
  'ibCommission',
  'ibCommissionCurrency',
  'buySell',
  'levelOfDetail',
  'description',
  'type',
  'amount',
  'actionID',
  'multiplier',
  'exchange',
  // Futu fields (explicitly excludes card numbers, keys, and tokens)
  'order_id',
  'deal_id',
  'fill_id',
  'trd_side',
  'side',
  'code',
  'stock_name',
  'security_type',
  'qty',
  'price',
  'total_fee',
  'fee_currency',
  'fees',
  'transaction_name',
  'created_time',
  'cash_change',
  'balance',
  'status',
  'create_time',
  'updated_time',
  'fill_time',
  'market',
  'symbol_pair',
  'base',
  'quote',
]);

function keepAllowedAttrs(
  row: Record<string, unknown>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!ALLOWED_RAW_PAYLOAD_KEYS.has(key)) continue;
    if (typeof value === 'string') {
      clean[key] = value;
    }
  }
  return clean;
}

export function sanitizeRawPayload(raw: unknown): BrokerRawPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.fills)) {
    const fills = obj.fills
      .filter(
        (entry): entry is Record<string, unknown> =>
          entry !== null && typeof entry === 'object' && !Array.isArray(entry),
      )
      .map(keepAllowedAttrs);
    return { fills };
  }
  return keepAllowedAttrs(obj);
}

export function mapConnectionToDto(
  conn: BrokerConnection | null,
  provider: BrokerProvider = BrokerProvider.IBKR,
): BrokerConnectionResponseDto {
  if (!conn) {
    return {
      connected: false,
      provider,
      tokenLast4: null,
      flexQueryId: null,
      reportTimezone:
        provider === BrokerProvider.FUTU
          ? FUTU_DEFAULT_REPORT_TIMEZONE
          : IBKR_DEFAULT_REPORT_TIMEZONE,
      autoSyncEnabled: false,
      autoApproveEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: null,
      lastSyncErrorCode: null,
      providerConfig: null,
      createdAt: null,
      updatedAt: null,
    };
  }
  return {
    connected: true,
    provider: conn.provider,
    tokenLast4: conn.tokenLast4,
    flexQueryId: conn.flexQueryId,
    reportTimezone: conn.reportTimezone,
    autoSyncEnabled: conn.autoSyncEnabled,
    autoApproveEnabled: conn.autoApproveEnabled,
    lastSyncedAt: conn.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    lastSyncCursorDate: conn.lastSyncCursorDate
      ? isoDay(conn.lastSyncCursorDate)
      : null,
    lastSyncStatus: conn.lastSyncStatus,
    lastSyncErrorCode: conn.lastSyncErrorCode,
    providerConfig:
      conn.provider === BrokerProvider.FUTU
        ? parseFutuProviderConfig(conn.providerConfig)
        : null,
    createdAt: conn.createdAt.toISOString(),
    updatedAt: conn.updatedAt.toISOString(),
  };
}

type SyncRunWithOptionalConnection = BrokerSyncRun & {
  connection?: { provider: BrokerProvider };
};

export function mapSyncRunToDto(
  run: SyncRunWithOptionalConnection,
  provider?: BrokerProvider,
): BrokerSyncRunResponseDto {
  const breakdown =
    run.unsupportedBreakdown &&
    typeof run.unsupportedBreakdown === 'object' &&
    !Array.isArray(run.unsupportedBreakdown)
      ? (run.unsupportedBreakdown as Record<string, number>)
      : null;
  return {
    id: run.id,
    connectionId: run.connectionId,
    provider: provider ?? run.connection?.provider ?? BrokerProvider.IBKR,
    trigger: run.trigger,
    fromDate: isoDay(run.fromDate),
    toDate: isoDay(run.toDate),
    status: run.status,
    stagedCount: run.stagedCount,
    autoApprovedCount: run.autoApprovedCount,
    duplicateCount: run.duplicateCount,
    unsupportedCount: run.unsupportedCount,
    unsupportedBreakdown: breakdown,
    errorCode: run.errorCode,
    errorDetail: run.errorDetail ?? null,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
  };
}

type PendingItemWithOptionalConnection = BrokerPendingItem & {
  connection?: { provider: BrokerProvider };
};

export function mapPendingItemToDto(
  item: PendingItemWithOptionalConnection,
  provider?: BrokerProvider,
): BrokerPendingItemResponseDto {
  const validationErrors = Array.isArray(item.validationErrors)
    ? (item.validationErrors as BrokerValidationErrorCode[])
    : [];
  return {
    id: item.id,
    connectionId: item.connectionId,
    provider: provider ?? item.connection?.provider ?? BrokerProvider.IBKR,
    syncRunId: item.syncRunId,
    externalId: item.externalId,
    recordKind: item.recordKind,
    status: item.status,
    rawPayload: sanitizeRawPayload(item.rawPayload),
    draftPayload: item.draftPayload as unknown as StagedBrokerDraft,
    targetMode: item.targetMode,
    targetPositionId: item.targetPositionId,
    newPositionGroupKey: item.newPositionGroupKey,
    validationErrors,
    committedEntityType: item.committedEntityType,
    committedEntityId: item.committedEntityId,
    resolvedAt: item.resolvedAt ? item.resolvedAt.toISOString() : null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}
