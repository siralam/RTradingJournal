import { Decimal } from './decimal';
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
    },
    { kind: 'CONTRIB', date, currency, amount: D(-qty * price) },
  ];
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
