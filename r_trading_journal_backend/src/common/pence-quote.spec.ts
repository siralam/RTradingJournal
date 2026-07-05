import {
  isPenceQuote,
  normalizeQuoteCurrency,
  PENCE_PER_POUND,
} from './pence-quote';

/**
 * The pence-detection rules are deliberately asymmetric and a silent 100×
 * error hides behind every one of them: `GBp` must match case-SENSITIVELY
 * (uppercased it IS the pounds code), `GBX` is unambiguous in any casing,
 * and real pounds must never be flagged as pence.
 */
describe('pence-quote', () => {
  it('flags the provider pence spellings', () => {
    expect(isPenceQuote('GBp')).toBe(true); // Yahoo's label
    expect(isPenceQuote('GBX')).toBe(true);
    expect(isPenceQuote('gbx')).toBe(true);
  });

  it('does NOT flag real pounds — including casings that collide with GBp uppercased', () => {
    expect(isPenceQuote('GBP')).toBe(false);
    expect(isPenceQuote('gbp')).toBe(false);
    expect(isPenceQuote('Gbp')).toBe(false);
  });

  it('does NOT flag other currencies or absent values', () => {
    expect(isPenceQuote('USD')).toBe(false);
    expect(isPenceQuote(null)).toBe(false);
    expect(isPenceQuote(undefined)).toBe(false);
    expect(isPenceQuote('')).toBe(false);
  });

  it('normalizes the label to GBP and leaves everything else untouched', () => {
    expect(normalizeQuoteCurrency('GBp')).toBe('GBP');
    expect(normalizeQuoteCurrency('GBX')).toBe('GBP');
    expect(normalizeQuoteCurrency('GBP')).toBe('GBP');
    expect(normalizeQuoteCurrency('USD')).toBe('USD');
    expect(normalizeQuoteCurrency(null)).toBeNull();
  });

  it('the pound is exactly 100 pence', () => {
    expect(PENCE_PER_POUND).toBe(100);
  });
});
