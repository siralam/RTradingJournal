import {
  FUTU_CRYPTO_ENABLE_MARKET,
  FUTU_ENABLE_MARKET_TO_TRD_MARKET,
  inferCurrencyFromExchangeCode,
  isFutuCryptoAccount,
  mapFutuExchange,
  normalizeFutuCurrency,
  parseFutuSecurityCode,
} from './futu-market-map';

describe('futu-market-map', () => {
  it('maps enable markets and detects crypto accounts', () => {
    expect(FUTU_CRYPTO_ENABLE_MARKET).toBe(7);
    expect(FUTU_ENABLE_MARKET_TO_TRD_MARKET[1]).toBe('HK');
    expect(FUTU_ENABLE_MARKET_TO_TRD_MARKET[2]).toBe('US');
    expect(FUTU_ENABLE_MARKET_TO_TRD_MARKET[7]).toBeUndefined();
    expect(isFutuCryptoAccount([7])).toBe(true);
    expect(isFutuCryptoAccount([1, 2])).toBe(false);
  });

  it('maps Futu exchanges to canonical Exchange codes', () => {
    expect(mapFutuExchange('US')).toBe('US');
    expect(mapFutuExchange('nasdaq')).toBe('US');
    expect(mapFutuExchange('HK')).toBe('HK');
    expect(mapFutuExchange('SEHK')).toBe('HK');
    expect(mapFutuExchange('SH')).toBe('SS');
    expect(mapFutuExchange('SZ')).toBe('SZ');
    expect(mapFutuExchange('SGX')).toBe('SI');
    expect(mapFutuExchange('TSE')).toBe('T');
    expect(mapFutuExchange('UNKNOWN')).toBeUndefined();
    expect(mapFutuExchange(null)).toBeUndefined();
  });

  it('parses Futu security codes using normalizeNumericTicker', () => {
    expect(parseFutuSecurityCode('US.AAPL')).toEqual({
      symbol: 'AAPL',
      exchangeCode: 'US',
      rawPrefix: 'US',
    });
    expect(parseFutuSecurityCode('US.BRK.B')).toEqual({
      symbol: 'BRK.B',
      exchangeCode: 'US',
      rawPrefix: 'US',
    });
    expect(parseFutuSecurityCode('HK.00700')).toEqual({
      symbol: '700.HK',
      exchangeCode: 'HK',
      rawPrefix: 'HK',
    });
    expect(parseFutuSecurityCode('SH.600519')).toEqual({
      symbol: '600519.SS',
      exchangeCode: 'SS',
      rawPrefix: 'SH',
    });
    expect(parseFutuSecurityCode('')).toEqual({
      symbol: '',
      exchangeCode: null,
      rawPrefix: null,
    });
  });

  it('normalizes currencies and infers exchange defaults', () => {
    expect(normalizeFutuCurrency('cnh')).toBe('CNY');
    expect(normalizeFutuCurrency(' hkd ')).toBe('HKD');
    expect(normalizeFutuCurrency('')).toBeNull();
    expect(normalizeFutuCurrency(undefined)).toBeNull();
    expect(inferCurrencyFromExchangeCode('HK')).toBe('HKD');
    expect(inferCurrencyFromExchangeCode('US')).toBe('USD');
    expect(inferCurrencyFromExchangeCode('SS')).toBe('CNY');
    expect(inferCurrencyFromExchangeCode('ZZ')).toBeNull();
  });
});
