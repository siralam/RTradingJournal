import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import {
  deriveRUnit,
  computeLivePositionSizeInR,
  computeLiveCurrentRiskInR,
} from './positionRPreview';

const D = (v: string | number) => new Decimal(v);

// Shared shape for the NAV-fallback branch (no stored stop yet → positionSizeInR
// null). NAV is in BASE currency; rPercentage is a percent (0.4 = 0.4%).
const navBase = {
  positionSizeInR: null,
  initialStopLoss: null,
  avgEntry: D('100'),
  quantity: D('1'),
  nav: D('1000000'), // base currency (e.g. HKD)
  rPercentage: D('0.4'),
};

describe('deriveRUnit', () => {
  describe('accurate branch (server positionSizeInR + stored stop)', () => {
    it('back-calculates the R unit in position currency, ignoring fx', () => {
      // (avgEntry − stop) × qty / positionSizeInR = (62645.7 − 58942) × 0.1 / 0.2
      const unit = deriveRUnit({
        positionSizeInR: D('0.2'),
        initialStopLoss: D('58942'),
        avgEntry: D('62645.7'),
        quantity: D('0.1'),
        nav: D('999'),
        rPercentage: D('0.4'),
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: D('7.8'), // must NOT be applied on this branch
      });
      // 370.37 / 0.2 = 1851.85
      expect(unit?.toString()).toBe('1851.85');
    });

    it('feeds back the SAME size the server reported (round-trips to 0.2R)', () => {
      const unit = deriveRUnit({
        positionSizeInR: D('0.2'),
        initialStopLoss: D('58942'),
        avgEntry: D('62645.7'),
        quantity: D('0.1'),
        nav: D('999'),
        rPercentage: D('0.4'),
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: D('7.8'),
      });
      const size = computeLivePositionSizeInR({
        derivedRUnit: unit,
        initialStopLoss: D('58942'),
        avgEntry: D('62645.7'),
        quantity: D('0.1'),
      });
      expect(size?.toString()).toBe('0.2');
    });

    it('returns null when the server size is exactly 0 — no Infinity leak (convention 14)', () => {
      const unit = deriveRUnit({
        positionSizeInR: D('0'), // stop exactly at entry → zero size
        initialStopLoss: D('62645.7'),
        avgEntry: D('62645.7'),
        quantity: D('0.1'),
        nav: D('999'),
        rPercentage: D('0.4'),
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: D('7.8'),
      });
      expect(unit).toBeNull();
    });

    it('returns null when the back-calculated unit is non-positive (stop above entry)', () => {
      const unit = deriveRUnit({
        positionSizeInR: D('0.2'),
        initialStopLoss: D('70000'), // above avgEntry → negative risk
        avgEntry: D('62645.7'),
        quantity: D('0.1'),
        nav: D('999'),
        rPercentage: D('0.4'),
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: D('7.8'),
      });
      expect(unit).toBeNull();
    });
  });

  describe('NAV fallback branch (no stored stop yet)', () => {
    it('same-currency position needs no conversion (factor of 1)', () => {
      const unit = deriveRUnit({
        ...navBase,
        positionCurrency: 'HKD',
        baseCurrency: 'HKD',
        impliedFxRate: null, // null here means "same currency", not "unavailable"
      });
      // 1,000,000 × 0.4 / 100 = 4000
      expect(unit?.toString()).toBe('4000');
    });

    it('non-base position WITH fx converts base → position currency', () => {
      const unit = deriveRUnit({
        ...navBase,
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: D('7.8'), // base-per-USD
      });
      // 4000 HKD / 7.8 = 512.82... USD
      expect(unit?.toNumber()).toBeCloseTo(512.8205, 3);
    });

    it('non-base position WITHOUT fx returns null — a gap, not the un-converted base value (conventions 10 + 14)', () => {
      const unit = deriveRUnit({
        ...navBase,
        positionCurrency: 'USD',
        baseCurrency: 'HKD',
        impliedFxRate: null, // genuinely unavailable for a non-base position
      });
      // Must NOT be 4000 (the base-currency rValue) — that would be wrong by fx.
      expect(unit).toBeNull();
    });

    it('returns null when NAV is unavailable', () => {
      expect(
        deriveRUnit({
          ...navBase,
          nav: null,
          positionCurrency: 'HKD',
          baseCurrency: 'HKD',
          impliedFxRate: null,
        }),
      ).toBeNull();
    });

    it('returns null when rPercentage is zero', () => {
      expect(
        deriveRUnit({
          ...navBase,
          rPercentage: D('0'),
          positionCurrency: 'HKD',
          baseCurrency: 'HKD',
          impliedFxRate: null,
        }),
      ).toBeNull();
    });
  });
});

describe('computeLivePositionSizeInR', () => {
  const base = {
    derivedRUnit: D('1851.85'),
    avgEntry: D('62645.7'),
    quantity: D('0.1'),
  };

  it('returns null when no R unit', () => {
    expect(
      computeLivePositionSizeInR({
        ...base,
        derivedRUnit: null,
        initialStopLoss: D('58942'),
      }),
    ).toBeNull();
  });

  it('returns null when no stop entered', () => {
    expect(
      computeLivePositionSizeInR({ ...base, initialStopLoss: null }),
    ).toBeNull();
  });

  it('returns null on a flat (zero-quantity) position', () => {
    expect(
      computeLivePositionSizeInR({
        ...base,
        quantity: D('0'),
        initialStopLoss: D('58942'),
      }),
    ).toBeNull();
  });

  it('is signed: a stop on the wrong side of entry yields a negative size', () => {
    const size = computeLivePositionSizeInR({
      ...base,
      initialStopLoss: D('70000'), // above entry
    });
    expect(size?.isNegative()).toBe(true);
  });
});

describe('computeLiveCurrentRiskInR', () => {
  const base = {
    derivedRUnit: D('1851.85'),
    currentPrice: D('64000') as Decimal | null,
    quantity: D('0.1'),
    isOpen: true,
  };

  it('computes current risk at the live price', () => {
    // (64000 − 63499) × 0.1 / 1851.85
    const risk = computeLiveCurrentRiskInR({
      ...base,
      currentStopLoss: D('63499'),
    });
    expect(risk?.toNumber()).toBeCloseTo(0.02705, 4);
  });

  it('returns null for a closed position (no live current risk)', () => {
    expect(
      computeLiveCurrentRiskInR({
        ...base,
        isOpen: false,
        currentStopLoss: D('63499'),
      }),
    ).toBeNull();
  });

  it('returns null when the live price is unavailable', () => {
    expect(
      computeLiveCurrentRiskInR({
        ...base,
        currentPrice: null,
        currentStopLoss: D('63499'),
      }),
    ).toBeNull();
  });

  it('returns null when no current stop entered', () => {
    expect(
      computeLiveCurrentRiskInR({ ...base, currentStopLoss: null }),
    ).toBeNull();
  });
});
