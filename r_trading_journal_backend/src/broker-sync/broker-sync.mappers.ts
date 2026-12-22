import type {
  BrokerConnection,
  BrokerPendingItem,
  BrokerSyncRun,
} from '@prisma/client';
import { isoDay } from '../common/nearest-prior-resolver';
import type {
  BrokerConnectionResponseDto,
  BrokerPendingItemResponseDto,
  BrokerSyncRunResponseDto,
} from './dto';
import type { IbkrRawPayload, StagedBrokerDraft } from './ibkr/ibkr-flex.types';
import {
  IBKR_DEFAULT_REPORT_TIMEZONE,
  type BrokerValidationErrorCode,
} from './broker-sync.constants';

const ALLOWED_RAW_PAYLOAD_KEYS = new Set([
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

export function sanitizeRawPayload(raw: unknown): IbkrRawPayload {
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
): BrokerConnectionResponseDto {
  if (!conn) {
    return {
      connected: false,
      provider: 'IBKR',
      tokenLast4: null,
      flexQueryId: null,
      reportTimezone: IBKR_DEFAULT_REPORT_TIMEZONE,
      autoSyncEnabled: false,
      lastSyncedAt: null,
      lastSyncCursorDate: null,
      lastSyncStatus: null,
      lastSyncErrorCode: null,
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
    lastSyncedAt: conn.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    lastSyncCursorDate: conn.lastSyncCursorDate
      ? isoDay(conn.lastSyncCursorDate)
      : null,
    lastSyncStatus: conn.lastSyncStatus,
    lastSyncErrorCode: conn.lastSyncErrorCode,
    createdAt: conn.createdAt.toISOString(),
    updatedAt: conn.updatedAt.toISOString(),
  };
}

export function mapSyncRunToDto(run: BrokerSyncRun): BrokerSyncRunResponseDto {
  const breakdown =
    run.unsupportedBreakdown &&
    typeof run.unsupportedBreakdown === 'object' &&
    !Array.isArray(run.unsupportedBreakdown)
      ? (run.unsupportedBreakdown as Record<string, number>)
      : null;
  return {
    id: run.id,
    connectionId: run.connectionId,
    trigger: run.trigger,
    fromDate: isoDay(run.fromDate),
    toDate: isoDay(run.toDate),
    status: run.status,
    stagedCount: run.stagedCount,
    duplicateCount: run.duplicateCount,
    unsupportedCount: run.unsupportedCount,
    unsupportedBreakdown: breakdown,
    errorCode: run.errorCode,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
  };
}

export function mapPendingItemToDto(
  item: BrokerPendingItem,
): BrokerPendingItemResponseDto {
  const validationErrors = Array.isArray(item.validationErrors)
    ? (item.validationErrors as BrokerValidationErrorCode[])
    : [];
  return {
    id: item.id,
    connectionId: item.connectionId,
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
