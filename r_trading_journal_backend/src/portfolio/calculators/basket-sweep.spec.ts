import { Decimal } from '../../common/decimal';
import {
  sweepBasketSeries,
  BasketEvent,
  BasketSweepInputs,
} from './basket-sweep';

const D = (n: number | string) => new Decimal(n);

const POS = (
  positionId: string,
  priceKey: string,
  assetType: 'STOCK' | 'CRYPTO' = 'STOCK',
  currency = 'USD',
) => ({ positionId, priceKey, assetType, currency });

function run(
  partial: Partial<BasketSweepInputs>,
): ReturnType<typeof sweepBasketSeries> {
  return sweepBasketSeries({
    fromDate: '2026-01-01',
    toDate: '2026-01-05',
    baseCurrency: 'USD',
    positions: [],
    events: [],
    priceAt: () => null,
    fxUsdAt: () => null,
    ...partial,
  });
}

/** BUY: +cost contribution + a POSQTY. */
function buy(
  positionId: string,
  date: string,
  qty: number,
  price: number,
  currency = 'USD',
): BasketEvent[] {
  return [
    {
      kind: 'POSQTY',
      date,
      createdAt: date,
      positionId,
      qtyDelta: D(qty),
      price: D(price),
      currency,
    },
    { kind: 'CONTRIB', date, currency, amount: D(qty * price) },
  ];
}

/** SELL: −proceeds contribution + a negative POSQTY. */
function sell(
  positionId: string,
  date: string,
  qty: number,
  price: number,
  currency = 'USD',
): BasketEvent[] {
  return [
    {
      kind: 'POSQTY',
      date,
      createdAt: date,
      positionId,
      qtyDelta: D(-qty),
      price: D(price),
      currency,
    },
    { kind: 'CONTRIB', date, currency, amount: D(-qty * price) },
  ];
}

/** INCOME: a journaled DIVIDEND/OTHERS payout (a running pnl gain, not nav). */
function income(date: string, amount: number, currency = 'USD'): BasketEvent {
  return { kind: 'INCOME', date, currency, amount: D(amount) };
}

