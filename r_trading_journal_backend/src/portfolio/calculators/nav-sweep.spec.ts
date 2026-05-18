import { Decimal } from './decimal';
import { sweepNavSeries, SweepEvent, SweepInputs } from './nav-sweep';

const D = (n: number | string) => new Decimal(n);

function run(partial: Partial<SweepInputs>): ReturnType<typeof sweepNavSeries> {
  return sweepNavSeries({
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

describe('sweepNavSeries', () => {
  it('returns empty when toDate precedes fromDate', () => {
    expect(run({ fromDate: '2026-02-01', toDate: '2026-01-01' })).toEqual([]);
  });

  it('forward-fills flat days and emits a real 0 for a genuinely empty day', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-04',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'AAA',
          assetType: 'STOCK',
          currency: 'USD',
        },
      ],
      events: [
        // Deposit + BUY happen on 01-02, so 01-01 is genuinely empty (real 0).
        {
          kind: 'CASH',
          date: '2026-01-02T00:00:00Z',
          currency: 'USD',
          delta: D(1000),
          external: 'IN',
        },
        {
          kind: 'POSQTY',
          date: '2026-01-02T10:00:00Z',
          createdAt: '2026-01-02T10:00:00Z',
          positionId: 'p1',
          qtyDelta: D(10),
        },
        {
          kind: 'CASH',
          date: '2026-01-02T10:00:00Z',
          currency: 'USD',
          delta: D(-1000),
          external: null,
        },
      ],
      // Close only exists on 01-02; 01-03 / 01-04 carry it forward.
      priceAt: (_k, day) => (day >= '2026-01-02' ? D(120) : null),
    });
    // 01-01 has no holding and no cash → a real 0, still emitted (not a gap).
    expect(res.map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
    ]);
    expect(res[0].nav.toString()).toBe('0');
    expect(res[0].pnl.toString()).toBe('0');
    // 01-02..04: 10 × 120 = 1200, cash 0, contrib 1000 → pnl 200.
    expect(res[1].nav.toString()).toBe('1200');
    expect(res[3].nav.toString()).toBe('1200');
    expect(res[3].pnl.toString()).toBe('200');
  });

  it('gaps (omits) a day where a held position has no price — never 0', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'AAA',
          assetType: 'STOCK',
          currency: 'USD',
        },
      ],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          positionId: 'p1',
          qtyDelta: D(10),
        },
      ],
      // No close until 01-03 → 01-01 and 01-02 are gapped (held, unknown).
      priceAt: (_k, day) => (day === '2026-01-03' ? D(50) : null),
    });
    expect(res.map((p) => p.date)).toEqual(['2026-01-03']);
    expect(res[0].nav.toString()).toBe('500');
  });

  it('applies a forward split to running quantity from the ex-date', () => {
    const events: SweepEvent[] = [
      {
        kind: 'POSQTY',
        date: '2026-01-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
        positionId: 'p1',
        qtyDelta: D(10),
      },
      {
        kind: 'SPLIT',
        date: '2026-01-03T00:00:00Z',
        priceKey: 'AAA',
        ratio: D(2),
      },
    ];
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-04',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'AAA',
          assetType: 'STOCK',
          currency: 'USD',
        },
      ],
      events,
      priceAt: () => D(50),
    });
    // 01-02: 10 × 50 = 500. 01-03 onward: split → 20 × 50 = 1000.
    expect(res[0].nav.toString()).toBe('500');
    expect(res[1].nav.toString()).toBe('1000');
    expect(res[2].nav.toString()).toBe('1000');
  });

  it('orders a same-day SPLIT before a same-day SELL (§6.1)', () => {
    const res = run({
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'AAA',
          assetType: 'STOCK',
          currency: 'USD',
        },
      ],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          positionId: 'p1',
          qtyDelta: D(10),
        },
        {
          kind: 'POSQTY',
          date: '2026-01-02T09:00:00Z',
          createdAt: '2026-01-02T09:00:00Z',
          positionId: 'p1',
          qtyDelta: D(-5),
        },
        {
          kind: 'SPLIT',
          date: '2026-01-02T00:00:00Z',
          priceKey: 'AAA',
          ratio: D(2),
        },
      ],
      priceAt: () => D(10),
    });
    // Split first: 10 → 20, then SELL 5 (post-split shares) → 15. 15 × 10 = 150.
    expect(res[0].nav.toString()).toBe('150');
  });

  it('converts a non-base currency holding via the USD pivot at each day', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-02',
      baseCurrency: 'USD',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'HK1',
          assetType: 'STOCK',
          currency: 'HKD',
        },
      ],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          positionId: 'p1',
          qtyDelta: D(100),
        },
      ],
      priceAt: () => D(10), // 100 × 10 = 1000 HKD
      // 1 USD = 8 HKD on d1, 1 USD = 10 HKD on d2.
      fxUsdAt: (_c, day) => (day === '2026-01-01' ? D(8) : D(10)),
    });
    // base USD = HKD / (HKD per USD): 1000/8 = 125 ; 1000/10 = 100.
    expect(res[0].nav.toString()).toBe('125');
    expect(res[1].nav.toString()).toBe('100');
  });

  it('values a CRYPTO position from its USD price', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-01',
      baseCurrency: 'USD',
      positions: [
        {
          positionId: 'c1',
          priceKey: 'btc-id',
          assetType: 'CRYPTO',
          currency: 'USD',
        },
      ],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          positionId: 'c1',
          qtyDelta: D('0.5'),
        },
      ],
      priceAt: () => D(60000),
    });
    expect(res[0].nav.toString()).toBe('30000');
  });

  it('gaps (omits) the day when a required FX rate is missing — never 0', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-01',
      baseCurrency: 'USD',
      positions: [
        {
          positionId: 'p1',
          priceKey: 'HK1',
          assetType: 'STOCK',
          currency: 'HKD',
        },
      ],
      events: [
        {
          kind: 'POSQTY',
          date: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          positionId: 'p1',
          qtyDelta: D(100),
        },
      ],
      priceAt: () => D(10),
      fxUsdAt: () => null, // HKD rate not yet backfilled → day unknown
    });
    expect(res).toEqual([]);
  });

  it('gaps every day from an unconvertible past contribution forward', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      baseCurrency: 'USD',
      positions: [],
      events: [
        // Deposit in HKD but no FX on its date → contribution baseline
        // unknown → pnl unknown from here on → those days gapped.
        {
          kind: 'CASH',
          date: '2026-01-02T00:00:00Z',
          currency: 'HKD',
          delta: D(800),
          external: 'IN',
        },
      ],
      fxUsdAt: () => null,
    });
    // 01-01 precedes the broken contribution → still a real 0.
    // 01-02, 01-03 are gapped (contribution unconvertible).
    expect(res.map((p) => p.date)).toEqual(['2026-01-01']);
    expect(res[0].nav.toString()).toBe('0');
  });

  it('tracks net contribution: deposit then withdrawal moves the pnl baseline', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      baseCurrency: 'USD',
      positions: [],
      events: [
        {
          kind: 'CASH',
          date: '2026-01-01T00:00:00Z',
          currency: 'USD',
          delta: D(1000),
          external: 'IN',
        },
        {
          kind: 'CASH',
          date: '2026-01-03T00:00:00Z',
          currency: 'USD',
          delta: D(-400),
          external: 'OUT',
        },
      ],
    });
    // nav = running cash. d1/d2: 1000, contrib 1000 → pnl 0.
    expect(res[0].nav.toString()).toBe('1000');
    expect(res[0].pnl.toString()).toBe('0');
    // d3: cash 600, contrib 1000−400=600 → pnl 0.
    expect(res[2].nav.toString()).toBe('600');
    expect(res[2].pnl.toString()).toBe('0');
  });

  it('excludes PROFIT/COST from the contribution baseline (internal NAV growth)', () => {
    const res = run({
      fromDate: '2026-01-01',
      toDate: '2026-01-01',
      baseCurrency: 'USD',
      events: [
        {
          kind: 'CASH',
          date: '2026-01-01T00:00:00Z',
          currency: 'USD',
          delta: D(1000),
          external: 'IN',
        },
        {
          kind: 'CASH',
          date: '2026-01-01T00:00:00Z',
          currency: 'USD',
          delta: D(50),
          external: null,
        }, // PROFIT
      ],
    });
    // nav 1050, contrib only the 1000 deposit → pnl 50.
    expect(res[0].nav.toString()).toBe('1050');
    expect(res[0].pnl.toString()).toBe('50');
  });
});
