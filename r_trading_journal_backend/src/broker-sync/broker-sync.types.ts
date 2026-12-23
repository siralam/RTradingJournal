import type { BrokerValidationErrorCode } from './broker-sync.constants';

export type BrokerRecordKind =
  | 'TRADE'
  | 'DIVIDEND'
  | 'CASHFLOW'
  | 'FX_CONVERSION';

export type BrokerCashflowType = 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';

export interface StagedTradeDraft {
  recordKind: 'TRADE';
  assetType?: 'STOCK' | 'CRYPTO';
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

export type BrokerRawPayload =
  | Record<string, string>
  | { fills: Record<string, string>[] };

export interface StagedBrokerActivityItem {
  externalId: string;
  recordKind: BrokerRecordKind;
  draft: StagedBrokerDraft;
  rawPayload: BrokerRawPayload;
  validationErrors: BrokerValidationErrorCode[];
}

export interface UnsupportedSkipSummary {
  total: number;
  breakdown: Record<string, number>;
}

export interface NormalizedBrokerActivity {
  accountId: string | null;
  fromDate: string | null;
  toDate: string | null;
  items: StagedBrokerActivityItem[];
  unsupported: UnsupportedSkipSummary;
}