describe('sweepBasketSeries', () => {
  it('returns empty when toDate precedes fromDate', () => {
    expect(run({ fromDate: '2026-02-01', toDate: '2026-01-01' })).toEqual([]);
  });

  it('emits a real 0 before any holding, then tracks the basket value/pnl', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [POS('A', 'AAA')],
      // Buy 10 @ 100 on 01-02. 01-01 is genuinely empty → real 0.
      events: buy('A', '2026-01-02T10:00:00Z', 10, 100),
      // Close 100 on buy day, rises to 120 thereafter.
      priceAt: (_k, day) =>
        day >= '2026-01-03' ? D(120) : day >= '2026-01-02' ? D(100) : null,
    });
    expect(res.map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
    ]);
    // 01-01: empty → real 0/0.
    expect(res[0].nav.toString()).toBe('0');
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02: 10×100 = 1000, contrib 1000 → pnl 0 (enters at weight 0).
    expect(res[1].nav.toString()).toBe('1000');
    expect(res[1].pnl.toString()).toBe('0');
    // 01-03/04: 10×120 = 1200, contrib 1000 → pnl 200.
    expect(res[2].nav.toString()).toBe('1200');
    expect(res[2].pnl.toString()).toBe('200');
    expect(res[3].pnl.toString()).toBe('200');
  });

  it('preserves realised pnl across a full sell, nav drops to 0', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        // Sell all 10 @ 120 on 01-03.
        ...sell('A', '2026-01-03T10:00:00Z', 10, 120),
      ],
      priceAt: (_k, day) => (day >= '2026-01-02' ? D(120) : D(100)),
    });
    // 01-01: 1000, contrib 1000 → 0.
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02: 1200, contrib 1000 → 200.
    expect(res[1].nav.toString()).toBe('1200');
    expect(res[1].pnl.toString()).toBe('200');
    // 01-03: sold out. nav 0; contrib 1000 − 1200 = −200 → pnl 0 − (−200) = 200.
    expect(res[2].nav.toString()).toBe('0');
    expect(res[2].pnl.toString()).toBe('200');
    // 01-04: still flat, realised pnl held constant.
    expect(res[3].nav.toString()).toBe('0');
    expect(res[3].pnl.toString()).toBe('200');
  });

  it('sums multiple positions into nav and contribution', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA'), POS('B', 'BBB')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000
        ...buy('B', '2026-01-01T11:00:00Z', 5, 200), // cost 1000
      ],
      priceAt: (key) => (key === 'AAA' ? D(110) : D(240)),
    });
    // nav = 10×110 + 5×240 = 1100 + 1200 = 2300; contrib 2000 → pnl 300.
    expect(res[0].nav.toString()).toBe('2300');
    expect(res[0].pnl.toString()).toBe('300');
  });

  it('applies a split to the running quantity before same-day valuation', () => {
    const res = run({
      fromDate: '2026-01-03',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000
        {
          kind: 'SPLIT',
          date: '2026-01-03T00:00:00Z',
          priceKey: 'AAA',
          ratio: D(2),
        },
      ],
      // Post-split close is halved to 50 (price history is split-adjusted in
      // reality; here we model the post-split close directly).
      priceAt: () => D(50),
    });
    // 20 shares × 50 = 1000; contrib 1000 → pnl 0 (split is value-neutral).
    expect(res[0].nav.toString()).toBe('1000');
    expect(res[0].pnl.toString()).toBe('0');
  });

  it('converts a USD crypto value into a non-USD base', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      baseCurrency: 'EUR',
      positions: [POS('A', 'btc-id', 'CRYPTO')],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T10:00:00Z',
          createdAt: '2026-01-01T10:00:00Z',
          positionId: 'A',
          qtyDelta: D(2),
          price: D(1000),
          currency: 'USD',
        },
        // Bought at $1000/unit; contribution recorded in USD, converted at FX.
        {
          kind: 'CONTRIB',
          date: '2026-01-01T10:00:00Z',
          currency: 'USD',
          amount: D(2000),
        },
      ],
      priceAt: () => D(1500), // $1500/unit
      // 0.9 EUR per 1 USD on every day.
      fxUsdAt: (currency) => (currency === 'EUR' ? D('0.9') : null),
    });
    // value = 2 × 1500 = $3000 → 2700 EUR; contrib = $2000 → 1800 EUR → pnl 900.
    expect(res[0].nav.toString()).toBe('2700');
    expect(res[0].pnl.toString()).toBe('900');
  });

  it('gaps (omits) a day where a held position has no price — never 0', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA')],
      events: buy('A', '2026-01-01T10:00:00Z', 10, 100),
      // Price only on 01-01 and 01-03; 01-02 has no close on/before it after a
      // deliberate hole (simulate a missing middle by returning null on 01-02).
      priceAt: (_k, day) => (day === '2026-01-02' ? null : D(100)),
    });
    expect(res.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-03']);
  });

  it('gaps every day from a contribution whose own-date FX is missing (sticky)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      baseCurrency: 'USD',
      positions: [POS('A', 'AAA', 'STOCK', 'EUR')],
      events: buy('A', '2026-01-02T10:00:00Z', 10, 100, 'EUR'),
      priceAt: (_k, day) => (day >= '2026-01-02' ? D(100) : null),
      // EUR rate never available → the EUR contribution cannot be based.
      fxUsdAt: () => null,
    });
    // 01-01 is empty (no contrib yet) → real 0. 01-02 onward: contribBroken.
    expect(res.map((p) => p.date)).toEqual(['2026-01-01']);
    expect(res[0].nav.toString()).toBe('0');
  });

  it('a position closed before the window is a harmless constant pnl offset', () => {
    const res = run({
      fromDate: '2026-02-01',
      toDate: '2026-02-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000
        ...sell('A', '2026-01-10T10:00:00Z', 10, 130), // proceeds 1300
      ],
      priceAt: () => D(130),
    });
    // In-window: qty 0 → nav 0; contrib 1000 − 1300 = −300 → pnl 300 constant.
    // (The constant offset cancels in the chart's Δpnl chaining + windowPnl.)
    expect(res[0].nav.toString()).toBe('0');
    expect(res[0].pnl.toString()).toBe('300');
    expect(res[1].pnl.toString()).toBe('300');
  });

  it('mixes a still-held position with one closed mid-window (no survivorship bias)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [POS('A', 'AAA'), POS('B', 'BBB')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // A held throughout
        ...buy('B', '2026-01-01T11:00:00Z', 5, 200), // B closed mid-window
        ...sell('B', '2026-01-03T10:00:00Z', 5, 220),
      ],
      priceAt: (key, day) =>
        key === 'AAA'
          ? day >= '2026-01-02'
            ? D(110)
            : D(100)
          : day >= '2026-01-02'
            ? D(220)
            : D(200),
    });
    // 01-01: A 1000 + B 1000 = 2000; contrib 2000 → pnl 0.
    expect(res[0].nav.toString()).toBe('2000');
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02: A 1100 + B 1100 = 2200; contrib 2000 → pnl 200.
    expect(res[1].nav.toString()).toBe('2200');
    expect(res[1].pnl.toString()).toBe('200');
    // 01-03: B sold (proceeds 1100 leave). nav = A only 1100; contrib 2000 −
    // 1100 = 900 → pnl 200 (A's +100 unrealised + B's +100 realised both kept).
    expect(res[2].nav.toString()).toBe('1100');
    expect(res[2].pnl.toString()).toBe('200');
    // 01-04: A only, unchanged.
    expect(res[3].nav.toString()).toBe('1100');
    expect(res[3].pnl.toString()).toBe('200');
  });

  it('charts a SHORT basket: nav = |exposure|, pnl gains as price falls', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA')],
      // Short-open 10 @ 100 (qty −10, proceeds 1000 → contrib −1000).
      events: sell('A', '2026-01-01T10:00:00Z', 10, 100),
      priceAt: (_k, day) => (day >= '2026-01-02' ? D(80) : D(100)),
    });
    // 01-01: signed −1000, gross 1000; contrib −1000 → pnl 0; nav (gross) 1000.
    expect(res[0].nav.toString()).toBe('1000');
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02: price 80 → signed −800, gross 800; pnl −800 − (−1000) = 200 (the
    // short PROFITS as price falls); nav 800. A negative net value would have
    // inverted this sign — gross exposure as nav keeps it correct.
    expect(res[1].nav.toString()).toBe('800');
    expect(res[1].pnl.toString()).toBe('200');
  });

  it('a journaled dividend lifts pnl by div/prevExposure that day, nav untouched', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000
        income('2026-01-03T10:00:00Z', 50), // $50 dividend mid-window
      ],
      // Flat price 100 throughout → all pnl movement is the dividend.
      priceAt: () => D(100),
    });
    // nav is gross exposure (10×100) every day — a dividend pays OUT of the
    // basket, so it never changes the denominator.
    expect(res.map((p) => p.nav.toString())).toEqual([
      '1000',
      '1000',
      '1000',
      '1000',
    ]);
    // pnl: 0 until the dividend, then +50 (= signedValue 1000 + income 50 −
    // contrib 1000), held thereafter.
    expect(res.map((p) => p.pnl.toString())).toEqual(['0', '0', '50', '50']);
    // The chained TWRR step on the dividend day is 1 + Δpnl/prevNav =
    // 1 + 50/1000 = +5% = dividend ÷ prior gross exposure → TOTAL return.
  });

  it('converts a non-base dividend at its own-date FX (into pnl, not nav)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      baseCurrency: 'USD',
      positions: [POS('A', 'AAA', 'STOCK', 'EUR')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100, 'EUR'), // contrib 1000 EUR
        income('2026-01-02T10:00:00Z', 100, 'EUR'), // 100 EUR dividend
      ],
      priceAt: () => D(100), // 100 EUR/share
      fxUsdAt: (currency) => (currency === 'EUR' ? D(2) : null), // 2 EUR per USD
    });
    // value 1000 EUR → 500 USD; contrib 1000 EUR → 500 USD.
    // 01-01: nav 500, pnl 0.
    expect(res[0].nav.toString()).toBe('500');
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02: dividend 100 EUR → 50 USD added to pnl, nav (gross) stays 500.
    expect(res[1].nav.toString()).toBe('500');
    expect(res[1].pnl.toString()).toBe('50');
  });

  it('gaps every day from an income whose own-date FX is missing (sticky)', () => {
    // Directly exercises the income-FX-gap path: a USD position (value needs no
    // FX) plus an income in EUR whose rate is never available. In the live
    // pipeline an income's currency is the position's currency, but the pure
    // calculator must still refuse to fabricate a pnl when an income cannot be
    // based.
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      baseCurrency: 'USD',
      positions: [POS('A', 'AAA', 'STOCK', 'USD')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // USD, no FX needed
        income('2026-01-02T10:00:00Z', 50, 'EUR'), // EUR income, no rate
      ],
      priceAt: () => D(100),
      fxUsdAt: () => null, // EUR rate never available
    });
    // 01-01 is fine (no income yet) → real 0 pnl. 01-02 onward: incomeBroken.
    expect(res.map((p) => p.date)).toEqual(['2026-01-01']);
    expect(res[0].nav.toString()).toBe('1000');
    expect(res[0].pnl.toString()).toBe('0');
  });

  it('a dividend dated before the window is a constant pnl offset (cancels in rebasing)', () => {
    const res = run({
      fromDate: '2026-02-01',
      toDate: '2026-02-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000, pre-window
        income('2026-01-15T10:00:00Z', 30), // pre-window dividend
      ],
      priceAt: () => D(100),
    });
    // value 1000, contrib 1000, income 30 (carried in on the first day) → pnl 30
    // constant across the window. A constant offset cancels in the chart's
    // windowPnl rebasing, so a pre-window dividend never lifts the in-window
    // return — it only shifts the absolute pnl level.
    expect(res[0].nav.toString()).toBe('1000');
    expect(res[0].pnl.toString()).toBe('30');
    expect(res[1].pnl.toString()).toBe('30');
  });

  it('accumulates multiple dividends across the window', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // cost 1000
        income('2026-01-02T10:00:00Z', 20),
        income('2026-01-03T10:00:00Z', 30),
      ],
      priceAt: () => D(100),
    });
    // pnl: 0, then +20, then +20+30 = 50, held. nav never moves with income.
    expect(res.map((p) => p.pnl.toString())).toEqual(['0', '20', '50', '50']);
    expect(res.map((p) => p.nav.toString())).toEqual([
      '1000',
      '1000',
      '1000',
      '1000',
    ]);
  });

  it('a mixed long+short basket uses gross exposure (long+short notional) as nav', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA'), POS('B', 'BBB')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100), // long, contrib +1000
        ...sell('B', '2026-01-01T11:00:00Z', 5, 200), // short-open, contrib −1000
      ],
      priceAt: (key) => (key === 'AAA' ? D(110) : D(180)), // A +10%, B short +10%
    });
    // A signed +1100, B signed −900 → signedValue 200; gross 1100+900 = 2000.
    // net contrib 1000 + (−1000) = 0 → pnl 200; nav (gross) 2000.
    expect(res[0].nav.toString()).toBe('2000');
    expect(res[0].pnl.toString()).toBe('200');
  });
});

