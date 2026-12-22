import { apiClient, type PaginatedResponse } from './client';

export const IBKR_DEFAULT_REPORT_TIMEZONE = 'America/New_York';
export const IBKR_FLEX_MAX_CHUNK_DAYS = 365;
export const IBKR_MAX_BULK_YEARS = 5;
export const BROKER_FLEX_TOKEN_MIN_LENGTH = 16;
export const BROKER_FLEX_TOKEN_MAX_LENGTH = 256;
export const BROKER_FLEX_QUERY_ID_MAX_LENGTH = 64;
export const BROKER_PENDING_REMARKS_MAX_LENGTH = 500;
export const BROKER_PENDING_TAGS_MAX_COUNT = 20;
export const BROKER_BATCH_IDS_MAX_COUNT = 200;

export type BrokerProvider = 'IBKR';
export type BrokerConnectionStatus = 'OK' | 'TOKEN_EXPIRED' | 'ERROR';
export type BrokerSyncTrigger = 'SCHEDULED' | 'MANUAL' | 'BULK_PERIOD';
export type BrokerSyncRunStatus = 'RUNNING' | 'COMPLETED' | 'FAILED';
export type BrokerPendingRecordKind =
  | 'TRADE'
  | 'DIVIDEND'
  | 'CASHFLOW'
  | 'FX_CONVERSION';
export type BrokerPendingItemStatus = 'PENDING' | 'APPROVED' | 'DISMISSED';
export type BrokerTargetMode = 'CREATE_NEW' | 'EXISTING_POSITION';
export type BrokerCashflowType = 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';

export type BrokerValidationErrorCode =
  | 'INVALID_STOCK_SYMBOL'
  | 'STOCK_CURRENCY_MISMATCH'
  | 'UNSUPPORTED_CURRENCY'
  | 'FUTURE_DATE'
  | 'TARGET_POSITION_REQUIRED'
  | 'TARGET_POSITION_GONE'
  | 'INVALID_DATE'
  | 'INVALID_AMOUNT'
  | 'INVALID_FX_PAIR'
  | 'INVALID_TAG'
  | 'INVALID_SIDE'
  | 'INVALID_CASHFLOW_TYPE';

export type BrokerSyncErrorCode =
  | 'BROKER_SYNC_NOT_CONFIGURED'
  | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_ALREADY_EXISTS'
  | 'CREDENTIAL_DECRYPT_FAILED'
  | 'TOKEN_REQUIRED'
  | 'INVALID_TIMEZONE'
  | 'INVALID_DRAFT_FIELD'
  | 'SYNC_ALREADY_RUNNING'
  | 'SYNC_INTERRUPTED'
  | 'SYNC_FAILED'
  | 'INVALID_DATE_RANGE'
  | 'DATE_RANGE_TOO_LONG'
  | 'ITEM_NOT_PENDING'
  | 'ITEM_VALIDATION_FAILED'
  | 'TARGET_POSITION_GONE'
  | 'TOKEN_EXPIRED'
  | 'INVALID_QUERY_ID'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'RESPONSE_TOO_LARGE'
  | 'INVALID_XML';

export interface StagedTradeDraft {
  recordKind: 'TRADE';
  date: string;
  symbol: string;
  listingExchange: string | null;
  isin: string | null;
  conid: string | null;
  description: string | null;
  side: 'BUY' | 'SELL';
  quantity: string;
  price: string;
  fees: string;
  currency: string;
  remarks: string | null;
  tags?: string[];
}

export interface StagedDividendDraft {
  recordKind: 'DIVIDEND';
  date: string;
  symbol: string;
  description: string | null;
  amount: string;
  currency: string;
  remarks: string | null;
  tags?: string[];
}

export interface StagedCashflowDraft {
  recordKind: 'CASHFLOW';
  date: string;
  type: BrokerCashflowType;
  amount: string;
  currency: string;
  symbol: string | null;
  description: string | null;
  remarks: string | null;
  tags?: string[];
}

export interface StagedFxConversionDraft {
  recordKind: 'FX_CONVERSION';
  date: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCost: string;
  transactionCostCurrency: string;
  remarks: string | null;
  tags?: string[];
}

export type StagedBrokerDraft =
  | StagedTradeDraft
  | StagedDividendDraft
  | StagedCashflowDraft
  | StagedFxConversionDraft;

export type IbkrRawPayload =
  | Record<string, string>
  | { fills: Record<string, string>[] };

