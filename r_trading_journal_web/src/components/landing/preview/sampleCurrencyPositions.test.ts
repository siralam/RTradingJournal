import { describe, it, expect } from 'vitest';
import { formatNumberClean, toBaseCurrency } from '../../../utils/calculations';
import { SAMPLE_CURRENCY } from './sampleDashboard';
import { sampleCurrencyPositions } from './sampleCurrencyPositions';
import { SAMPLE_FX_RATES, SAMPLE_NAV } from './sampleRiskTrades';

describe('sample currency positions', () => {
  const positions = sampleCurrencyPositions();

  it('holds four currencies, with the base currency last', () => {
    expect(positions.map((p) => p.currency)).toEqual([
      'JPY',
      'HKD',
      'EUR',
      SAMPLE_CURRENCY,
    ]);
  });

  it('has a sample rate for every currency, so no P&L is left unconverted', () => {
    for (const p of positions) {
      expect(
        toBaseCurrency(
          p.totalPnl!,
          p.currency,
          SAMPLE_CURRENCY,
          SAMPLE_FX_RATES,
        ),
      ).not.toBeNull();
    }
  });

  it('works out % of NAV from the value in US dollars', () => {
    const percent = positions.map((p) => formatNumberClean(p.percentOfNav, 2));
    expect(percent).toEqual(['8.94', '9.71', '6.76', '13.36']);
    for (const p of positions) {
      const inBase = toBaseCurrency(
        p.marketValue!,
        p.currency,
        SAMPLE_CURRENCY,
        SAMPLE_FX_RATES,
      )!;
      expect(p.percentOfNav!.eq(inBase.div(SAMPLE_NAV).times(100))).toBe(true);
    }
  });

  it('keeps the numbers of each position consistent', () => {
    for (const p of positions) {
      expect(p.totalPnl!.eq(p.marketValue!.minus(p.lifetimeCostBasis!))).toBe(
        true,
      );
    }
  });
});
