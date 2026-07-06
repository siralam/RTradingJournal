import {
  isStockMarketOpen,
  isExchangeOpen,
  hasExchangeWindow,
  isForexActive,
  liveTradingDayUtc,
} from './market-hours';
import { EXCHANGE_SEED } from './exchanges.seed';

// 2024-01-03 = Wednesday, 2024-01-05 = Friday, 2024-01-06 = Saturday,
// 2024-01-07 = Sunday (UTC).
const wedAt = (h: number, m = 0) => new Date(Date.UTC(2024, 0, 3, h, m, 0));
const friAt = (h: number) => new Date(Date.UTC(2024, 0, 5, h, 0, 0));
const satAt = (h: number) => new Date(Date.UTC(2024, 0, 6, h, 0, 0));
const sunAt = (h: number) => new Date(Date.UTC(2024, 0, 7, h, 0, 0));

describe('isStockMarketOpen', () => {
  it('errs OPEN when neither exchange nor currency resolves (even on weekends)', () => {
    expect(isStockMarketOpen('FOO.ZZZ', 'XYZ', wedAt(15))).toBe(true);
    expect(isStockMarketOpen('FOO.ZZZ', 'XYZ', satAt(15))).toBe(true);
    expect(isStockMarketOpen(null, null, wedAt(2))).toBe(true);
    expect(isStockMarketOpen('', '', wedAt(2))).toBe(true);
  });

  it('US (no suffix): open inside the NYSE window + 2h grace, closed outside, closed weekends', () => {
    expect(isStockMarketOpen('AAPL', 'USD', wedAt(15))).toBe(true); // 15:00 UTC
    expect(isStockMarketOpen('AAPL', 'USD', wedAt(2))).toBe(false); // overnight
    expect(isStockMarketOpen('AAPL', 'USD', wedAt(22))).toBe(true); // within 2h post-close grace (close 21:30)
    expect(isStockMarketOpen('AAPL', 'USD', wedAt(0))).toBe(false); // well after grace ends
    expect(isStockMarketOpen('AAPL', 'USD', satAt(15))).toBe(false); // weekend
  });

  it('resolves the session from the EXCHANGE suffix, not the quote currency', () => {
    // USD-quoted LSE listing: LSE window (07:00–17:00 + grace), NOT US hours.
    expect(isStockMarketOpen('CSPX.L', 'USD', wedAt(8))).toBe(true); // LSE open, US closed
    expect(isStockMarketOpen('CSPX.L', 'USD', wedAt(20, 30))).toBe(false); // US session, LSE closed
    // CNY dual-counter on HKEX: the HKEX window (grace until 11:00), NOT the
    // SSE/SZSE one (grace ends 10:00) that its quote currency would pick.
    expect(isStockMarketOpen('80700.HK', 'CNY', wedAt(10, 30))).toBe(true);
    expect(isStockMarketOpen('600519.SS', 'CNY', wedAt(10, 30))).toBe(false);
  });

  it('falls back to the quote currency for a legacy row with no canonical symbol', () => {
    expect(isStockMarketOpen(null, 'HKD', wedAt(3))).toBe(true);
    expect(isStockMarketOpen(null, 'HKD', wedAt(15))).toBe(false);
    expect(isStockMarketOpen(null, 'usd', wedAt(15))).toBe(true); // case-insensitive
  });

  it('falls back to currency when the suffix is not a seeded exchange', () => {
    expect(isStockMarketOpen('FOO.ZZZ', 'HKD', wedAt(3))).toBe(true);
    expect(isStockMarketOpen('FOO.ZZZ', 'HKD', wedAt(15))).toBe(false);
  });

  it('handles markets whose window wraps past UTC midnight (Tokyo)', () => {
    expect(isStockMarketOpen('7203.T', 'JPY', wedAt(23, 30))).toBe(true); // late UTC
    expect(isStockMarketOpen('7203.T', 'JPY', wedAt(5))).toBe(true); // early UTC
    expect(isStockMarketOpen('7203.T', 'JPY', wedAt(12))).toBe(false); // midday gap
  });

  it('wrapping windows judge the weekend on the SESSION day, not the UTC clock day', () => {
    // ASX Sunday 22:30 UTC = Sydney Monday morning — the Monday session is
    // already trading and must be OPEN (or prices resume late every Monday).
    expect(isStockMarketOpen('BHP.AX', 'AUD', sunAt(22))).toBe(true);
    // ASX Friday 23:00 UTC = Sydney Saturday — no session, must be CLOSED.
    expect(isStockMarketOpen('BHP.AX', 'AUD', friAt(23))).toBe(false);
    // Saturday stays closed on both arms.
    expect(isStockMarketOpen('BHP.AX', 'AUD', satAt(3))).toBe(false);
    expect(isStockMarketOpen('BHP.AX', 'AUD', satAt(23))).toBe(false);
  });

  it('Sunday–Thursday venues (Tadawul) close UTC Fri+Sat and trade Sunday', () => {
    expect(isStockMarketOpen('2222.SR', 'SAR', sunAt(8))).toBe(true); // Sunday session
    expect(isStockMarketOpen('2222.SR', 'SAR', friAt(8))).toBe(false); // Friday closed
    expect(isStockMarketOpen('2222.SR', 'SAR', satAt(8))).toBe(false); // Saturday closed
    expect(isStockMarketOpen('2222.SR', 'SAR', wedAt(8))).toBe(true); // mid-week session
    expect(isStockMarketOpen('2222.SR', 'SAR', wedAt(18))).toBe(false); // outside window
  });
});

