import { describe, it, expect } from 'vitest';
import { Decimal } from './decimal';
import { isValidTargetNavPercent } from './positionTargetNav';

describe('isValidTargetNavPercent', () => {
  it('treats null (unset) as valid — the field is optional', () => {
    expect(isValidTargetNavPercent(null)).toBe(true);
  });

  it.each(['0.01', '100', '12.34', '0.10', '50', '99.99'])(
    'accepts in-range value "%s"',
    (v) => {
      expect(isValidTargetNavPercent(new Decimal(v))).toBe(true);
    },
  );

  it.each([
    ['zero (below min)', '0'],
    ['below min', '0.009'],
    ['above max', '100.01'],
    ['negative', '-5'],
    ['three decimals', '12.345'],
  ])('rejects %s', (_label, v) => {
    expect(isValidTargetNavPercent(new Decimal(v))).toBe(false);
  });
});
