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
  it('applies HH:mm onto the date and zeroes seconds/ms', () => {
    const date = new Date(2026, 4, 16, 8, 45, 30, 123);
    const result = combineDateAndTime(date, '14:05');
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(4);
    expect(result.getDate()).toBe(16);
    expect(result.getHours()).toBe(14);
    expect(result.getMinutes()).toBe(5);
    expect(result.getSeconds()).toBe(0);
    expect(result.getMilliseconds()).toBe(0);
  });

  it('keeps the original time when the time string is malformed', () => {
    const date = new Date(2026, 4, 16, 8, 45, 0, 0);
    expect(combineDateAndTime(date, '9:5').getHours()).toBe(8);
    expect(combineDateAndTime(date, '99:99').getMinutes()).toBe(45);
    expect(combineDateAndTime(date, '').getHours()).toBe(8);
  });

  it('rejects out-of-range times (24:00, 12:60)', () => {
    const date = new Date(2026, 4, 16, 7, 30, 0, 0);
    expect(combineDateAndTime(date, '24:00').getHours()).toBe(7);
    expect(combineDateAndTime(date, '12:60').getMinutes()).toBe(30);
  });

  it('does not mutate the input date', () => {
    const date = new Date(2026, 4, 16, 8, 45, 0, 0);
    combineDateAndTime(date, '14:05');
    expect(date.getHours()).toBe(8);
    expect(date.getMinutes()).toBe(45);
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
    expect(filterSupportedExchanges([match('TWD'), match('CNY')])).toEqual([]);
  });
});
