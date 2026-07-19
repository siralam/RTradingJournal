import { describe, it, expect } from 'vitest';
import { Decimal } from './decimal';
import {
  estimatedQuantityForTarget,
  isValidTargetNavPercent,
  targetDeltaLabel,
  targetQuantityDelta,
} from './positionTargetNav';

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

describe('targetQuantityDelta', () => {
  const d = (v: string) => new Decimal(v);

  it('returns null when no target is set', () => {
    expect(targetQuantityDelta(d('100'), d('10'), null)).toBeNull();
  });

  it('is positive (above target) when current %NAV exceeds the target', () => {
    // 100 units at 20% NAV; target 12% → targetQty = 100*12/20 = 60 → delta = +40
    const delta = targetQuantityDelta(d('100'), d('20'), d('12'));
    expect(delta).not.toBeNull();
    expect(delta!.toString()).toBe('40');
  });

  it('is negative (below target) when current %NAV is under the target', () => {
    // 100 units at 10% NAV; target 25% → targetQty = 250 → delta = -150
    const delta = targetQuantityDelta(d('100'), d('10'), d('25'));
    expect(delta!.toString()).toBe('-150');
  });

  it('is zero when already exactly on target', () => {
    const delta = targetQuantityDelta(d('100'), d('12.34'), d('12.34'));
    expect(delta!.isZero()).toBe(true);
  });

  it('returns null for non-long positions (quantity ≤ 0)', () => {
    expect(targetQuantityDelta(d('0'), d('10'), d('12'))).toBeNull();
    expect(targetQuantityDelta(d('-50'), d('-5'), d('12'))).toBeNull();
  });

  it('returns null when %NAV is not positive (price gap / non-positive NAV)', () => {
    expect(targetQuantityDelta(d('100'), d('0'), d('12'))).toBeNull();
    expect(targetQuantityDelta(d('100'), d('-3'), d('12'))).toBeNull();
  });

  it('supports fractional (crypto) quantities', () => {
    // 2.5 units at 5% NAV; target 10% → targetQty = 5 → delta = -2.5
    const delta = targetQuantityDelta(d('2.5'), d('5'), d('10'));
    expect(delta!.toString()).toBe('-2.5');
  });
});

describe('targetDeltaLabel', () => {
  const d = (v: string) => new Decimal(v);
  // Stub `t` that echoes the key and interpolated qty so we can assert which
  // branch (and magnitude) was chosen without loading i18n resources.
  const t = (key: string, options?: { qty: string }) =>
    options ? `${key}|${options.qty}` : key;

  it('returns null when the delta is not computable', () => {
    expect(targetDeltaLabel(null, t, false)).toBeNull();
  });

  it('picks the "above target" key with the magnitude when delta > 0', () => {
    expect(targetDeltaLabel(d('40'), t, false)).toBe(
      'positions.fromTargetAbove|40',
    );
  });

  it('picks the "below target" key with the magnitude when delta < 0', () => {
    expect(targetDeltaLabel(d('-150'), t, false)).toBe(
      'positions.fromTargetBelow|150',
    );
  });

  it('picks "On target" for an exact-zero delta', () => {
    expect(targetDeltaLabel(d('0'), t, false)).toBe(
      'positions.fromTargetOnTarget',
    );
  });

  it('picks "On target" when the delta rounds to 0 at display precision', () => {
    // Below the 8-dp display floor → renders as "0" → effectively flat, not a
    // fabricated 0. The boundary lives only here, so it must be tested.
    expect(targetDeltaLabel(d('0.000000004'), t, false)).toBe(
      'positions.fromTargetOnTarget',
    );
  });

  it('still labels a delta that survives display rounding', () => {
    // 0.00000005 rounds to "0.00000005" (within 8 dp) → a real "above" hint.
    expect(targetDeltaLabel(d('0.00000005'), t, false)).toBe(
      'positions.fromTargetAbove|0.00000005',
    );
  });

  it('returns null while amounts are masked — the delta is a quantity, so the whole hint is suppressed, never "**** above target"', () => {
    expect(targetDeltaLabel(d('40'), t, true)).toBeNull();
    expect(targetDeltaLabel(d('0'), t, true)).toBeNull();
  });
});

describe('estimatedQuantityForTarget', () => {
  const d = (v: string) => new Decimal(v);
  // rates[ccy] = base value of 1 unit of ccy (amount * rate = base).
  const rates = { HKD: 0.128 };

  const base = {
    targetNavPercent: d('10'),
    navBase: d('100000'),
    livePrice: d('200'),
    positionCurrency: 'USD',
    baseCurrency: 'USD',
    fxRates: null as Record<string, number> | null,
  };

  it('estimates units when the position currency IS the base (no FX needed)', () => {
    // 10% of 100,000 = 10,000 USD ÷ 200 = 50 units
    expect(estimatedQuantityForTarget(base)!.toString()).toBe('50');
  });

  it('converts base → position currency before dividing by the live price', () => {
    // 10% of 100,000 USD = 10,000 USD → /0.128 = 78,125 HKD ÷ 250 HKD = 312.5
    const qty = estimatedQuantityForTarget({
      ...base,
      positionCurrency: 'HKD',
      livePrice: d('250'),
      fxRates: rates,
    });
    expect(qty!.toString()).toBe('312.5');
  });

  it('returns null when FX is needed but unavailable', () => {
    expect(
      estimatedQuantityForTarget({
        ...base,
        positionCurrency: 'HKD',
        fxRates: null,
      }),
    ).toBeNull();
  });

  it.each([
    ['no target', { targetNavPercent: null }],
    ['zero target', { targetNavPercent: new Decimal('0') }],
    ['invalid target (>100)', { targetNavPercent: new Decimal('150') }],
    ['NAV unavailable', { navBase: null }],
    ['NAV is zero (first-run)', { navBase: new Decimal('0') }],
    ['live price unavailable', { livePrice: null }],
    ['live price zero', { livePrice: new Decimal('0') }],
  ])('returns null when %s (never a fabricated estimate)', (_label, patch) => {
    expect(estimatedQuantityForTarget({ ...base, ...patch })).toBeNull();
  });

  it('supports a fractional crypto estimate', () => {
    // 5% of 50,000 = 2,500 USD ÷ 100,000 (BTC) = 0.025
    const qty = estimatedQuantityForTarget({
      ...base,
      targetNavPercent: d('5'),
      navBase: d('50000'),
      livePrice: d('100000'),
    });
    expect(qty!.toString()).toBe('0.025');
  });
});
