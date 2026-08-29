import { Prisma } from '@prisma/client';
import { BenchmarkPriceService } from './benchmark-price.service';
import { HistoricalPriceCache } from '../historical-data/historical-price-cache.service';
import {
  createNearestPriorQueryRaw,
  queriedTable,
} from '../../test/support/nearest-prior-query.mock';

const D = (v: string | number) => new Prisma.Decimal(v);

const BTC_ASSET_ID = 'asset-btc-uuid';

/**
 * Mirror MarketDataService.getLiveBenchmarkPricesByKey: a `{ key: price }` map
 * (keyed by the resolved live key — stock → ticker, crypto → cryptoAssetId)
 * becomes a `Map<key, Decimal>`.
 */
function liveMap(prices: Record<string, number>): Map<string, Prisma.Decimal> {
  return new Map(
    Object.entries(prices).map(([k, price]) => [k, new Prisma.Decimal(price)]),
  );
}

function makeService(
  opts: {
    cryptoAssets?: Array<{ id: string; symbol: string }>;
    stockRows?: Array<{ ticker: string; date: Date; close: Prisma.Decimal }>;
    cryptoRows?: Array<{
      cryptoAssetId: string;
      date: Date;
      priceUsd: Prisma.Decimal;
    }>;
    splits?: Array<{ ticker: string; exDate: Date; ratio: Prisma.Decimal }>;
    dividends?: Array<{ ticker: string; exDate: Date; amount: Prisma.Decimal }>;
    live?: Record<string, number>;
  } = {},
) {
  const prisma = {
    // No `fallback` configured on purpose: this service should issue ONLY the
    // two history lookups, so any other raw query must fail loudly rather than
    // come back as a silent empty result.
    $queryRaw: createNearestPriorQueryRaw({
      stockRows: opts.stockRows,
      cryptoRows: opts.cryptoRows,
    }),
    cryptoAsset: {
      findMany: jest.fn().mockResolvedValue(opts.cryptoAssets ?? []),
    },
    stockSplitHistory: {
      findMany: jest.fn().mockResolvedValue(opts.splits ?? []),
    },
    dividendHistory: {
      findMany: jest.fn().mockResolvedValue(opts.dividends ?? []),
    },
  };
  const redis = {
    mget: jest.fn((keys: string[]) => Promise.resolve(keys.map(() => null))),
    set: jest.fn().mockResolvedValue(undefined),
  };
  const marketData = {
    getLiveBenchmarkPricesByKey: jest
      .fn()
      .mockResolvedValue(liveMap(opts.live ?? {})),
  };
  const historicalCache = new HistoricalPriceCache(
    prisma as unknown as ConstructorParameters<typeof HistoricalPriceCache>[0],
    redis as unknown as ConstructorParameters<typeof HistoricalPriceCache>[1],
  );
  const service = new BenchmarkPriceService(
    prisma as unknown as ConstructorParameters<typeof BenchmarkPriceService>[0],
    historicalCache,
    marketData as unknown as ConstructorParameters<
      typeof BenchmarkPriceService
    >[2],
  );
  return { prisma, redis, marketData, service };
}

