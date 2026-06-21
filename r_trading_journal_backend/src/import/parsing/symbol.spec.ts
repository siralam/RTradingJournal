import { normalizeNumericTicker } from './symbol';

describe('normalizeNumericTicker', () => {
  it('strips leading zeros from a purely-numeric base, with or without a suffix', () => {
    expect(normalizeNumericTicker('0700.HK')).toBe('700.HK');
    expect(normalizeNumericTicker('0700')).toBe('700');
    expect(normalizeNumericTicker('00001.HK')).toBe('1.HK');
  });

  it('leaves an already-unpadded or non-numeric ticker unchanged', () => {
    expect(normalizeNumericTicker('700.HK')).toBe('700.HK');
    expect(normalizeNumericTicker('2800')).toBe('2800');
    expect(normalizeNumericTicker('AAPL')).toBe('AAPL');
    expect(normalizeNumericTicker('VOD.L')).toBe('VOD.L');
    expect(normalizeNumericTicker('BRK.B')).toBe('BRK.B');
  });

  it('keeps at least one digit', () => {
    expect(normalizeNumericTicker('0.HK')).toBe('0.HK');
    expect(normalizeNumericTicker('000')).toBe('0');
  });
});
