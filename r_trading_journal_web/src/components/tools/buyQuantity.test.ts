import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import { calculateBuyQuantity, formatBuyQuantity } from './buyQuantity';

const d = (v: string | number) => new Decimal(v);

const base = {
  amount: d(1000),
  moneyCurrency: 'USD',
  priceCurrency: 'USD',
  price: d(230),
  fxRates: null,
  wholeUnits: true,
};

describe('calculateBuyQuantity', () => {
  it('divides the money by the price when both are in one currency', () => {
    const result = calculateBuyQuantity(base)!;

    expect(result.budget.toString()).toBe('1000');
    expect(result.exactQuantity.toDecimalPlaces(6).toString()).toBe('4.347826');
    expect(result.fxRate).toBeNull();
    // 4 whole units cost 920, so 80 is left.
    expect(result.whole!.quantity.toString()).toBe('4');
    expect(result.whole!.cost.toString()).toBe('920');
    expect(result.whole!.costInMoneyCurrency).toBeNull();
    expect(result.whole!.leftover.toString()).toBe('80');
  });

  it('needs no FX rates at all when the currencies match', () => {
    expect(calculateBuyQuantity({ ...base, fxRates: null })).not.toBeNull();
  });

  it('turns the money into the price currency first', () => {
    // Rates with base USD: 1 HKD is worth 0.125 USD, so 1 USD = 8 HKD.
    const result = calculateBuyQuantity({
      ...base,
      amount: d(8000),
      moneyCurrency: 'HKD',
      price: d(300),
      fxRates: { HKD: 0.125 },
    })!;

    expect(result.budget.toString()).toBe('1000');
    expect(result.fxRate!.toString()).toBe('8');
    expect(result.whole!.quantity.toString()).toBe('3');
    // 3 units cost 900 USD (price currency)...
    expect(result.whole!.cost.toString()).toBe('900');
    // ...which is 7200 HKD, so 800 HKD of the 8000 typed is left.
    expect(result.whole!.costInMoneyCurrency!.toString()).toBe('7200');
    expect(result.whole!.leftover.toString()).toBe('800');
  });

  it('gives a real zero of whole units when one unit costs more than the money', () => {
    const result = calculateBuyQuantity({ ...base, amount: d(100) })!;

    expect(result.whole!.quantity.toString()).toBe('0');
    expect(result.whole!.cost.toString()).toBe('0');
    expect(result.whole!.leftover.toString()).toBe('100');
    expect(result.exactQuantity.gt(0)).toBe(true);
  });

  it('uses all the money when it buys whole units exactly', () => {
    const result = calculateBuyQuantity({ ...base, amount: d(460) })!;

    expect(result.whole!.quantity.toString()).toBe('2');
    expect(result.whole!.leftover.toString()).toBe('0');
  });

  it('leaves whole units out when they were not asked for (crypto)', () => {
    const result = calculateBuyQuantity({
      ...base,
      price: d('0.00000422'),
      wholeUnits: false,
    })!;

    expect(result.whole).toBeNull();
    expect(result.exactQuantity.toDecimalPlaces(0).toString()).toBe(
      '236966825',
    );
  });

  it.each([
    ['no amount', { amount: null }],
    ['a zero amount', { amount: d(0) }],
    ['no price', { price: null }],
    ['a zero price', { price: d(0) }],
    ['a negative price', { price: d(-1) }],
  ])('gives nothing for %s', (_name, patch) => {
    expect(calculateBuyQuantity({ ...base, ...patch })).toBeNull();
  });

  it.each([
    ['no rates loaded', null],
    ['no rate for the money currency', { EUR: 1.1 }],
    // A zero rate must not read as "you can buy 0 units".
    ['a zero rate', { HKD: 0 }],
    ['a negative rate', { HKD: -1 }],
    ['a rate that is not a number', { HKD: Number.NaN }],
  ])('gives nothing, never a made-up 0, for %s', (_name, fxRates) => {
    expect(
      calculateBuyQuantity({ ...base, moneyCurrency: 'HKD', fxRates }),
    ).toBeNull();
  });
});

describe('formatBuyQuantity', () => {
  it('groups thousands and trims the zeros at the end', () => {
    expect(formatBuyQuantity(d('236966824.6'))).toBe('236,966,824.6');
    expect(formatBuyQuantity(d(4))).toBe('4');
    expect(formatBuyQuantity(d(0))).toBe('0');
  });

  it('rounds DOWN, so it never shows more than the money buys', () => {
    expect(formatBuyQuantity(d('4.99999'))).toBe('4.9999');
    expect(formatBuyQuantity(d('0.999999999'))).toBe('0.99999999');
  });

  it('shows fewer decimals the bigger the quantity is', () => {
    expect(formatBuyQuantity(d('1513304271.40227351'))).toBe('1,513,304,271.4');
    expect(formatBuyQuantity(d('1234.5678'))).toBe('1,234.56');
    expect(formatBuyQuantity(d('3.7850588'))).toBe('3.785');
    expect(formatBuyQuantity(d('0.01234567891'))).toBe('0.01234567');
  });

  it('never shows a tiny quantity as zero', () => {
    expect(formatBuyQuantity(d('0.000000001'))).toBe('< 0.00000001');
    expect(formatBuyQuantity(d('0.00000001'))).toBe('0.00000001');
  });
});