describe('seed coverage invariant', () => {
  it('every seeded exchange code has an explicit session window', () => {
    // A seeded venue without a window silently errs open — its listings would
    // refresh 24/7 and never get the off-hours reconcile heal. Adding a new
    // exchange to EXCHANGE_SEED must come with a window in EXCHANGE_WINDOWS.
    const missing = EXCHANGE_SEED.filter(
      (e) => !hasExchangeWindow(e.exchangeCode),
    ).map((e) => e.exchangeCode);
    expect(missing).toEqual([]);
  });
});

describe('isExchangeOpen', () => {
  it('gates on a venue directly (the backfill US-session defer)', () => {
    expect(isExchangeOpen('US', wedAt(15))).toBe(true);
    expect(isExchangeOpen('US', wedAt(2))).toBe(false);
    expect(isExchangeOpen('US', satAt(15))).toBe(false);
  });

  it('errs OPEN for an unknown exchange code', () => {
    expect(isExchangeOpen('ZZZ', wedAt(2))).toBe(true);
  });
});

describe('liveTradingDayUtc', () => {
  it('non-wrapping session: trading day = the UTC calendar day', () => {
    expect(liveTradingDayUtc(wedAt(15), 'AAPL', 'USD')).toBe('2024-01-03');
    expect(liveTradingDayUtc(wedAt(23, 59), 'AAPL', 'USD')).toBe('2024-01-03');
  });

  it('wrapping session: a pre-midnight-arm stamp belongs to the NEXT UTC day', () => {
    // ASX (22:00–07:00): 23:30 UTC Wed is mid-session of THURSDAY's bar.
    expect(liveTradingDayUtc(wedAt(23, 30), 'BHP.AX', 'AUD')).toBe(
      '2024-01-04',
    );
    // Post-midnight arm and daytime stay on their own UTC day.
    expect(liveTradingDayUtc(wedAt(5), 'BHP.AX', 'AUD')).toBe('2024-01-03');
    expect(liveTradingDayUtc(wedAt(12), 'BHP.AX', 'AUD')).toBe('2024-01-03');
  });

  it('unmapped listing: falls back to the raw UTC day', () => {
    expect(liveTradingDayUtc(wedAt(23, 30), 'FOO.ZZZ', 'XYZ')).toBe(
      '2024-01-03',
    );
  });

  it('currency fallback is wrap-aware too (legacy row, JPY)', () => {
    expect(liveTradingDayUtc(wedAt(23, 30), null, 'JPY')).toBe('2024-01-04');
  });
});

describe('isForexActive', () => {
  it('is active on weekdays and inactive on weekends (UTC)', () => {
    expect(isForexActive(wedAt(3))).toBe(true);
    expect(isForexActive(satAt(12))).toBe(false);
    expect(isForexActive(sunAt(12))).toBe(false);
  });
});
