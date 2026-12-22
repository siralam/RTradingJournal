/** Maps IBKR `listingExchange` codes to `Exchange.exchangeCode` values (see `src/market-data/exchanges.seed.ts`). IBKR uses `TSEJ` for Tokyo and `TSE` for Toronto. */
const IBKR_LISTING_EXCHANGE_MAP: Readonly<Record<string, string>> = {
  // United States
  NASDAQ: 'US',
  NASDAQOM: 'US',
  NASDAQBX: 'US',
  NYSE: 'US',
  ARCA: 'US',
  NYSEARCA: 'US',
  AMEX: 'US',
  NYSEMKT: 'US',
  BATS: 'US',
  IEX: 'US',
  ISLAND: 'US',
  EDGEA: 'US',
  EDGX: 'US',
  PSX: 'US',
  MEMX: 'US',
  PINK: 'US',
  OTCBB: 'US',
  OTC: 'US',

  // Asia-Pacific
  TSEJ: 'T',
  'OSE.JPN': 'T',
  JPX: 'T',
  SEHK: 'HK',
  HKEX: 'HK',
  TWSE: 'TW',
  TPEX: 'TWO',
  SEHKNTL: 'SS',
  SEHKSZSE: 'SZ',
  SGX: 'SI',
  ASX: 'AX',
  ASXCEN: 'AX',
  CHIXAU: 'AX',
  NZX: 'NZ',
  KSE: 'KS',
  KOSDAQ: 'KQ',
  NSE: 'NS',
  BSE: 'BO',
  KLSE: 'KL',
  IDX: 'JK',
  SET: 'BK',

  // Canada
  TSE: 'TO',
  VENTURE: 'V',
  PURE: 'CN',
  CNSX: 'CN',
  AEQLNEO: 'NE',
  NEO: 'NE',

  // Europe / UK
  LSE: 'L',
  LSEIOB1: 'L',
  LSEETF: 'L',
  AEB: 'AS',
  ATH: 'AT',
  EBR: 'BR',
  'ENEXT.BE': 'BR',
  CPH: 'CO',
  IBIS: 'DE',
  IBIS2: 'DE',
  XETRA: 'DE',
  FWB: 'F',
  FWB2: 'F',
  BM: 'MC',
  MAB: 'MC',
  BVME: 'MI',
  'BVME.ETF': 'MI',
  BIT: 'MI',
  SBF: 'PA',
  BVL: 'LS',
  EBS: 'SW',
  SWX: 'SW',
  VIRTX: 'SW',
  SFB: 'ST',
  VSE: 'VI',
  HEX: 'HE',
  ISE: 'IR',
  OB: 'OL',
  OSL: 'OL',
  WSE: 'WA',
  PRA: 'PR',
  BUX: 'BD',

  // Americas / EMEA
  MEXI: 'MX',
  BOVESPA: 'SA',
  B3: 'SA',
  TASE: 'TA',
  JSE: 'JO',
};

export function mapIbkrListingExchange(
  listingExchange: string | null | undefined,
): string | undefined {
  if (!listingExchange) return undefined;
  const key = listingExchange.trim().toUpperCase();
  if (!key) return undefined;
  return IBKR_LISTING_EXCHANGE_MAP[key];
}