export interface BrokerConnection {
  connected: boolean;
  provider: BrokerProvider;
  tokenLast4: string | null;
  flexQueryId: string | null;
  reportTimezone: string;
  autoSyncEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncCursorDate: string | null;
  lastSyncStatus: BrokerConnectionStatus | null;
  lastSyncErrorCode: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface UpsertIbkrConnectionInput {
  token?: string;
  flexQueryId: string;
  reportTimezone?: string;
  autoSyncEnabled?: boolean;
}

export interface TestIbkrConnectionInput {
  token?: string;
  flexQueryId?: string;
}

export interface TestIbkrConnectionResponse {
  ok: boolean;
}

export interface TriggerBrokerSyncInput {
  fromDate?: string;
  toDate?: string;
}

export interface BrokerSyncRun {
  id: string;
  connectionId: string;
  trigger: BrokerSyncTrigger;
  fromDate: string;
  toDate: string;
  status: BrokerSyncRunStatus;
  stagedCount: number | null;
  duplicateCount: number | null;
  unsupportedCount: number | null;
  unsupportedBreakdown: Record<string, number> | null;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface BrokerPendingItem {
  id: string;
  connectionId: string;
  syncRunId: string | null;
  externalId: string;
  recordKind: BrokerPendingRecordKind;
  status: BrokerPendingItemStatus;
  rawPayload: IbkrRawPayload;
  draftPayload: StagedBrokerDraft;
  targetMode: BrokerTargetMode | null;
  targetPositionId: string | null;
  newPositionGroupKey: string | null;
  validationErrors: BrokerValidationErrorCode[];
  committedEntityType: string | null;
  committedEntityId: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListBrokerSyncRunsQuery {
  page?: number;
  pageSize?: number;
}

export interface ListBrokerPendingItemsQuery {
  status?: BrokerPendingItemStatus;
  recordKind?: BrokerPendingRecordKind;
  syncRunId?: string;
  hasErrors?: boolean;
  page?: number;
  pageSize?: number;
}

export interface PendingItemDraftPatch {
  date?: string;
  symbol?: string;
  side?: 'BUY' | 'SELL';
  quantity?: string;
  price?: string;
  fees?: string;
  type?: BrokerCashflowType;
  amount?: string;
  currency?: string;
  fromCurrency?: string;
  fromAmount?: string;
  toCurrency?: string;
  toAmount?: string;
  transactionCost?: string;
  transactionCostCurrency?: string;
  remarks?: string | null;
  tags?: string[];
}

export interface UpdateBrokerPendingItemInput {
  draft?: PendingItemDraftPatch;
  targetMode?: BrokerTargetMode;
  targetPositionId?: string | null;
}

export interface ApproveBrokerPendingItemsResponse {
  approvedCount: number;
  createdPositionCount: number;
}

export interface DismissBrokerPendingItemsResponse {
  dismissedCount: number;
}

export function getIbkrConnection(): Promise<BrokerConnection> {
  return apiClient<BrokerConnection>('/broker-sync/connections/ibkr');
}

export function upsertIbkrConnection(
  input: UpsertIbkrConnectionInput,
): Promise<BrokerConnection> {
  return apiClient<BrokerConnection>('/broker-sync/connections/ibkr', {
    method: 'PUT',
    body: input,
  });
}

export function testIbkrConnection(
  input: TestIbkrConnectionInput,
): Promise<TestIbkrConnectionResponse> {
  return apiClient<TestIbkrConnectionResponse>(
    '/broker-sync/connections/ibkr/test',
    {
      method: 'POST',
      body: input,
    },
  );
}

export function deleteIbkrConnection(): Promise<void> {
  return apiClient<void>('/broker-sync/connections/ibkr', {
    method: 'DELETE',
  });
}

export function triggerIbkrSync(
  input: TriggerBrokerSyncInput = {},
): Promise<BrokerSyncRun> {
  return apiClient<BrokerSyncRun>('/broker-sync/ibkr/sync', {
    method: 'POST',
    body: input,
  });
}

export function getBrokerSyncRuns(
  query: ListBrokerSyncRunsQuery = {},
): Promise<PaginatedResponse<BrokerSyncRun>> {
  return apiClient<PaginatedResponse<BrokerSyncRun>>('/broker-sync/runs', {
    params: {
      ...(query.page !== undefined ? { page: query.page } : {}),
      ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
    },
  });
}

export function getBrokerPendingItems(
  query: ListBrokerPendingItemsQuery = {},
): Promise<PaginatedResponse<BrokerPendingItem>> {
  return apiClient<PaginatedResponse<BrokerPendingItem>>(
    '/broker-sync/pending',
    {
      params: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.recordKind ? { recordKind: query.recordKind } : {}),
        ...(query.syncRunId ? { syncRunId: query.syncRunId } : {}),
        ...(query.hasErrors !== undefined
          ? { hasErrors: String(query.hasErrors) }
          : {}),
        ...(query.page !== undefined ? { page: query.page } : {}),
        ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
      },
    },
  );
}

export function updateBrokerPendingItem(
  id: string,
  input: UpdateBrokerPendingItemInput,
): Promise<BrokerPendingItem> {
  return apiClient<BrokerPendingItem>(`/broker-sync/pending/${id}`, {
    method: 'PATCH',
    body: input,
  });
}

export function approveBrokerPendingItems(
  ids: string[],
): Promise<ApproveBrokerPendingItemsResponse> {
  return apiClient<ApproveBrokerPendingItemsResponse>(
    '/broker-sync/pending/approve',
    {
      method: 'POST',
      body: { ids },
    },
  );
}

export function dismissBrokerPendingItems(
  ids: string[],
): Promise<DismissBrokerPendingItemsResponse> {
  return apiClient<DismissBrokerPendingItemsResponse>(
    '/broker-sync/pending/dismiss',
    {
      method: 'POST',
      body: { ids },
    },
  );
}

export function restoreBrokerPendingItem(
  id: string,
): Promise<BrokerPendingItem> {
  return apiClient<BrokerPendingItem>(`/broker-sync/pending/${id}/restore`, {
    method: 'POST',
  });
}
