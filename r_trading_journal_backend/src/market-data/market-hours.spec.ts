import { isStockMarketOpen, isForexActive } from './market-hours';

// 2024-01-03 = Wednesday, 2024-01-06 = Saturday, 2024-01-07 = Sunday (UTC).
const wedAt = (h: number, m = 0) => new Date(Date.UTC(2024, 0, 3, h, m, 0));
const satAt = (h: number) => new Date(Date.UTC(2024, 0, 6, h, 0, 0));

describe('isStockMarketOpen', () => {
  it('errs OPEN for unknown / falsy currency (even on weekends)', () => {
    expect(isStockMarketOpen('XYZ', wedAt(15))).toBe(true);
    expect(isStockMarketOpen('XYZ', satAt(15))).toBe(true);
    expect(isStockMarketOpen(null, wedAt(2))).toBe(true);
    expect(isStockMarketOpen('', wedAt(2))).toBe(true);
  });

  it('USD: open inside the NYSE window + 2h grace, closed outside, closed weekends', () => {
    expect(isStockMarketOpen('USD', wedAt(15))).toBe(true); // 15:00 UTC
    expect(isStockMarketOpen('USD', wedAt(2))).toBe(false); // overnight
    expect(isStockMarketOpen('USD', wedAt(22))).toBe(true); // within 2h post-close grace (close 21:30)
    expect(isStockMarketOpen('USD', wedAt(0))).toBe(false); // well after grace ends
    expect(isStockMarketOpen('usd', wedAt(15))).toBe(true); // case-insensitive
    expect(isStockMarketOpen('USD', satAt(15))).toBe(false); // weekend
  });

  it('HKD: open in the morning-UTC window only', () => {
    expect(isStockMarketOpen('HKD', wedAt(3))).toBe(true);
    expect(isStockMarketOpen('HKD', wedAt(15))).toBe(false);
  });

  it('handles markets whose window wraps past UTC midnight (JPY)', () => {
    expect(isStockMarketOpen('JPY', wedAt(23, 30))).toBe(true); // late UTC
    expect(isStockMarketOpen('JPY', wedAt(5))).toBe(true); // early UTC
    expect(isStockMarketOpen('JPY', wedAt(12))).toBe(false); // midday gap
  });
});

describe('isForexActive', () => {
  it('is active on weekdays and inactive on weekends (UTC)', () => {
    expect(isForexActive(wedAt(3))).toBe(true);
    expect(isForexActive(satAt(12))).toBe(false);
    expect(isForexActive(new Date(Date.UTC(2024, 0, 7, 12)))).toBe(false); // Sun
  });
});