describe('BenchmarkPriceService', () => {
  it('returns null prices for positions with no benchmark and runs no live/DB calls', async () => {
    const { prisma, marketData, service } = makeService();
    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'p1',
          benchmark: null,
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-03-01T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: true },
    );
    expect(result.get('p1')).toEqual({ atEntry: null, atWindowEnd: null });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(marketData.getLiveBenchmarkPricesByKey).not.toHaveBeenCalled();
  });

  it('closed path: atEntry + atWindowEnd both from nearest-prior historical close', async () => {
    const { marketData, service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('490'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-03T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('470');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('490');
    // Closed path never reads live prices.
    expect(marketData.getLiveBenchmarkPricesByKey).not.toHaveBeenCalled();
  });

  it('open path: prefers the live price for the window-end', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
      ],
      live: { SPY: 512 },
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('o1')?.atEntry?.toString()).toBe('470');
    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('512');
  });

  it('open path: falls back to the historical close when the live price is missing', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date(`${today}T00:00:00.000Z`),
          close: D('488'),
        },
      ],
      live: {}, // no SPY live price
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('488');
  });

  it('split-adjusts the raw entry close onto the window-end basis (forward split)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('120'),
        },
      ],
      splits: [
        // 4-for-1 split with ex-date inside (entry, windowEnd].
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // raw 480 ÷ 4 = 120 → identical basis to the post-split 120 close (0% return).
    expect(result.get('c1')?.atEntry?.toString()).toBe('120');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('120');
  });

  it('does not apply a split whose ex-date is outside the (entry, windowEnd] window', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('490'),
        },
      ],
      splits: [
        // Ex-date BEFORE entry → already reflected in the entry close, no adjust.
        {
          ticker: 'SPY',
          exDate: new Date('2025-12-01T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('480');
  });

  it('applies a reverse split (ratio < 1) by dividing the entry close up', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('10'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        // 1-for-10 reverse split → ratio 0.1; raw 10 ÷ 0.1 = 100 (post-split basis).
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('0.1'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('compounds multiple splits inside the window (cumulative product)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('600'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        // 2-for-1 then 3-for-1 → cumulative 6×; raw 600 ÷ 6 = 100.
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('2'),
        },
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-01T00:00:00.000Z'),
          ratio: D('3'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('excludes a split whose ex-date equals the entry day but includes one equal to the window-end day', async () => {
    // entryDay split (== entry) → already in the entry close, excluded.
    // windowEndDay split (== end) → the window-end close is post-split, included.
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('400'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-01-02T00:00:00.000Z'), // == entryDay → exclude
          ratio: D('5'),
        },
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-20T00:00:00.000Z'), // == windowEndDay → include
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // Only the window-end split applies: raw 400 ÷ 4 = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('open path: split-adjusts the entry close even when the window-end uses the historical live-miss fallback', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date(`${today}T00:00:00.000Z`),
          close: D('120'),
        },
      ],
      // Split with ex-date between entry and today; live SPY price absent →
      // window-end falls back to the historical 120 close.
      splits: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
      live: {},
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    // raw 480 ÷ 4 = 120 entry, fallback window-end 120 → 0% (matched basis).
    expect(result.get('o1')?.atEntry?.toString()).toBe('120');
    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('120');
  });

  // ─── total return: dividend reinvestment (ADR-47) ──────────────────────────

  it('total return: an in-window dividend lifts the benchmark return (atEntry divided by the TR factor)', async () => {
    const { service } = makeService({
      stockRows: [
        // raw entry close
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'),
        },
        // prior close for the dividend (prevDay of the ex-date)
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('100'),
        },
        // window-end close
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      dividends: [
        // ex-date inside (entry, windowEnd]; prior close = 100 → factor 1.05.
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-03T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // raw 105 ÷ 1.05 (= 1 + 5/100) = 100. Return = (110−100)/100 = 10% total
    // return, vs (110−105)/105 = 4.76% price-only.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('110');
  });

  it('total return: a dividend whose ex-date equals the entry day is excluded (baseline)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      dividends: [
        // ex-date == entry day → part of the entry baseline, not reinvested.
        {
          ticker: 'SPY',
          exDate: new Date('2026-01-02T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // No dividend applied → atEntry stays the raw close.
    expect(result.get('c1')?.atEntry?.toString()).toBe('105');
  });

  it('total return: compounds multiple in-window dividends (cumulative product)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('110.25'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-04-02T00:00:00.000Z'),
          close: D('120'),
        },
      ],
      dividends: [
        // two dividends, each prior close 100, amount 5 → 1.05 × 1.05 = 1.1025.
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-03T00:00:00.000Z'),
          amount: D('5'),
        },
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-03T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-04-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // raw 110.25 ÷ 1.1025 = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('total return: split and dividend adjustments compose into atEntry', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('420'),
        },
        // dividend prior close (post-split basis)
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-04-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      splits: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
      dividends: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-03T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-04-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // raw 420 ÷ 4 (split) ÷ 1.05 (dividend) = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('110');
  });

  it('open path: total return applies with the live window-end price', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      dividends: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-03T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
      live: { SPY: 110 },
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    // raw 105 ÷ 1.05 = 100 entry; live 110 window-end → 10% total return.
    expect(result.get('o1')?.atEntry?.toString()).toBe('100');
    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('110');
  });

  it('total return: includes a dividend whose ex-date equals the window-end day', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'),
        },
        // prior close = prevDay(windowEnd ex-date)
        {
          ticker: 'SPY',
          date: new Date('2026-03-01T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      dividends: [
        // ex-date == window-end day (inclusive upper bound).
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-02T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // prior close 100 → factor 1.05; raw 105 ÷ 1.05 = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('110');
  });

  it('total return: excludes a dividend whose ex-date is after the window end', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      dividends: [
        // ex-date AFTER the window end → must not leak into the factor.
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-02T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('total return: reinvests at the carry-forward prior close when prevDay is a non-trading day', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'),
        },
        // No row on prevDay(ex)=2026-02-08; nearest-prior is 2026-02-06.
        {
          ticker: 'SPY',
          date: new Date('2026-02-06T00:00:00.000Z'),
          close: D('100'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('110'),
        },
      ],
      dividends: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-09T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // carry-forward prior close 100 → factor 1.05; raw 105 ÷ 1.05 = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('total return: keeps per-position dividend windows isolated for the same benchmark', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('105'), // p1 entry (raw)
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-02T00:00:00.000Z'),
          close: D('100'), // dividend prior close
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-15T00:00:00.000Z'),
          close: D('102'), // p2 entry (raw) — AFTER the dividend ex-date
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-02T00:00:00.000Z'),
          close: D('110'), // shared window end
        },
      ],
      dividends: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-03T00:00:00.000Z'),
          amount: D('5'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'p1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-02T00:00:00.000Z',
        },
        {
          id: 'p2',
          benchmark: 'SPY',
          entryDate: '2026-02-15T00:00:00.000Z',
          windowEndDate: '2026-03-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // p1's window contains the dividend → 105 ÷ 1.05 = 100.
    expect(result.get('p1')?.atEntry?.toString()).toBe('100');
    // p2 entered AFTER the ex-date → dividend excluded → raw 102 unchanged.
    expect(result.get('p2')?.atEntry?.toString()).toBe('102');
  });

  it('resolves a crypto benchmark by symbol and never split-adjusts it', async () => {
    const { prisma, service } = makeService({
      cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
      cryptoRows: [
        {
          cryptoAssetId: BTC_ASSET_ID,
          date: new Date('2026-01-01T00:00:00.000Z'),
          priceUsd: D('60000'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'b1',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-01T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('b1')?.atEntry?.toString()).toBe('60000');
    // Crypto never queries stock splits / dividends / stock history.
    expect(prisma.stockSplitHistory.findMany).not.toHaveBeenCalled();
    expect(prisma.dividendHistory.findMany).not.toHaveBeenCalled();
    const rawCalls = prisma.$queryRaw.mock.calls as unknown[][];
    // Guard the loop below against passing vacuously: the crypto lookup MUST
    // have been issued, it just must not have gone to the stock table.
    expect(rawCalls).not.toHaveLength(0);
    for (const call of rawCalls) {
      expect(queriedTable(call, 'stock_price_history')).toBe(false);
    }
  });

  it('returns null prices for a crypto benchmark with no CryptoAsset row yet (fresh DB)', async () => {
    const { prisma, service } = makeService({ cryptoAssets: [] });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'b1',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('b1')).toEqual({ atEntry: null, atWindowEnd: null });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns null atEntry when the entry day predates the benchmark series', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'ARKK',
          date: new Date('2024-01-02T00:00:00.000Z'),
          close: D('50'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'ARKK',
          entryDate: '2010-01-01T00:00:00.000Z',
          windowEndDate: '2024-01-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry).toBeNull();
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('50');
  });
});