describe('sweepBasketSeries — openedExposureToDate', () => {
  const opened = (res: ReturnType<typeof sweepBasketSeries>) =>
    res.map((p) => p.openedExposureToDate.toString());

  it('is 0 before any trade, then adds the buy value on the buy day', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA')],
      events: buy('A', '2026-01-02T10:00:00Z', 10, 100),
      priceAt: (_k, day) => (day >= '2026-01-02' ? D(110) : null),
    });
    // The buy is valued at its TRADE price (10 × 100), not the close (110).
    expect(opened(res)).toEqual(['0', '1000', '1000']);
  });

  it('a sell that only reduces adds nothing; a later re-buy adds its whole size', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        ...sell('A', '2026-01-02T10:00:00Z', 4, 120),
        // 6 → 12: re-buying the 4 sold is growth too — every share bought
        // back after a sell is new money entering the basket.
        ...buy('A', '2026-01-03T10:00:00Z', 6, 130),
      ],
      priceAt: () => D(100),
    });
    expect(opened(res)).toEqual(['1000', '1000', '1780']);
  });

  it('a same-day round trip from empty still counts the opened value (nav ends 0)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-02T09:00:00Z', 10, 100),
        ...sell('A', '2026-01-02T15:00:00Z', 10, 105),
      ],
      priceAt: () => D(100),
    });
    expect(res[1].nav.toString()).toBe('0');
    expect(res[1].pnl.toString()).toBe('50');
    expect(opened(res)).toEqual(['0', '1000']);
  });

  it('a rotation day (sell A, buy B) counts only the buy', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA'), POS('B', 'BBB')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        ...sell('A', '2026-01-02T10:00:00Z', 10, 100),
        ...buy('B', '2026-01-02T11:00:00Z', 20, 50),
      ],
      priceAt: () => D(100),
    });
    expect(opened(res)).toEqual(['1000', '2000']);
  });

  it('counts a short open and only the new side of a flip', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...sell('A', '2026-01-01T10:00:00Z', 10, 100),
        // −10 → +5: the cover opens nothing, the new 5-share long opens 5 × 90.
        ...buy('A', '2026-01-02T10:00:00Z', 15, 90),
      ],
      priceAt: () => D(100),
    });
    expect(opened(res)).toEqual(['1000', '1450']);
  });

  it('compares a same-day flip in split-adjusted units (split applies first)', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        // 2:1 split → 20 shares; then sell 25 post-split @ 50 → −5 short.
        {
          kind: 'SPLIT',
          date: '2026-01-02T00:00:00Z',
          priceKey: 'AAA',
          ratio: D(2),
        },
        ...sell('A', '2026-01-02T10:00:00Z', 25, 50),
      ],
      priceAt: () => D(50),
    });
    // 1000 (pre-window buy) + 5 × 50 (the new short side).
    expect(opened(res)).toEqual(['1250']);
  });

  it('includes trades before the window (a constant offset the client difference cancels)', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2025-12-01T10:00:00Z', 10, 100),
        ...buy('A', '2026-01-03T10:00:00Z', 1, 100),
      ],
      priceAt: () => D(100),
    });
    expect(opened(res)).toEqual(['1000', '1100']);
  });

  it('values a CRYPTO trade in the position currency at the trade date FX', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      baseCurrency: 'USD',
      // A crypto position journaled in EUR (its close is USD).
      positions: [POS('A', 'btc-id', 'CRYPTO', 'EUR')],
      events: buy('A', '2026-01-02T10:00:00Z', 2, 1000, 'EUR'),
      priceAt: () => D(1100),
      // 0.5 EUR per USD → 2000 EUR = 4000 USD.
      fxUsdAt: (c) => (c === 'EUR' ? D('0.5') : c === 'USD' ? D(1) : null),
    });
    expect(opened(res)).toEqual(['4000']);
  });

  it('keeps the running total across a gap day the sweep omits', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      positions: [POS('A', 'AAA'), POS('B', 'BBB')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        ...buy('B', '2026-01-02T10:00:00Z', 5, 100),
      ],
      // B has no close on 01-02 → that day is a gap; its buy still counts later.
      priceAt: (k, day) =>
        k === 'BBB' && day === '2026-01-02' ? null : D(100),
    });
    expect(res.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-03']);
    expect(opened(res)).toEqual(['1000', '1500']);
  });

  it('gaps every day from a trade whose own-date FX is missing (sticky)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA', 'STOCK', 'JPY')],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T10:00:00Z',
          createdAt: '2026-01-01T10:00:00Z',
          positionId: 'A',
          qtyDelta: D(1),
          price: D(100),
          currency: 'JPY',
        },
      ],
      priceAt: () => D(100),
      fxUsdAt: (c, day) =>
        c === 'USD' ? D(1) : day >= '2026-01-02' ? D(150) : null,
    });
    expect(res).toEqual([]);
  });

  it('orders same-day trades by trade time, not by when they were journaled', () => {
    // Long 10; on 01-02 SELL 20 @100 at 10:00, then BUY 20 @110 at 15:00. The
    // BUY was journaled FIRST (earlier createdAt), which must not matter.
    const sellEvents = sell('A', '2026-01-02T10:00:00Z', 20, 100).map((e) =>
      e.kind === 'POSQTY' ? { ...e, createdAt: '2026-01-05T00:00:00Z' } : e,
    );
    const buyEvents = buy('A', '2026-01-02T15:00:00Z', 20, 110).map((e) =>
      e.kind === 'POSQTY' ? { ...e, createdAt: '2026-01-03T00:00:00Z' } : e,
    );
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      positions: [POS('A', 'AAA')],
      events: [
        ...buy('A', '2026-01-01T10:00:00Z', 10, 100),
        ...buyEvents,
        ...sellEvents,
      ],
      priceAt: () => D(100),
    });
    // Trade-time order: 10 → −10 (opens a 10 short @100) → +10 (opens a 10
    // long @110): 1000 + 1000 + 1100. Journal order would give 1000 + 2200.
    expect(opened(res)).toEqual(['3100']);
  });
});
