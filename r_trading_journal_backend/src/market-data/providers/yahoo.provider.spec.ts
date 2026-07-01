import { YahooProvider, toYahooSymbol } from './yahoo.provider';

/**
 * Focused regression for getDailyHistory's exchange-local date handling.
 * Daily bars come at exchange-local market open and split events at
 * exchange-local midnight; the date must reflect the *exchange's* calendar
 * day, not UTC, or east-of-UTC splits (e.g. .HK / .TW) land one day early
 * and mis-align against their price bar in the §6.1 split replay.
 */
describe('YahooProvider.getDailyHistory date handling', () => {
  let provider: YahooProvider;

  beforeEach(() => {
    provider = new YahooProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function mockChart(body: unknown) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    } as Response);
  }

  it('uses the exchange-local day for an east-of-UTC exchange (HK, +8h)', async () => {
    const gmtoffset = 8 * 3600;
    // 2023-06-15 00:00 HKT  ==  2023-06-14 16:00 UTC
    const splitLocalMidnightUtc = Date.UTC(2023, 5, 14, 16, 0, 0) / 1000;
    // bar at 2023-06-15 09:30 HKT == 2023-06-15 01:30 UTC
    const barOpenUtc = Date.UTC(2023, 5, 15, 1, 30, 0) / 1000;

    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'HKD', gmtoffset },
            timestamp: [barOpenUtc],
            indicators: { quote: [{ close: [12.34] }] },
            events: {
              splits: {
                x: {
                  date: splitLocalMidnightUtc,
                  numerator: 2,
                  denominator: 1,
                },
              },
            },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      '2828.HK',
      new Date('2023-01-01'),
      new Date('2023-12-31'),
    );

    expect(hist.currency).toBe('HKD');
    expect(hist.bars).toEqual([{ date: '2023-06-15', close: '12.34' }]);
    // Without the gmtoffset shift this would wrongly be '2023-06-14'.
    expect(hist.splits).toEqual([{ date: '2023-06-15', ratio: '2' }]);
  });

  it('handles a US exchange (negative offset) without shifting the day', async () => {
    const gmtoffset = -4 * 3600; // EDT
    const barOpenUtc = Date.UTC(2020, 7, 31, 13, 30, 0) / 1000; // 09:30 EDT
    const splitLocalMidnightUtc = Date.UTC(2020, 7, 31, 4, 0, 0) / 1000;

    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'USD', gmtoffset },
            timestamp: [barOpenUtc],
            indicators: { quote: [{ close: [129.04] }] },
            events: {
              splits: {
                x: {
                  date: splitLocalMidnightUtc,
                  numerator: 4,
                  denominator: 1,
                },
              },
            },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      'AAPL',
      new Date('2020-01-01'),
      new Date('2020-12-31'),
    );

    expect(hist.bars).toEqual([{ date: '2020-08-31', close: '129.04' }]);
    expect(hist.splits).toEqual([{ date: '2020-08-31', ratio: '4' }]);
  });

  it('parses dividends with the exchange-local ex-date and a decimal-string amount', async () => {
    const gmtoffset = -4 * 3600; // EDT
    const barOpenUtc = Date.UTC(2024, 2, 15, 13, 30, 0) / 1000;
    // ex-date 2024-03-15 00:00 EDT == 2024-03-15 04:00 UTC
    const divLocalMidnightUtc = Date.UTC(2024, 2, 15, 4, 0, 0) / 1000;
    const zeroDivUtc = Date.UTC(2024, 5, 21, 4, 0, 0) / 1000;

    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'USD', gmtoffset },
            timestamp: [barOpenUtc],
            indicators: { quote: [{ close: [500.5] }] },
            events: {
              dividends: {
                a: { date: divLocalMidnightUtc, amount: 1.62 },
                // A 0-amount placeholder is not a real payout → skipped (never
                // fabricate / never carry a 0 dividend into the TR factor).
                b: { date: zeroDivUtc, amount: 0 },
              },
            },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      'SPY',
      new Date('2024-01-01'),
      new Date('2024-12-31'),
    );

    expect(hist.dividends).toEqual([{ date: '2024-03-15', amount: '1.62' }]);
    // No split events in this payload.
    expect(hist.splits).toEqual([]);
  });
});

