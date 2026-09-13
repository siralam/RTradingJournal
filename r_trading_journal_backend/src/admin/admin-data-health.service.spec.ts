import { Prisma } from '@prisma/client';
import { AdminDataHealthService } from './admin-data-health.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('AdminDataHealthService', () => {
  const queryRaw = jest.fn();
  const service = new AdminDataHealthService({
    $queryRaw: queryRaw,
  } as unknown as PrismaService);

  /** Saturday 2026-09-12 — rows dated before 2026-09-05 are problems. */
  const NOW = new Date('2026-09-12T10:00:00.000Z');

  /** Answer the three queries: the page, the total, the position counts. */
  const answer = (
    rows: Array<Record<string, unknown>>,
    total: bigint = BigInt(rows.length),
    counts: Array<{ key: string; count: number }> = [],
  ) =>
    queryRaw.mockImplementation((q: unknown) => {
      const sql = JSON.stringify(q);
      if (sql.includes('COUNT(*)::bigint')) {
        return Promise.resolve([{ count: total }]);
      }
      if (sql.includes('GROUP BY')) return Promise.resolve(counts);
      return Promise.resolve(rows);
    });

  beforeEach(() => queryRaw.mockReset());

  it('lists a waiting close with raw domain values, never display strings', async () => {
    answer(
      [
        {
          ticker: '2828.HK',
          date: new Date('2026-09-01T00:00:00.000Z'),
          close: new Prisma.Decimal('85.180000000000000000000000000000'),
          currency: 'HKD',
        },
      ],
      1n,
      [{ key: '2828.HK', count: 2 }],
    );

    const res = await service.getUnreconciledCloses(
      { page: 1, pageSize: 50 },
      NOW,
    );

    expect(res.thresholdDays).toBe(7);
    expect(res.data).toEqual([
      {
        ticker: '2828.HK',
        date: '2026-09-01',
        close: '85.18',
        currency: 'HKD',
        positionCount: 2,
        isBenchmark: false,
      },
    ]);
  });

  it('uses the SAME 7-day cutoff as the sweep’s log alarm', async () => {
    answer([]);

    await service.getUnreconciledCloses({ page: 1, pageSize: 50 }, NOW);

    const sql = (queryRaw.mock.calls as unknown[][]).map((c) =>
      JSON.stringify(c),
    );
    expect(sql).toHaveLength(2);
    for (const q of sql) expect(q).toContain('2026-09-05');
  });

  it('keeps a genuine zero position count and flags benchmarks nobody holds', async () => {
    answer([
      {
        ticker: 'SPMO',
        date: new Date('2026-09-01T00:00:00.000Z'),
        close: new Prisma.Decimal('147.53'),
        currency: 'USD',
      },
    ]);

    const res = await service.getUnreconciledCloses(
      { page: 1, pageSize: 50 },
      NOW,
    );

    expect(res.data[0].positionCount).toBe(0);
    expect(res.data[0].isBenchmark).toBe(true);
  });

  it('counts positions for the whole page in one query, not one per row', async () => {
    const row = (ticker: string) => ({
      ticker,
      date: new Date('2026-09-01T00:00:00.000Z'),
      close: new Prisma.Decimal('1'),
      currency: 'USD',
    });
    answer([row('AAA'), row('BBB'), row('CCC')], 3n, [
      { key: 'AAA', count: 1 },
      { key: 'CCC', count: 4 },
    ]);

    const res = await service.getUnreconciledCloses(
      { page: 1, pageSize: 50 },
      NOW,
    );

    const groupQueries = (queryRaw.mock.calls as unknown[][]).filter((c) =>
      JSON.stringify(c).includes('GROUP BY'),
    );
    expect(groupQueries).toHaveLength(1);
    expect(res.data.map((d) => d.positionCount)).toEqual([1, 0, 4]);
  });

  it('reports the exact total and pages from it', async () => {
    answer([], 120n);

    const res = await service.getUnreconciledCloses(
      { page: 3, pageSize: 50 },
      NOW,
    );

    expect(res.pagination).toEqual({
      page: 3,
      pageSize: 50,
      totalItems: 120,
      totalPages: 3,
    });
    // Page 3 of 50 skips the first 100 rows.
    expect(JSON.stringify(queryRaw.mock.calls)).toContain('100');
  });

  it('reports one empty page, not zero pages, when nothing is waiting', async () => {
    answer([], 0n);

    const res = await service.getUnreconciledCloses(
      { page: 1, pageSize: 50 },
      NOW,
    );

    expect(res.data).toEqual([]);
    expect(res.pagination.totalPages).toBe(1);
  });
});
