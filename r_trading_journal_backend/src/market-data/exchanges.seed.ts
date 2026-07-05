/**
 * Static seed for the Exchange table.
 *
 * Source: originally Finnhub's published exchange-codes documentation
 * (https://docs.finnhub.io/docs/api/stock-symbols). Finnhub does NOT expose
 * this list as a JSON API endpoint, so we maintain it in code. The codes
 * happen to also work as Yahoo Finance suffixes, so the same value is used
 * regardless of which provider currently serves a given exchange.
 *
 * `exchangeCode` is the suffix used in canonical symbols:
 *   - "" / "US" → no suffix (e.g. AAPL)
 *   - "MX"      → AAPL.MX
 *   - "TW"      → 2330.TW
 * The "US" entry is special: symbols on US exchanges have no dot. Our suffix
 * parser returns "US" for such symbols, so we store it as "US" here.
 *
 * `name` and `currency` may be edited freely by the operator; the seed runs
 * only when the table is empty.
 */

export interface ExchangeSeedRecord {
  exchangeCode: string;
  name: string;
  currency: string;
}

export const EXCHANGE_SEED: ExchangeSeedRecord[] = [
  {
    exchangeCode: 'US',
    name: 'US Exchanges (NYSE / NASDAQ / AMEX)',
    currency: 'USD',
  },
  { exchangeCode: 'AS', name: 'Euronext Amsterdam', currency: 'EUR' },
  { exchangeCode: 'AT', name: 'Athens Stock Exchange', currency: 'EUR' },
  {
    exchangeCode: 'AX',
    name: 'Australian Securities Exchange',
    currency: 'AUD',
  },
  {
    exchangeCode: 'BA',
    name: 'Buenos Aires Stock Exchange',
    currency: 'ARS',
  },
  { exchangeCode: 'BC', name: 'Bolsa de Barcelona', currency: 'EUR' },
  { exchangeCode: 'BD', name: 'Budapest Stock Exchange', currency: 'HUF' },
  { exchangeCode: 'BE', name: 'Berlin Stock Exchange', currency: 'EUR' },
  {
    exchangeCode: 'BK',
    name: 'Stock Exchange of Thailand',
    currency: 'THB',
  },
  { exchangeCode: 'BO', name: 'Bombay Stock Exchange', currency: 'INR' },
  { exchangeCode: 'BR', name: 'Euronext Brussels', currency: 'EUR' },
  {
    exchangeCode: 'CN',
    name: 'Canadian Securities Exchange',
    currency: 'CAD',
  },
  { exchangeCode: 'CO', name: 'Nasdaq Copenhagen', currency: 'DKK' },
  { exchangeCode: 'CR', name: 'Caracas Stock Exchange', currency: 'VES' },
  { exchangeCode: 'DE', name: 'XETRA', currency: 'EUR' },
  {
    exchangeCode: 'DU',
    name: 'Düsseldorf Stock Exchange',
    currency: 'EUR',
  },
  { exchangeCode: 'F', name: 'Frankfurt Stock Exchange', currency: 'EUR' },
  { exchangeCode: 'HE', name: 'Nasdaq Helsinki', currency: 'EUR' },
  {
    exchangeCode: 'HK',
    name: 'Hong Kong Stock Exchange',
    currency: 'HKD',
  },
  { exchangeCode: 'HM', name: 'Hamburg Stock Exchange', currency: 'EUR' },
  { exchangeCode: 'IC', name: 'Nasdaq Iceland', currency: 'ISK' },
  { exchangeCode: 'IR', name: 'Euronext Dublin', currency: 'EUR' },
  { exchangeCode: 'IS', name: 'Borsa Istanbul', currency: 'TRY' },
  {
    exchangeCode: 'JK',
    name: 'Indonesia Stock Exchange',
    currency: 'IDR',
  },
  {
    exchangeCode: 'JO',
    name: 'Johannesburg Stock Exchange',
    currency: 'ZAR',
  },
  { exchangeCode: 'KL', name: 'Bursa Malaysia', currency: 'MYR' },
  { exchangeCode: 'KQ', name: 'KOSDAQ', currency: 'KRW' },
  { exchangeCode: 'KS', name: 'Korea Stock Exchange', currency: 'KRW' },
  // LSE quotes mostly in pence, but GBp is a quotation unit the app
  // normalizes away at ingress (see common/pence-quote.ts) — the exchange's nominal
  // currency is real pounds. Migration 20260705* fixed pre-existing rows.
  { exchangeCode: 'L', name: 'London Stock Exchange', currency: 'GBP' },
  { exchangeCode: 'LS', name: 'Euronext Lisbon', currency: 'EUR' },
  { exchangeCode: 'MC', name: 'Bolsa de Madrid', currency: 'EUR' },
  { exchangeCode: 'ME', name: 'Moscow Exchange', currency: 'RUB' },
  { exchangeCode: 'MI', name: 'Borsa Italiana', currency: 'EUR' },
  { exchangeCode: 'MU', name: 'Munich Stock Exchange', currency: 'EUR' },
  {
    exchangeCode: 'MX',
    name: 'Bolsa Mexicana de Valores',
    currency: 'MXN',
  },
  {
    exchangeCode: 'NE',
    name: 'NEO Exchange (Cboe Canada)',
    currency: 'CAD',
  },
  {
    exchangeCode: 'NS',
    name: 'National Stock Exchange of India',
    currency: 'INR',
  },
  {
    exchangeCode: 'NZ',
    name: 'New Zealand Stock Exchange',
    currency: 'NZD',
  },
  { exchangeCode: 'OL', name: 'Oslo Stock Exchange', currency: 'NOK' },
  { exchangeCode: 'PA', name: 'Euronext Paris', currency: 'EUR' },
  { exchangeCode: 'PR', name: 'Prague Stock Exchange', currency: 'CZK' },
  { exchangeCode: 'QA', name: 'Qatar Stock Exchange', currency: 'QAR' },
  { exchangeCode: 'RG', name: 'Nasdaq Riga', currency: 'EUR' },
  {
    exchangeCode: 'SA',
    name: 'B3 — Brasil Bolsa Balcão',
    currency: 'BRL',
  },
  {
    exchangeCode: 'SG',
    name: 'Stuttgart Stock Exchange',
    currency: 'EUR',
  },
  { exchangeCode: 'SI', name: 'Singapore Exchange', currency: 'SGD' },
  { exchangeCode: 'SN', name: 'Santiago Stock Exchange', currency: 'CLP' },
  {
    exchangeCode: 'SR',
    name: 'Saudi Stock Exchange (Tadawul)',
    currency: 'SAR',
  },
  { exchangeCode: 'SS', name: 'Shanghai Stock Exchange', currency: 'CNY' },
  { exchangeCode: 'ST', name: 'Nasdaq Stockholm', currency: 'SEK' },
  { exchangeCode: 'SW', name: 'SIX Swiss Exchange', currency: 'CHF' },
  { exchangeCode: 'SZ', name: 'Shenzhen Stock Exchange', currency: 'CNY' },
  { exchangeCode: 'T', name: 'Tokyo Stock Exchange', currency: 'JPY' },
  { exchangeCode: 'TA', name: 'Tel Aviv Stock Exchange', currency: 'ILS' },
  { exchangeCode: 'TL', name: 'Nasdaq Tallinn', currency: 'EUR' },
  { exchangeCode: 'TO', name: 'Toronto Stock Exchange', currency: 'CAD' },
  { exchangeCode: 'TW', name: 'Taiwan Stock Exchange', currency: 'TWD' },
  { exchangeCode: 'TWO', name: 'Taipei Exchange', currency: 'TWD' },
  { exchangeCode: 'V', name: 'TSX Venture Exchange', currency: 'CAD' },
  { exchangeCode: 'VI', name: 'Vienna Stock Exchange', currency: 'EUR' },
  {
    exchangeCode: 'VN',
    name: 'Ho Chi Minh Stock Exchange',
    currency: 'VND',
  },
  { exchangeCode: 'VS', name: 'Nasdaq Vilnius', currency: 'EUR' },
  { exchangeCode: 'WA', name: 'Warsaw Stock Exchange', currency: 'PLN' },
];
