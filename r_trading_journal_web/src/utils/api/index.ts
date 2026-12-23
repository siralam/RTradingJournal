// Infrastructure
export {
  ApiError,
  setAccessToken,
  getAccessToken,
  onUnauthorized,
  isFxRatesUnavailableError,
  isPriceDataUnavailableError,
  priceDataUnavailableTickers,
  errorReferenceCode,
  apiErrorCode,
} from './client';
export type { PaginatedResponse } from './client';

// Auth
export {
  getAuthProfile,
  changePassword,
  signOutOtherSessions,
  refreshSession,
  googleSignIn,
  googleLink,
  googleUnlink,
  // Onboarding card endpoints (Phase 12)
  emailStatus,
  verifyOtp,
  resendOtp,
  signupWithToken,
  loginWithOptionalToken,
  logout,
  forgotPassword,
  resetPassword,
} from './auth';

// User Settings
export { getUserSettings, updateUserSettings } from './userSettings';

// Transactions
export {
  getTransactions,
  getTransactionsPaginated,
  getTransactionsByPosition,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  bulkDeleteTransactions,
} from './transactions';
export type {
  TransactionsQuery,
  TransactionFilter,
  TransactionSortBy,
  TransactionSortDir,
} from './transactions';

// Tags
export { getTags, createTag, updateTag, deleteTag } from './tags';

// Notifications (header bell)
export {
  getNotifications,
  markAllNotificationsRead,
  createNotification,
} from './notifications';

// Positions
export {
  getOpenPositions,
  getClosedPositions,
  getPositions,
  getPositionsPaginated,
  createPosition,
  updatePosition,
  updateManualPrice,
  deletePosition,
  bulkDeletePositions,
  nukeAllPositions,
} from './positions';
export type {
  ClosedPositionSortBy,
  ClosedPositionSortDir,
  ClosedPositionFilter,
  ClosedPositionsQuery,
} from './positions';

// Portfolio (server-aggregated metrics + equity curve)
export {
  getPortfolioMetrics,
  getNavHistory,
  getBasketHistory,
} from './portfolio';

// Benchmarks (backfilled close series for the performance chart)
export { getBenchmarkHistory } from './benchmarks';

// Cashflows
export {
  getCashflows,
  getCashflowsPaginated,
  addCashflow,
  updateCashflow,
  deleteCashflow,
  bulkDeleteCashflows,
} from './cashflows';
export type {
  CashflowsQuery,
  CashflowFilter,
  CashflowSortBy,
  CashflowSortDir,
} from './cashflows';

// Recurring Cashflows
export {
  getRecurringCashflows,
  addRecurringCashflow,
  updateRecurringCashflow,
  deleteRecurringCashflow,
  regenerateRecurringCashflows,
} from './recurringCashflows';

// FX Conversions
export {
  getFXConversions,
  getFXConversionsPaginated,
  addFXConversion,
  updateFXConversion,
  deleteFXConversion,
  bulkDeleteFXConversions,
} from './fxConversions';
export type {
  FXConversionsQuery,
  FXConversionSortBy,
  FXConversionSortDir,
} from './fxConversions';

// Recurring FX Conversions
export {
  getRecurringFXConversions,
  addRecurringFXConversion,
  updateRecurringFXConversion,
  deleteRecurringFXConversion,
  regenerateRecurringFXConversions,
} from './recurringFxConversions';

// Data import (CSV route + AI session)
export {
  createCsvImport,
  getLatestImportSession,
  getImportSession,
  commitImportSession,
  discardImportSession,
  createAiSession,
  appendAiMessage,
  getAiSession,
} from './import';
export type { CreateCsvImportInput, CreateAiSessionInput } from './import';

// LLM (AI chat)
export { getLlmModels, sendLlmChat } from './llm';
export type { SendLlmChatInput } from './llm';

// Support (Help & Feedback)
export { createSupportRequest } from './support';
export type {
  CreateSupportRequestInput,
  SupportAttachmentOutcome,
  SupportRequestCategory,
  SupportRequestCreated,
  SupportRequestType,
} from './support';

// Roadmap (the user-facing timeline)
export { getRoadmap } from './roadmap';

// Data export
export {
  getExportCsv,
  type ExportCsvParams,
  type ExportEndpoint,
  type ExportRecordKind,
} from './export';

export {
  getBrokerConnections,
  getIbkrConnection,
  upsertIbkrConnection,
  testIbkrConnection,
  deleteIbkrConnection,
  getFutuConnection,
  generateFutuKeyPair,
  upsertFutuConnection,
  testFutuConnection,
  deleteFutuConnection,
  triggerIbkrSync,
  triggerFutuSync,
  getBrokerSyncRuns,
  getBrokerPendingItems,
  updateBrokerPendingItem,
  approveBrokerPendingItems,
  dismissBrokerPendingItems,
  restoreBrokerPendingItem,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  IBKR_FLEX_MAX_CHUNK_DAYS,
  IBKR_MAX_BULK_YEARS,
  FUTU_DEFAULT_REPORT_TIMEZONE,
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_MAX_CHUNK_DAYS,
  FUTU_MAX_BULK_YEARS,
  FUTU_APP_KEY_MIN_LENGTH,
  FUTU_APP_KEY_MAX_LENGTH,
  FUTU_PRIVATE_KEY_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MIN_LENGTH,
  BROKER_FLEX_TOKEN_MAX_LENGTH,
  BROKER_FLEX_QUERY_ID_MAX_LENGTH,
  BROKER_PENDING_REMARKS_MAX_LENGTH,
  BROKER_PENDING_TAGS_MAX_COUNT,
  BROKER_BATCH_IDS_MAX_COUNT,
} from './brokerSync';
export type {
  BrokerProvider,
  BrokerConnectionStatus,
  BrokerSyncTrigger,
  BrokerSyncRunStatus,
  BrokerPendingRecordKind,
  BrokerPendingItemStatus,
  BrokerTargetMode,
  BrokerCashflowType,
  BrokerValidationErrorCode,
  BrokerSyncErrorCode,
  StagedTradeDraft,
  StagedDividendDraft,
  StagedCashflowDraft,
  StagedFxConversionDraft,
  StagedBrokerDraft,
  BrokerRawPayload,
  IbkrRawPayload,
  FutuAuthorizedAccount,
  FutuProviderConfig,
  GenerateFutuKeyPairResponse,
  UpsertFutuConnectionInput,
  TestFutuConnectionInput,
  TestFutuConnectionResponse,
  BrokerConnection,
  UpsertIbkrConnectionInput,
  TestIbkrConnectionInput,
  TestIbkrConnectionResponse,
  TriggerBrokerSyncInput,
  BrokerSyncRun,
  BrokerPendingItem,
  ListBrokerSyncRunsQuery,
  ListBrokerPendingItemsQuery,
  PendingItemDraftPatch,
  UpdateBrokerPendingItemInput,
  ApproveBrokerPendingItemsResponse,
  DismissBrokerPendingItemsResponse,
} from './brokerSync';
