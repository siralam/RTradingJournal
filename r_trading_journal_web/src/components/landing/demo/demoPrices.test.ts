import { describe, it, expect } from 'vitest';
import { shiftDay } from '../../dashboard/performance/chartWindow';
import { buildPricePath, isWeekend } from './demoPrices';

const spec = {
  key: 'TEST',
  tradesAtWeekends: false,
  beta: 1,
  noise: 0.01,
  anchors: [
    { daysAgo: 200, price: '50' },
    { daysAgo: 60, price: '80' },
    { daysAgo: 0, price: '100' },
  ],
};

describe('buildPricePath', () => {
  it('passes through every anchor, moving a weekend anchor back to Friday', () => {
    // 2026-10-03 is a Saturday, so "today" trades on Friday 2026-10-02.
    const today = '2026-10-03';
    const path = buildPricePath(spec, today);
    for (const anchor of spec.anchors) {
      const day = path.tradingDayOnOrBefore(shiftDay(today, -anchor.daysAgo));
      expect(isWeekend(day)).toBe(false);
      expect(path.priceOn(day)).toBeCloseTo(Number(anchor.price), 9);
    }
    expect(path.priceOn(today)).toBeCloseTo(100, 9);
  });

  it('stays flat at weekends for a stock, and moves every day for crypto', () => {
    const today = '2026-09-28';
    const stock = buildPricePath(spec, today);
    const crypto = buildPricePath({ ...spec, tradesAtWeekends: true }, today);
    // Friday 25, Saturday 26, Sunday 27 September 2026.
    expect(stock.priceOn('2026-09-26')).toBe(stock.priceOn('2026-09-25'));
    expect(stock.priceOn('2026-09-27')).toBe(stock.priceOn('2026-09-25'));
    expect(crypto.priceOn('2026-09-27')).not.toBe(crypto.priceOn('2026-09-26'));
  });

  it('gives a calendar date the same move on every visit', () => {
    // Between the same two fixed prices, a later "today" keeps the day's
    // move: the day-to-day growth of one date is the same.
    const fixed = (today: string) =>
      buildPricePath(
        {
          ...spec,
          anchors: [
            { daysAgo: 400, price: '50' },
            { daysAgo: 0, price: '100' },
          ],
        },
        today,
      );
    const a = fixed('2026-09-28');
    const b = fixed('2026-09-29');
    const move = (p: ReturnType<typeof fixed>) =>
      Math.log(p.priceOn('2026-06-10') / p.priceOn('2026-06-09'));
    // Only the small even bend (spread over ~285 weekdays) can differ.
    expect(Math.abs(move(a) - move(b))).toBeLessThan(0.002);
  });

  it('throws when two anchors disagree on one trading day', () => {
    expect(() =>
      buildPricePath(
        {
          ...spec,
          anchors: [
            // Saturday and Sunday both move back to Friday 2026-09-25.
            { daysAgo: 2, price: '90' },
            { daysAgo: 1, price: '91' },
            { daysAgo: 0, price: '100' },
          ],
        },
        '2026-09-28',
      ),
    ).toThrow(/two prices/);
  });
});
