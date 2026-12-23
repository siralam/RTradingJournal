import { normalizeNumericTicker } from '../../common/symbol';
import { FUTU_CRYPTO_ENABLE_MARKET } from '../broker-sync.constants';

export { FUTU_CRYPTO_ENABLE_MARKET };

export const FUTU_ENABLE_MARKET_TO_TRD_MARKET: Readonly<
  Record<number, string>
> = {
  1: 'HK',
  2: 'US',
  3: 'CN',
  4: 'HKCC',
  6: 'SG',
  8: 'AU',
  9: 'JP',
  10: 'MY',
};

const FUTU_EXCHANGE_MAP: Readonly<Record<string, string>> = {
  US: 'US',
  NASDAQ: 'US',
  NYSE: 'US',
  AMEX: 'US',
  ARCA: 'US',
  NYSEARCA: 'US',
  BATS: 'US',
  IEX: 'US',
  HK: 'HK',
  SEHK: 'HK',
  HKEX: 'HK',
  SH: 'SS',
  SSE: 'SS',
  SZ: 'SZ',
  SZSE: 'SZ',
  SG: 'SI',
  SGX: 'SI',
  JP: 'T',
  TSE: 'T',
  TYO: 'T',
  JPX: 'T',
  AU: 'AX',
  ASX: 'AX',
  MY: 'KL',
  BURSA: 'KL',
  KLSE: 'KL',
  CA: 'TO',
  TSX: 'TO',
};

const EXCHANGE_TO_DEFAULT_CURRENCY: Readonly<Record<string, string>> = {
  US: 'USD',
  HK: 'HKD',
  SS: 'CNY',
  SZ: 'CNY',
  SI: 'SGD',
  T: 'JPY',
  AX: 'AUD',
  KL: 'MYR',
  TO: 'CAD',
};

export interface ParsedFutuSecurityCode {
  symbol: string;
  exchangeCode: string | null;
  rawPrefix: string | null;
}

export function isFutuCryptoAccount(enableMarkets: readonly number[]): boolean {
  return enableMarkets.includes(FUTU_CRYPTO_ENABLE_MARKET);
}

export function mapFutuExchange(
  exchange: string | null | undefined,
): string | undefined {
  if (!exchange) return undefined;
  const key = exchange.trim().toUpperCase();
  if (!key) return undefined;
  return FUTU_EXCHANGE_MAP[key];
}

export function inferCurrencyFromExchangeCode(
  exchangeCode: string | null | undefined,
): string | null {
  if (!exchangeCode) return null;
  return EXCHANGE_TO_DEFAULT_CURRENCY[exchangeCode.toUpperCase()] ?? null;
}

export function normalizeFutuCurrency(
  currency: string | null | undefined,
): string | null {
  if (!currency) return null;
  const trimmed = currency.trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed === 'CNH') return 'CNY';
  return trimmed;
}

export function parseFutuSecurityCode(code: string): ParsedFutuSecurityCode {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) {
    return { symbol: '', exchangeCode: null, rawPrefix: null };
  }

  const dotIndex = trimmed.indexOf('.');
  if (dotIndex === -1) {
    return {
      symbol: normalizeNumericTicker(trimmed),
      exchangeCode: null,
      rawPrefix: null,
    };
  }

  const prefix = trimmed.slice(0, dotIndex);
  const ticker = trimmed.slice(dotIndex + 1);
  const mappedExchange = mapFutuExchange(prefix);
  if (!mappedExchange || !ticker) {
    return {
      symbol: normalizeNumericTicker(trimmed),
      exchangeCode: null,
      rawPrefix: prefix || null,
    };
  }

  const canonical =
    mappedExchange === 'US'
      ? normalizeNumericTicker(ticker)
      : normalizeNumericTicker(`${ticker}.${mappedExchange}`);
  return {
    symbol: canonical,
    exchangeCode: mappedExchange,
    rawPrefix: prefix,
  };
}
