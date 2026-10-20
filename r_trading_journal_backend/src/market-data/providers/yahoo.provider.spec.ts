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

  it('returns bare and venue-suffixed symbols unchanged', () => {
    expect(toYahooSymbol('AAPL')).toBe('AAPL');
    expect(toYahooSymbol('2330.TW')).toBe('2330.TW');
    expect(toYahooSymbol('VOD.L')).toBe('VOD.L');
  });

  it('translates string-provable US class shares to Yahoo dash form (see symbol-venue.ts)', () => {
    expect(toYahooSymbol('BRK.B')).toBe('BRK-B');
    expect(toYahooSymbol('LGF.A')).toBe('LGF-A');
    // `V` collides with TSX Venture's venue code — string-undecidable, left
    // unchanged here (the backfiller resolves it from the stored venue and
    // passes the dash form in directly).
    expect(toYahooSymbol('MKC.V')).toBe('MKC.V');
    // Already-dashed (venue-resolved) symbols pass through.
    expect(toYahooSymbol('MKC-V')).toBe('MKC-V');
    // Multi-letter non-venue suffixes (preferred shares) are NOT translated.
    expect(toYahooSymbol('BML.PRG')).toBe('BML.PRG');
  });
});

/**
 * GBp→GBP pence normalization — the single provider choke point. LSE
 * pence-quoted responses (meta.currency === 'GBp', or the 'GBX' spelling)
 * must be divided by exactly 100 exactly once before leaving the provider,
 * and the reported currency must read 'GBP'; GBP/USD/EUR-quoted LSE listings
 * must NOT be scaled (the check is response metadata, never the .L suffix).
 * A regression here is a silent 100× error across NAV, history, and imports.
 */
