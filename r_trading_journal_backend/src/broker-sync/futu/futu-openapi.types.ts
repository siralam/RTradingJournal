export interface FutuSecuritiesEnvelope<T> {
  s?: string;
  d?: T;
  errcode?: number;
  errmsg?: string;
  code?: number;
  msg?: string;
  ret_code?: number;
}

export interface FutuCryptoEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T;
  ret_code?: number;
}

export interface FutuServerTimeResponse {
  server_time_ms?: string | number;
}

export interface FutuAuthorizedAccount {
  account_id?: unknown;
  account_id_str?: string;
  display_name?: string;
  security_firm?: string;
  enable_market?: number[];
  acc_type?: string;
}

export interface FutuAuthorizedAccountsData {
  accounts?: FutuAuthorizedAccount[];
}

export interface FutuOrder {
  order_id: string;
  side?: string;
  order_status?: string;
  code?: string;
  exchange?: string;
  stock_name?: string;
  security_type?: string;
  currency?: string;
  qty?: string | number;
  price?: string | number;
  dealt_qty?: string | number;
  dealt_avg_price?: string | number;
  create_time?: string | number;
  updated_time?: string | number;
}

export interface FutuOrdersHistoryData {
  orders?: FutuOrder[];
  page_flag?: string;
  completed?: boolean;
}

export interface FutuOrderFill {
  deal_id: string;
  order_id: string;
  trd_side?: string;
  code?: string;
  stock_name?: string;
  qty?: string | number;
  price?: string | number;
  create_time?: string | number;
  updated_time?: string | number;
  status?: string;
}

export interface FutuFillsHistoryData {
  order_fills?: FutuOrderFill[];
  page_flag?: string;
  completed?: boolean;
}

export interface FutuOrderFeeItem {
  type?: string;
  amount?: string | number;
}

export interface FutuOrderFeeResponse {
  order_id?: string;
  currency?: string;
  total_fee?: string | number;
  fees?: FutuOrderFeeItem[];
}

export interface FutuCashLog {
  transaction_name?: string;
  created_time?: string;
  cash_change?: string | number;
  balance?: string | number;
  symbol?: string;
  stock_name?: string;
}

export interface FutuCashLogsData {
  cash_logs?: FutuCashLog[];
  page_flag?: string;
  completed?: boolean;
}

export interface FutuCryptoSymbolPair {
  symbol?: string;
  base?: string;
  quote?: string;
}

export interface FutuCryptoFill {
  order_id: string;
  fill_id: string;
  symbol_pair?: FutuCryptoSymbolPair;
  side?: string;
  quantity?: string | number;
  price?: string | number;
  amount?: string | number;
  fill_time?: string | number;
}

export interface FutuCryptoFillsData {
  fills?: FutuCryptoFill[];
  page_flag?: string;
  completed?: boolean;
}

export interface FutuCredentialBundle {
  appKey: string;
  privateKeyPem: string;
}

export interface FutuAuthorizedAccountSummary {
  accountId: string;
  displayName: string;
  securityFirm: string;
  enableMarkets: number[];
  accType: string;
  isCrypto: boolean;
}

export interface FutuProviderConfig {
  publicKeyPem: string | null;
  authorizedAccounts: FutuAuthorizedAccountSummary[];
  selectedAccountIds: string[];
  defaultCashLogCurrency: string;
}