/**
 * getQuote change/changePercent honesty: a missing or zero prior close must
 * yield null change figures, never a fabricated 0. Guards the never-0 rule
 * (CLAUDE.md convention #14) at the provider boundary.
 */
describe('YahooProvider.getQuote change figures', () => {
  let provider: YahooProvider;

  beforeEach(() => {
    provider = new YahooProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function mockQuote(meta: Record<string, unknown>) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ chart: { result: [{ meta }] } }),
    } as Response);
  }

  it('computes absolute and percent change from a genuine previous close', async () => {
    mockQuote({ regularMarketPrice: 110, previousClose: 100 });

    const quote = await provider.getQuote('AAPL');

    expect(quote.change).toBe(10);
    expect(quote.changePercent).toBe(10); // percent figure (10%), not a fraction
    expect(quote.previousClose).toBe(100);
  });

  it('returns null change figures when no prior close is present', async () => {
    mockQuote({ regularMarketPrice: 110 });

    const quote = await provider.getQuote('AAPL');

    expect(quote.change).toBeNull();
    expect(quote.changePercent).toBeNull();
    // The numeric previousClose field keeps its legacy fallback-to-price.
    expect(quote.previousClose).toBe(110);
  });

  it('returns null change figures (not price) when the prior close is exactly 0', async () => {
    mockQuote({ regularMarketPrice: 110, previousClose: 0 });

    const quote = await provider.getQuote('AAPL');

    // A zero baseline is not meaningful — change must not be the full price,
    // and the two fields must agree (both null), avoiding divide-by-zero.
    expect(quote.change).toBeNull();
    expect(quote.changePercent).toBeNull();
  });
});

/**
 * HK numeric codes are stored leading-zero-STRIPPED (`700.HK`), but Yahoo's chart
 * API only resolves the 4-digit padded form (`0700.HK`) — verified live: the
 * stripped sub-1000 codes 404. The provider must translate the canonical key to
 * Yahoo's convention or the biggest HK blue-chips (Tencent 700, HSBC 5, HKEX 388)
 * are discoverable but unpriceable.
 */
describe('toYahooSymbol', () => {
  it('zero-pads a sub-1000 HK code to 4 digits', () => {
    expect(toYahooSymbol('700.HK')).toBe('0700.HK'); // Tencent
    expect(toYahooSymbol('5.HK')).toBe('0005.HK'); // HSBC
    expect(toYahooSymbol('1.HK')).toBe('0001.HK'); // CK Hutchison
    expect(toYahooSymbol('388.HK')).toBe('0388.HK'); // HKEX
  });

  it('leaves a 4-or-more-digit HK code unchanged', () => {
    expect(toYahooSymbol('9988.HK')).toBe('9988.HK');
    expect(toYahooSymbol('2828.HK')).toBe('2828.HK');
    expect(toYahooSymbol('80700.HK')).toBe('80700.HK'); // 5-digit RMB counter
  });

  it('returns non-HK symbols unchanged', () => {
    expect(toYahooSymbol('AAPL')).toBe('AAPL');
    expect(toYahooSymbol('2330.TW')).toBe('2330.TW');
    expect(toYahooSymbol('VOD.L')).toBe('VOD.L');
    expect(toYahooSymbol('BRK.B')).toBe('BRK.B');
  });
});

describe('YahooProvider HK symbol padding (integration)', () => {
  let provider: YahooProvider;

  beforeEach(() => {
    provider = new YahooProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('queries Yahoo with the padded HK symbol for getQuote', async () => {
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          chart: { result: [{ meta: { regularMarketPrice: 320 } }] },
        }),
    } as Response);

    await provider.getQuote('700.HK');

    const calledUrl = (spy.mock.calls[0] as [string, unknown])[0];
    expect(calledUrl).toContain('/chart/0700.HK?');
    expect(calledUrl).not.toContain('/chart/700.HK?');
  });

  it('queries Yahoo with the padded HK symbol for getDailyHistory', async () => {
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          chart: {
            result: [
              {
                meta: { currency: 'HKD' },
                timestamp: [],
                indicators: { quote: [{ close: [] }] },
              },
            ],
          },
        }),
    } as Response);

    await provider.getDailyHistory(
      '5.HK',
      new Date('2024-01-01'),
      new Date('2024-12-31'),
    );

    const calledUrl = (spy.mock.calls[0] as [string, unknown])[0];
    expect(calledUrl).toContain('/chart/0005.HK?');
  });
});