describe('YahooProvider GBp pence normalization', () => {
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

  it('getQuote divides every money field by 100 for a GBp-quoted listing', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: {
              currency: 'GBp',
              regularMarketPrice: 431.7,
              previousClose: 400,
              regularMarketDayHigh: 440,
              regularMarketDayLow: 420,
            },
            indicators: { quote: [{ open: [425], close: [431.7] }] },
          },
        ],
      },
    });

    const quote = await provider.getQuote('VOD.L');

    expect(quote.price).toBeCloseTo(4.317, 10);
    expect(quote.open).toBeCloseTo(4.25, 10);
    expect(quote.high).toBeCloseTo(4.4, 10);
    expect(quote.low).toBeCloseTo(4.2, 10);
    expect(quote.previousClose).toBeCloseTo(4, 10);
    expect(quote.change).toBeCloseTo(0.317, 10);
    // Percent change is unit-invariant — same figure as the pence inputs.
    expect(quote.changePercent).toBeCloseTo(7.925, 10);
  });

  it('getQuote does NOT scale a pounds-quoted (GBP) London listing', async () => {
    mockChart({
      chart: {
        result: [
          {
            // e.g. a GBP-denominated LSE ETF — same exchange, real pounds.
            meta: { currency: 'GBP', regularMarketPrice: 12.5 },
          },
        ],
      },
    });

    const quote = await provider.getQuote('VWRP.L');

    expect(quote.price).toBe(12.5);
  });

  it('getQuote scales the chartPreviousClose fallback under pence', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: {
              currency: 'GBp',
              regularMarketPrice: 431.7,
              // No `previousClose` — the chartPreviousClose fallback must go
              // through the same divisor as every other money field.
              chartPreviousClose: 400,
            },
          },
        ],
      },
    });

    const quote = await provider.getQuote('VOD.L');

    expect(quote.previousClose).toBeCloseTo(4, 10);
    expect(quote.change).toBeCloseTo(0.317, 10);
  });

  it('getQuote with no prior close under pence: scaled price fallback, null change', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'GBp', regularMarketPrice: 431.7 },
          },
        ],
      },
    });

    const quote = await provider.getQuote('VOD.L');

    // The legacy fallback-to-price previousClose must be the SCALED price
    // (a pence previousClose next to a pounds price would be a 100× skew).
    expect(quote.previousClose).toBeCloseTo(4.317, 10);
    // No genuine baseline → change figures stay null, never fabricated.
    expect(quote.change).toBeNull();
    expect(quote.changePercent).toBeNull();
  });

  it('getQuote falls back to the scaled price when high/low are absent under pence', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'GBp', regularMarketPrice: 431.7 },
          },
        ],
      },
    });

    const quote = await provider.getQuote('VOD.L');

    expect(quote.high).toBeCloseTo(4.317, 10);
    expect(quote.low).toBeCloseTo(4.317, 10);
    expect(quote.open).toBeCloseTo(4.317, 10);
  });

  it('getDailyHistory divides closes and dividends by 100, leaves split ratios, reports GBP', async () => {
    const gmtoffset = 3600; // BST
    const barOpenUtc = Date.UTC(2024, 2, 15, 8, 0, 0) / 1000;
    const divUtc = Date.UTC(2024, 2, 15, 0, 0, 0) / 1000 - gmtoffset;
    const splitUtc = divUtc;

    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'GBp', gmtoffset },
            timestamp: [barOpenUtc],
            indicators: { quote: [{ close: [431.7] }] },
            events: {
              dividends: { a: { date: divUtc, amount: 2.5 } },
              splits: { x: { date: splitUtc, numerator: 2, denominator: 1 } },
            },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      'VOD.L',
      new Date('2024-01-01'),
      new Date('2024-12-31'),
    );

    // GBp never crosses the provider boundary.
    expect(hist.currency).toBe('GBP');
    // Exact decimal division — 431.7p is exactly £4.317, no float drift.
    expect(hist.bars).toEqual([{ date: '2024-03-15', close: '4.317' }]);
    expect(hist.dividends).toEqual([{ date: '2024-03-15', amount: '0.025' }]);
    // Split ratios are unit-free and must NOT be scaled.
    expect(hist.splits).toEqual([{ date: '2024-03-15', ratio: '2' }]);
  });

  it('getDailyHistory treats the GBX spelling as pence too', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'GBX' },
            timestamp: [Date.UTC(2024, 0, 2, 8, 0, 0) / 1000],
            indicators: { quote: [{ close: [250] }] },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      'BP.L',
      new Date('2024-01-01'),
      new Date('2024-12-31'),
    );

    expect(hist.currency).toBe('GBP');
    expect(hist.bars).toEqual([{ date: '2024-01-02', close: '2.5' }]);
  });

  it('getDailyHistory leaves a genuine GBP (pounds) history untouched', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: { currency: 'GBP' },
            timestamp: [Date.UTC(2024, 0, 2, 8, 0, 0) / 1000],
            indicators: { quote: [{ close: [12.5] }] },
            events: {
              dividends: {
                a: { date: Date.UTC(2024, 0, 2) / 1000, amount: 0.3 },
              },
            },
          },
        ],
      },
    });

    const hist = await provider.getDailyHistory(
      'VWRP.L',
      new Date('2024-01-01'),
      new Date('2024-12-31'),
    );

    expect(hist.currency).toBe('GBP');
    expect(hist.bars).toEqual([{ date: '2024-01-02', close: '12.5' }]);
    expect(hist.dividends).toEqual([{ date: '2024-01-02', amount: '0.3' }]);
  });

  it('getSymbolInfo reports GBP (never GBp) for a pence-quoted listing', async () => {
    mockChart({
      chart: {
        result: [
          {
            meta: {
              currency: 'GBp',
              fullExchangeName: 'LSE',
              longName: 'Vodafone Group Plc',
            },
          },
        ],
      },
    });

    const info = await provider.getSymbolInfo('VOD.L');

    expect(info.currency).toBe('GBP');
    expect(info.exchange).toBe('LSE');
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

/**
 * Quote vintage (`QuoteData.timestamp`) must be the provider's own
 * "printed at" time or `null` — never `Date.now()`.
 *
 * This used to fall back to the current clock. That made a quote the provider
 * had frozen on (or one fetched during a venue's padded pre-open, when the
 * response still carries the PRIOR session's close) look freshly printed, so
 * every downstream staleness check passed. The provisional-close writer
 * (ADR-76) dates a stored bar from this value, so a fabricated vintage would
 * file a price under a session it was never printed in.
 */
describe('YahooProvider.getQuote quote vintage', () => {
  let provider: YahooProvider;

  beforeEach(() => {
    provider = new YahooProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const mockQuote = (meta: Record<string, unknown>) => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          chart: {
            result: [
              {
                meta: {
                  currency: 'USD',
                  regularMarketPrice: 100,
                  chartPreviousClose: 99,
                  ...meta,
                },
                timestamp: [],
                indicators: { quote: [{ close: [] }] },
              },
            ],
          },
        }),
    } as Response);
  };

  it('passes through a real regularMarketTime', async () => {
    const printedAt = Math.floor(Date.UTC(2026, 8, 11, 20, 0, 0) / 1000);
    mockQuote({ regularMarketTime: printedAt });

    const quote = await provider.getQuote('AAPL');

    expect(quote.timestamp).toBe(printedAt);
  });

  it('returns null — NOT the current clock — when regularMarketTime is absent', async () => {
    mockQuote({});

    const quote = await provider.getQuote('AAPL');

    // The bug this pins: `?? Math.floor(Date.now() / 1000)` made an absent
    // vintage indistinguishable from a just-printed one.
    expect(quote.timestamp).toBeNull();
  });

  it('returns null for a zero / non-finite regularMarketTime', async () => {
    for (const bad of [0, -1, Number.NaN]) {
      mockQuote({ regularMarketTime: bad });
      const quote = await provider.getQuote('AAPL');
      expect(quote.timestamp).toBeNull();
      jest.restoreAllMocks();
    }
  });
});
