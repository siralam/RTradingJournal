import {
  isUsClassShareSymbol,
  usesFinnhubQuote,
  usClassShareDashForm,
  hasVenueSuffix,
} from './symbol-venue';

describe('isUsClassShareSymbol', () => {
  it('true for a single-letter suffix that is no seeded venue code', () => {
    expect(isUsClassShareSymbol('BRK.B')).toBe(true);
    expect(isUsClassShareSymbol('LGF.A')).toBe(true);
    expect(isUsClassShareSymbol('brk.b')).toBe(true); // case-insensitive
  });

  it('false when the suffix IS a venue code (the string cannot decide)', () => {
    expect(isUsClassShareSymbol('MKC.V')).toBe(false); // V = TSX Venture
    expect(isUsClassShareSymbol('VOD.L')).toBe(false); // L = LSE
    expect(isUsClassShareSymbol('7203.T')).toBe(false); // T = Tokyo
  });

  it('false for bare symbols and multi-letter suffixes (preferred shares)', () => {
    expect(isUsClassShareSymbol('AAPL')).toBe(false);
    expect(isUsClassShareSymbol('700.HK')).toBe(false);
    expect(isUsClassShareSymbol('BML.PRG')).toBe(false);
  });
});

describe('usesFinnhubQuote', () => {
  it('the stored venue wins when known', () => {
    expect(usesFinnhubQuote('MKC.V', 'US')).toBe(true); // NYSE class share
    expect(usesFinnhubQuote('ABC.V', 'V')).toBe(false); // real TSX Venture
    expect(usesFinnhubQuote('VOD.L', 'L')).toBe(false);
  });

  it('string fallback: bare + class-share dots → Finnhub, venue dots → Yahoo', () => {
    expect(usesFinnhubQuote('AAPL', null)).toBe(true);
    expect(usesFinnhubQuote('BRK.B', null)).toBe(true); // Finnhub-native notation
    expect(usesFinnhubQuote('VOD.L', null)).toBe(false);
    expect(usesFinnhubQuote('MKC.V', null)).toBe(false); // undecidable → venue reading
  });

  it('null canonical symbol keeps the legacy US/Finnhub assumption', () => {
    expect(usesFinnhubQuote(null)).toBe(true);
    expect(usesFinnhubQuote(undefined)).toBe(true);
  });
});

describe('usClassShareDashForm', () => {
  it('dash-joins the class suffix (Yahoo notation)', () => {
    expect(usClassShareDashForm('BRK.B')).toBe('BRK-B');
    expect(usClassShareDashForm('MKC.V')).toBe('MKC-V');
  });
});

describe('hasVenueSuffix', () => {
  it('true only when the dot suffix is a seeded venue code', () => {
    expect(hasVenueSuffix('MKC.V')).toBe(true); // the ambiguous shape
    expect(hasVenueSuffix('700.HK')).toBe(true);
    expect(hasVenueSuffix('BRK.B')).toBe(false); // class share, not a venue
    expect(hasVenueSuffix('AAPL')).toBe(false);
  });
});
