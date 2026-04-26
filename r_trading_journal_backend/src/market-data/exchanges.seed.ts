/**
 * Static seed for the Exchange table.
 *
 * Source: Finnhub's published exchange-codes documentation
 * (https://docs.finnhub.io/docs/api/stock-symbols). Finnhub does NOT expose
 * this list as a JSON API endpoint, so we maintain it in code.
 *
 * `finnhubExchangeId` is the suffix used in Finnhub symbol IDs:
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
  finnhubExchangeId: string;
  name: string;
  currency: string;
}

export const EXCHANGE_SEED: ExchangeSeedRecord[] = [
  {
    finnhubExchangeId: 'US',
    name: 'US Exchanges (NYSE / NASDAQ / AMEX)',
    currency: 'USD',
  },
  { finnhubExchangeId: 'AS', name: 'Euronext Amsterdam', currency: 'EUR' },
  { finnhubExchangeId: 'AT', name: 'Athens Stock Exchange', currency: 'EUR' },
  {
    finnhubExchangeId: 'AX',
    name: 'Australian Securities Exchange',
    currency: 'AUD',
  },
  {
    finnhubExchangeId: 'BA',
    name: 'Buenos Aires Stock Exchange',
    currency: 'ARS',
  },
  { finnhubExchangeId: 'BC', name: 'Bolsa de Barcelona', currency: 'EUR' },
  { finnhubExchangeId: 'BD', name: 'Budapest Stock Exchange', currency: 'HUF' },
  { finnhubExchangeId: 'BE', name: 'Berlin Stock Exchange', currency: 'EUR' },
  {
    finnhubExchangeId: 'BK',
    name: 'Stock Exchange of Thailand',
    currency: 'THB',
  },
  { finnhubExchangeId: 'BO', name: 'Bombay Stock Exchange', currency: 'INR' },
  { finnhubExchangeId: 'BR', name: 'Euronext Brussels', currency: 'EUR' },
  {
    finnhubExchangeId: 'CN',
    name: 'Canadian Securities Exchange',
    currency: 'CAD',
  },
  { finnhubExchangeId: 'CO', name: 'Nasdaq Copenhagen', currency: 'DKK' },
  { finnhubExchangeId: 'CR', name: 'Caracas Stock Exchange', currency: 'VES' },
  { finnhubExchangeId: 'DE', name: 'XETRA', currency: 'EUR' },
  {
    finnhubExchangeId: 'DU',
    name: 'Düsseldorf Stock Exchange',
    currency: 'EUR',
  },
  { finnhubExchangeId: 'F', name: 'Frankfurt Stock Exchange', currency: 'EUR' },
  { finnhubExchangeId: 'HE', name: 'Nasdaq Helsinki', currency: 'EUR' },
  {
    finnhubExchangeId: 'HK',
    name: 'Hong Kong Stock Exchange',
    currency: 'HKD',
  },
  { finnhubExchangeId: 'HM', name: 'Hamburg Stock Exchange', currency: 'EUR' },
  { finnhubExchangeId: 'IC', name: 'Nasdaq Iceland', currency: 'ISK' },
  { finnhubExchangeId: 'IR', name: 'Euronext Dublin', currency: 'EUR' },
  { finnhubExchangeId: 'IS', name: 'Borsa Istanbul', currency: 'TRY' },
  {
    finnhubExchangeId: 'JK',
    name: 'Indonesia Stock Exchange',
    currency: 'IDR',
  },
  {
    finnhubExchangeId: 'JO',
    name: 'Johannesburg Stock Exchange',
    currency: 'ZAR',
  },
  { finnhubExchangeId: 'KL', name: 'Bursa Malaysia', currency: 'MYR' },
  { finnhubExchangeId: 'KQ', name: 'KOSDAQ', currency: 'KRW' },
  { finnhubExchangeId: 'KS', name: 'Korea Stock Exchange', currency: 'KRW' },
  { finnhubExchangeId: 'L', name: 'London Stock Exchange', currency: 'GBp' },
  { finnhubExchangeId: 'LS', name: 'Euronext Lisbon', currency: 'EUR' },
  { finnhubExchangeId: 'MC', name: 'Bolsa de Madrid', currency: 'EUR' },
  { finnhubExchangeId: 'ME', name: 'Moscow Exchange', currency: 'RUB' },
  { finnhubExchangeId: 'MI', name: 'Borsa Italiana', currency: 'EUR' },
  { finnhubExchangeId: 'MU', name: 'Munich Stock Exchange', currency: 'EUR' },
  {
    finnhubExchangeId: 'MX',
    name: 'Bolsa Mexicana de Valores',
    currency: 'MXN',
  },
  {
    finnhubExchangeId: 'NE',
    name: 'NEO Exchange (Cboe Canada)',
    currency: 'CAD',
  },
  {
    finnhubExchangeId: 'NS',
    name: 'National Stock Exchange of India',
    currency: 'INR',
  },
  {
    finnhubExchangeId: 'NZ',
    name: 'New Zealand Stock Exchange',
    currency: 'NZD',
  },
  { finnhubExchangeId: 'OL', name: 'Oslo Stock Exchange', currency: 'NOK' },
  { finnhubExchangeId: 'PA', name: 'Euronext Paris', currency: 'EUR' },
  { finnhubExchangeId: 'PR', name: 'Prague Stock Exchange', currency: 'CZK' },
  { finnhubExchangeId: 'QA', name: 'Qatar Stock Exchange', currency: 'QAR' },
  { finnhubExchangeId: 'RG', name: 'Nasdaq Riga', currency: 'EUR' },
  {
    finnhubExchangeId: 'SA',
    name: 'B3 — Brasil Bolsa Balcão',
    currency: 'BRL',
  },
  {
    finnhubExchangeId: 'SG',
    name: 'Stuttgart Stock Exchange',
    currency: 'EUR',
  },
  { finnhubExchangeId: 'SI', name: 'Singapore Exchange', currency: 'SGD' },
  { finnhubExchangeId: 'SN', name: 'Santiago Stock Exchange', currency: 'CLP' },
  {
    finnhubExchangeId: 'SR',
    name: 'Saudi Stock Exchange (Tadawul)',
    currency: 'SAR',
  },
  { finnhubExchangeId: 'SS', name: 'Shanghai Stock Exchange', currency: 'CNY' },
  { finnhubExchangeId: 'ST', name: 'Nasdaq Stockholm', currency: 'SEK' },
  { finnhubExchangeId: 'SW', name: 'SIX Swiss Exchange', currency: 'CHF' },
  { finnhubExchangeId: 'SZ', name: 'Shenzhen Stock Exchange', currency: 'CNY' },
  { finnhubExchangeId: 'T', name: 'Tokyo Stock Exchange', currency: 'JPY' },
  { finnhubExchangeId: 'TA', name: 'Tel Aviv Stock Exchange', currency: 'ILS' },
  { finnhubExchangeId: 'TL', name: 'Nasdaq Tallinn', currency: 'EUR' },
  { finnhubExchangeId: 'TO', name: 'Toronto Stock Exchange', currency: 'CAD' },
  { finnhubExchangeId: 'TW', name: 'Taiwan Stock Exchange', currency: 'TWD' },
  { finnhubExchangeId: 'TWO', name: 'Taipei Exchange', currency: 'TWD' },
  { finnhubExchangeId: 'V', name: 'TSX Venture Exchange', currency: 'CAD' },
  { finnhubExchangeId: 'VI', name: 'Vienna Stock Exchange', currency: 'EUR' },
  {
    finnhubExchangeId: 'VN',
    name: 'Ho Chi Minh Stock Exchange',
    currency: 'VND',
  },
  { finnhubExchangeId: 'VS', name: 'Nasdaq Vilnius', currency: 'EUR' },
  { finnhubExchangeId: 'WA', name: 'Warsaw Stock Exchange', currency: 'PLN' },
];
