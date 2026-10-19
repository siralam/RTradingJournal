import { Decimal } from '../../common/decimal';
import { buildCustomPriceSeries, CustomPriceAnchor } from './custom-price';

const D = (v: string | number) => new Decimal(v);
const A = (day: string, price: string | number): CustomPriceAnchor => ({
  day,
  price: D(price),
});

describe('buildCustomPriceSeries (ADR-51 piecewise-linear)', () => {
  it('returns null for every day when there are no anchors', () => {
    const at = buildCustomPriceSeries([]);
    expect(at('2026-01-01')).toBeNull();
  });

  it('single anchor: null before, the price on and after (flat carry)', () => {
    const at = buildCustomPriceSeries([A('2026-03-10', '100')]);
    expect(at('2026-03-09')).toBeNull();
    expect(at('2026-03-10')?.toString()).toBe('100');
    expect(at('2026-12-31')?.toString()).toBe('100');
  });

  it('interpolates linearly between two anchors (per UTC day)', () => {
    // 100 → 110 over 10 days: +1/day.
    const at = buildCustomPriceSeries([
      A('2026-01-10', '100'),
      A('2026-01-20', '110'),
    ]);
    expect(at('2026-01-10')?.toString()).toBe('100');
    expect(at('2026-01-13')?.toString()).toBe('103');
    expect(at('2026-01-19')?.toString()).toBe('109');
    expect(at('2026-01-20')?.toString()).toBe('110');
  });

  it('handles a downward segment and a non-integer slope exactly', () => {
    // 100 → 85 over 4 days: −3.75/day.
    const at = buildCustomPriceSeries([
      A('2026-02-01', '100'),
      A('2026-02-05', '85'),
    ]);
    expect(at('2026-02-02')?.toString()).toBe('96.25');
    expect(at('2026-02-04')?.toString()).toBe('88.75');
  });

  it('bends at every intermediate anchor (piecewise, not one straight line)', () => {
    const at = buildCustomPriceSeries([
      A('2026-01-01', '10'),
      A('2026-01-11', '20'), // scale-in at a higher print
      A('2026-01-21', '14'),
    ]);
    expect(at('2026-01-06')?.toString()).toBe('15'); // on the 10→20 leg
    expect(at('2026-01-16')?.toString()).toBe('17'); // on the 20→14 leg
    expect(at('2026-01-30')?.toString()).toBe('14'); // carry after the last
  });

  it('carries flat after the last anchor — a stale manual price never drifts', () => {
    const at = buildCustomPriceSeries([
      A('2026-01-01', '10'),
      A('2026-06-01', '50'),
    ]);
    expect(at('2027-06-01')?.toString()).toBe('50');
  });

  it('same-day tie: the LATER anchor in the input array wins the day', () => {
    // Trade prints 100 on 03-10; the manual anchor (pushed last) says 96.
    const at = buildCustomPriceSeries([
      A('2026-03-01', '90'),
      A('2026-03-10', '100'),
      A('2026-03-10', '96'),
    ]);
    expect(at('2026-03-10')?.toString()).toBe('96');
    // The preceding segment interpolates toward the WINNING value.
    // 90 → 96 over 9 days = +2/3 per day.
    expect(at('2026-03-04')?.toString()).toBe('92');
  });

  it('sorts unordered anchors (a backdated manual anchor lands mid-series)', () => {
    // Manual anchor pushed last but dated BETWEEN the two trades.
    const at = buildCustomPriceSeries([
      A('2026-01-01', '10'),
      A('2026-01-21', '30'),
      A('2026-01-11', '40'),
    ]);
    expect(at('2026-01-11')?.toString()).toBe('40');
    expect(at('2026-01-06')?.toString()).toBe('25'); // 10→40 leg
    expect(at('2026-01-16')?.toString()).toBe('35'); // 40→30 leg
  });

  it('a genuine 0 anchor is a real value, not a gap', () => {
    const at = buildCustomPriceSeries([
      A('2026-01-01', '10'),
      A('2026-01-11', '0'),
    ]);
    expect(at('2026-01-06')?.toString()).toBe('5');
    expect(at('2026-01-11')?.toString()).toBe('0');
    expect(at('2026-02-01')?.toString()).toBe('0');
  });
});
