import { Prisma } from '@prisma/client';
import { syncCustomManualPriceFromTrade } from './custom-price-sync';
import { Decimal } from '../../common/decimal';

const D = (v: string | number) => new Decimal(v);

const makeTx = () => ({
  transaction: { findFirst: jest.fn().mockResolvedValue(null) },
  position: { update: jest.fn().mockResolvedValue({}) },
});
type MockTx = ReturnType<typeof makeTx>;
const asTx = (tx: MockTx) => tx as unknown as Prisma.TransactionClient;

const customPosition = (overrides: Record<string, unknown> = {}) => ({
  id: 'custom-1',
  assetType: 'CUSTOM',
  manualPrice: null as Decimal | null,
  manualPriceUpdatedAt: null as Date | null,
  ...overrides,
});

const trade = (overrides: Record<string, unknown> = {}) => ({
  id: 'txn-1',
  type: 'BUY',
  date: new Date('2026-07-03T10:00:00.000Z'),
  quantity: D(10),
  price: D('105.5'),
  deletedAt: null as Date | null,
  ...overrides,
});

describe('syncCustomManualPriceFromTrade (ADR-51 write-through)', () => {
  it('syncs manualPrice + anchor (the TXN date, not now) for the latest trade', async () => {
    const tx = makeTx();
    const result = await syncCustomManualPriceFromTrade(
      asTx(tx),
      customPosition(),
      trade(),
    );

    expect(result).toEqual({ synced: true, previousAnchorDate: null });
    expect(tx.position.update).toHaveBeenCalledWith({
      where: { id: 'custom-1' },
      data: {
        manualPrice: D('105.5'),
        manualPriceUpdatedAt: new Date('2026-07-03T10:00:00.000Z'),
      },
    });
  });

  it('returns the PREVIOUS anchor date so the caller can fold its reach-back eviction', async () => {
    const tx = makeTx();
    const previous = new Date('2026-06-01T00:00:00.000Z');
    const result = await syncCustomManualPriceFromTrade(
      asTx(tx),
      customPosition({ manualPriceUpdatedAt: previous }),
      trade(),
    );
    expect(result).toEqual({ synced: true, previousAnchorDate: previous });
  });

  it('skips a trade older than the manual anchor (an explicit re-price is never clobbered)', async () => {
    const tx = makeTx();
    const result = await syncCustomManualPriceFromTrade(
      asTx(tx),
      customPosition({
        manualPriceUpdatedAt: new Date('2026-07-04T00:00:00.000Z'),
      }),
      trade({ date: new Date('2026-07-03T10:00:00.000Z') }),
    );
    expect(result.synced).toBe(false);
    expect(tx.position.update).not.toHaveBeenCalled();
    // Short-circuits before even querying the other trades.
    expect(tx.transaction.findFirst).not.toHaveBeenCalled();
  });

  it('skips a backdated trade (a LATER surviving trade exists) even with no manual anchor', async () => {
    const tx = makeTx();
    tx.transaction.findFirst.mockResolvedValue({ id: 'txn-newer' });

    const result = await syncCustomManualPriceFromTrade(
      asTx(tx),
      customPosition(),
      trade(),
    );

    expect(result.synced).toBe(false);
    expect(tx.position.update).not.toHaveBeenCalled();
    const arg = (
      tx.transaction.findFirst.mock.calls as [Prisma.TransactionFindFirstArgs][]
    )[0][0];
    expect(arg.where).toMatchObject({
      positionId: 'custom-1',
      id: { not: 'txn-1' },
      deletedAt: null,
      type: { in: ['BUY', 'SELL'] },
      date: { gt: new Date('2026-07-03T10:00:00.000Z') },
    });
  });

  it('a tie with the manual anchor goes to the new write', async () => {
    const tx = makeTx();
    const anchor = new Date('2026-07-03T10:00:00.000Z');
    const result = await syncCustomManualPriceFromTrade(
      asTx(tx),
      customPosition({ manualPriceUpdatedAt: anchor }),
      trade({ date: anchor }),
    );
    expect(result.synced).toBe(true);
  });

  describe('rederiveFromLatest (the edited trade WAS the anchor source)', () => {
    const anchored = () =>
      customPosition({
        manualPrice: D(100),
        manualPriceUpdatedAt: new Date('2026-07-05T10:00:00.000Z'),
      });

    it('re-derives the anchor from the now-latest observation (backdated anchor trade)', async () => {
      const tx = makeTx();
      // After backdating, the latest surviving observation is another trade.
      tx.transaction.findFirst.mockResolvedValue({
        date: new Date('2026-07-04T09:00:00.000Z'),
        price: D(90),
      });

      const result = await syncCustomManualPriceFromTrade(
        asTx(tx),
        anchored(),
        trade({ date: new Date('2026-07-01T10:00:00.000Z'), price: D(120) }),
        { rederiveFromLatest: true },
      );

      expect(result).toEqual({
        synced: true,
        previousAnchorDate: new Date('2026-07-05T10:00:00.000Z'),
      });
      expect(tx.position.update).toHaveBeenCalledWith({
        where: { id: 'custom-1' },
        data: {
          manualPrice: D(90),
          manualPriceUpdatedAt: new Date('2026-07-04T09:00:00.000Z'),
        },
      });
      // The re-derive queries the LATEST surviving priced observation.
      const arg = (
        tx.transaction.findFirst.mock.calls as [
          Prisma.TransactionFindFirstArgs,
        ][]
      )[0][0];
      expect(arg.where).toMatchObject({
        positionId: 'custom-1',
        deletedAt: null,
        type: { in: ['BUY', 'SELL'] },
        quantity: { not: null },
        price: { not: null },
      });
      expect(arg.orderBy).toEqual([{ date: 'desc' }, { createdAt: 'desc' }]);
    });

    it('keeps the standing price when no observation remains (delete-precedent)', async () => {
      const tx = makeTx();
      tx.transaction.findFirst.mockResolvedValue(null);

      const result = await syncCustomManualPriceFromTrade(
        asTx(tx),
        anchored(),
        trade({ type: 'DIVIDEND', quantity: null, price: null }),
        { rederiveFromLatest: true },
      );

      expect(result.synced).toBe(false);
      expect(tx.position.update).not.toHaveBeenCalled();
    });

    it('is idempotent: an unchanged anchor (remarks-only edit) writes and evicts nothing', async () => {
      const tx = makeTx();
      tx.transaction.findFirst.mockResolvedValue({
        date: new Date('2026-07-05T10:00:00.000Z'),
        price: D(100),
      });

      const result = await syncCustomManualPriceFromTrade(
        asTx(tx),
        anchored(),
        trade({ date: new Date('2026-07-05T10:00:00.000Z'), price: D(100) }),
        { rederiveFromLatest: true },
      );

      expect(result).toEqual({ synced: false, previousAnchorDate: null });
      expect(tx.position.update).not.toHaveBeenCalled();
    });
  });

  it('never syncs for STOCK/CRYPTO, non-trades, unpriced trades, or archived rows', async () => {
    const tx = makeTx();
    const cases = [
      [customPosition({ assetType: 'STOCK' }), trade()],
      [customPosition(), trade({ type: 'DIVIDEND', quantity: null })],
      [customPosition(), trade({ price: null })],
      [customPosition(), trade({ quantity: null })],
      [customPosition(), trade({ deletedAt: new Date() })],
    ] as const;
    for (const [position, txn] of cases) {
      const result = await syncCustomManualPriceFromTrade(
        asTx(tx),
        position,
        txn,
      );
      expect(result.synced).toBe(false);
    }
    expect(tx.position.update).not.toHaveBeenCalled();
    expect(tx.transaction.findFirst).not.toHaveBeenCalled();
  });
});
