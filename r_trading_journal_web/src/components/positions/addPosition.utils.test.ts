import { describe, it, expect } from 'vitest';
import {
  combineDateAndTime,
  filterSupportedExchanges,
} from './addPosition.utils';
import { StockSymbolSearchMatch } from '../../types';

const match = (currency: string): StockSymbolSearchMatch => ({
  canonicalSymbol: `SYM:${currency}`,
  displaySymbol: 'SYM',
  description: 'Test Corp',
  exchange: {
    id: `ex-${currency}`,
    exchangeCode: 'XX',
    name: `${currency} Exchange`,
    currency,
  },
});

describe('combineDateAndTime', () => {
  // Tests use 'UTC' so browser-local == UTC (test-environment invariant).

  it('applies HH:MM onto the date in the given TZ and zeroes seconds/ms', () => {
    const date = new Date(2026, 4, 16); // May 16, 2026 (browser-local)
    const result = combineDateAndTime(date, '14:05', 'UTC');
    expect(result.getUTCFullYear()).toBe(2026);
    expect(result.getUTCMonth()).toBe(4);
    expect(result.getUTCDate()).toBe(16);
    expect(result.getUTCHours()).toBe(14);
    expect(result.getUTCMinutes()).toBe(5);
    expect(result.getUTCSeconds()).toBe(0);
    expect(result.getUTCMilliseconds()).toBe(0);
  });

  it('falls back to 00:00 in the given TZ when the time string is malformed', () => {
    const date = new Date(2026, 4, 16);
    expect(combineDateAndTime(date, '9:5', 'UTC').getUTCHours()).toBe(0);
    expect(combineDateAndTime(date, '99:99', 'UTC').getUTCMinutes()).toBe(0);
    expect(combineDateAndTime(date, '', 'UTC').getUTCHours()).toBe(0);
  });

  it('rejects out-of-range times (24:00, 12:60)', () => {
    const date = new Date(2026, 4, 16);
    expect(combineDateAndTime(date, '24:00', 'UTC').getUTCHours()).toBe(0);
    expect(combineDateAndTime(date, '12:60', 'UTC').getUTCMinutes()).toBe(0);
  });

  it('does not mutate the input date', () => {
    const date = new Date(2026, 4, 16, 8, 45, 0, 0);
    combineDateAndTime(date, '14:05', 'UTC');
    expect(date.getHours()).toBe(8);
    expect(date.getMinutes()).toBe(45);
  });

  it('applies a positive TZ offset correctly (Asia/Hong_Kong +08:00)', () => {
    // 09:00 HKT on May 16 = 01:00 UTC
    const date = new Date(2026, 4, 16);
    const result = combineDateAndTime(date, '09:00', 'Asia/Hong_Kong');
    expect(result.getUTCHours()).toBe(1);
    expect(result.getUTCMinutes()).toBe(0);
  });
});

describe('filterSupportedExchanges', () => {
  it('keeps supported currencies and drops unsupported ones', () => {
    const result = filterSupportedExchanges([
      match('USD'),
      match('TWD'),
      match('HKD'),
      match('KRW'),
    ]);
    expect(result.map((m) => m.exchange.currency)).toEqual(['USD', 'HKD']);
  });

  it('is case-insensitive', () => {
    const result = filterSupportedExchanges([match('usd'), match('Eur')]);
    expect(result).toHaveLength(2);
  });

  it('drops entries with empty currency', () => {
    expect(filterSupportedExchanges([match('')])).toHaveLength(0);
  });

  it('returns an empty array when nothing is supported', () => {
    expect(filterSupportedExchanges([match('TWD'), match('SGD')])).toEqual([]);
  });
});
