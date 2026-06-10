import { Test, TestingModule } from '@nestjs/testing';
import { NavFactEvictionListener } from './nav-fact-eviction.listener';
import { PrismaService } from '../prisma/prisma.service';

// The real `evictNavSnapshotsFrom` runs against this mock tx (same pattern as
// the P4b service specs): lock + watermark-lower arrive via `$executeRaw`,
// the row eviction via `navSnapshot.deleteMany`.
const tx = {
  navSnapshot: { deleteMany: jest.fn() },
  $executeRaw: jest.fn(),
};

const mockPrisma = {
  position: { findMany: jest.fn() },
  portfolio: { findMany: jest.fn() },
  cashflow: { findMany: jest.fn() },
  fXConversion: { findMany: jest.fn() },
  ...tx,
  $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  ),
};

type DeleteManyCall = [{ where: { portfolioId: string; date: { gte: Date } } }];

function evictions(): Array<{ portfolioId: string; gte: Date }> {
  return (tx.navSnapshot.deleteMany.mock.calls as DeleteManyCall[]).map(
    (c) => ({ portfolioId: c[0].where.portfolioId, gte: c[0].where.date.gte }),
  );
}

describe('NavFactEvictionListener', () => {
  let listener: NavFactEvictionListener;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.portfolio.findMany.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockPrisma.fXConversion.findMany.mockResolvedValue([]);
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        NavFactEvictionListener,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    listener = moduleRef.get(NavFactEvictionListener);
  });

  describe('close.ingested', () => {
    it('evicts holder portfolios from the earliest ingested bar date', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { portfolioId: 'pf-1' },
        { portfolioId: 'pf-2' },
      ]);

      await listener.onCloseIngested({
        ticker: 'AAPL',
        currency: 'USD',
        earliestDay: '2026-05-28',
      });

      expect(evictions()).toEqual([
        { portfolioId: 'pf-1', gte: new Date('2026-05-28T00:00:00.000Z') },
        { portfolioId: 'pf-2', gte: new Date('2026-05-28T00:00:00.000Z') },
      ]);
      // One $transaction per portfolio — each evict takes its own advisory lock.
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('matches canonicalSymbol OR legacy null+ticker, WITHOUT an open-quantity filter', async () => {
      await listener.onCloseIngested({
        ticker: 'AAPL',
        currency: 'USD',
        earliestDay: '2026-05-28',
      });

      const calls = mockPrisma.position.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(calls[0][0].where).toEqual({
        assetType: 'STOCK',
        deletedAt: null,
        OR: [
          { canonicalSymbol: 'AAPL' },
          { canonicalSymbol: null, ticker: 'AAPL' },
        ],
      });
      // Deliberately NO currentQuantity filter: a now-flat position's past
      // holding days are re-valued by a late close all the same.
      expect(calls[0][0].where).not.toHaveProperty('currentQuantity');
    });

    it('no holders → no eviction transaction', async () => {
      await listener.onCloseIngested({
        ticker: 'ZZZZ',
        currency: 'USD',
        earliestDay: '2026-05-28',
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('split.ingested', () => {
    it('evicts holder portfolios from the earliest ex-date', async () => {
      mockPrisma.position.findMany.mockResolvedValue([{ portfolioId: 'pf-1' }]);

      await listener.onSplitIngested({
        ticker: 'NVDA',
        earliestExDate: '2024-06-10',
      });

      expect(evictions()).toEqual([
        { portfolioId: 'pf-1', gte: new Date('2024-06-10T00:00:00.000Z') },
      ]);
    });
  });

  describe('crypto.ingested', () => {
    it('evicts portfolios holding the cryptoAssetId from the earliest day', async () => {
      mockPrisma.position.findMany.mockResolvedValue([{ portfolioId: 'pf-9' }]);

      await listener.onCryptoIngested({
        cryptoAssetId: 'btc-id',
        earliestDay: '2026-06-01',
      });

      const calls = mockPrisma.position.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(calls[0][0].where).toEqual({
        assetType: 'CRYPTO',
        deletedAt: null,
        cryptoAssetId: 'btc-id',
      });
      expect(evictions()).toEqual([
        { portfolioId: 'pf-9', gte: new Date('2026-06-01T00:00:00.000Z') },
      ]);
    });
  });

  describe('fx.ingested (broad reverse-map)', () => {
    it('unions base-currency, position, cashflow and fx-conversion matches, deduplicated', async () => {
      mockPrisma.portfolio.findMany.mockResolvedValue([{ id: 'pf-base' }]);
      mockPrisma.position.findMany.mockResolvedValue([
        { portfolioId: 'pf-pos' },
        { portfolioId: 'pf-base' }, // duplicate across sources
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        { portfolioId: 'pf-cf' },
      ]);
      mockPrisma.fXConversion.findMany.mockResolvedValue([
        { portfolioId: 'pf-fx' },
      ]);

      await listener.onFxIngested({ quote: 'EUR', earliestDay: '2026-05-30' });

      const got = evictions();
      expect(new Set(got.map((e) => e.portfolioId))).toEqual(
        new Set(['pf-base', 'pf-pos', 'pf-cf', 'pf-fx']),
      );
      expect(got).toHaveLength(4); // pf-base evicted once, not twice
      for (const e of got) {
        expect(e.gte).toEqual(new Date('2026-05-30T00:00:00.000Z'));
      }
    });

    it('matches an FX conversion on ANY of its three currency fields and filters soft-deleted rows', async () => {
      await listener.onFxIngested({ quote: 'EUR', earliestDay: '2026-05-30' });

      const fxCalls = mockPrisma.fXConversion.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      // transactionCostCurrency is a cash delta in its OWN currency (may
      // differ from both legs) — the sweep depends on its FX history too, so
      // omitting it here would silently never evict cost-leg-only portfolios.
      expect(fxCalls[0][0].where).toEqual({
        deletedAt: null,
        OR: [
          { fromCurrency: 'EUR' },
          { toCurrency: 'EUR' },
          { transactionCostCurrency: 'EUR' },
        ],
      });
      const posCalls = mockPrisma.position.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(posCalls[0][0].where).toEqual({
        deletedAt: null,
        currency: 'EUR',
      });
    });
  });

  describe('error containment (the emitter never awaits @OnEvent)', () => {
    it('one portfolio failing does not block the others', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { portfolioId: 'pf-1' },
        { portfolioId: 'pf-2' },
      ]);
      mockPrisma.$transaction
        .mockRejectedValueOnce(new Error('evict boom'))
        .mockImplementationOnce(
          async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
        );

      await expect(
        listener.onCloseIngested({
          ticker: 'AAPL',
          currency: 'USD',
          earliestDay: '2026-05-28',
        }),
      ).resolves.toBeUndefined();
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
      expect(evictions()).toEqual([
        { portfolioId: 'pf-2', gte: new Date('2026-05-28T00:00:00.000Z') },
      ]);
    });

    it('swallows a reverse-map query failure (must resolve, never reject)', async () => {
      mockPrisma.position.findMany.mockRejectedValue(new Error('db down'));

      await expect(
        listener.onCryptoIngested({
          cryptoAssetId: 'btc-id',
          earliestDay: '2026-06-01',
        }),
      ).resolves.toBeUndefined();
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
  });
});
