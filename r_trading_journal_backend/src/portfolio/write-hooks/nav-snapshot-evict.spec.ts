import { Prisma } from '@prisma/client';
import { evictNavSnapshotsFrom } from './nav-snapshot-evict';

describe('evictNavSnapshotsFrom', () => {
  const makeTx = () => ({
    navSnapshot: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  });

  it('deletes every snapshot row on/after the affected day (all base currencies)', async () => {
    const tx = makeTx();

    await evictNavSnapshotsFrom(
      tx as unknown as Prisma.TransactionClient,
      'pf1',
      '2026-03-03',
    );

    expect(tx.navSnapshot.deleteMany).toHaveBeenCalledTimes(1);
    const arg = (
      tx.navSnapshot.deleteMany.mock.calls as [
        { where: { portfolioId: string; date: { gte: Date } } },
      ][]
    )[0][0];
    expect(arg.where.portfolioId).toBe('pf1');
    // gte the day's UTC midnight → rows dated the affected day itself are evicted.
    expect(arg.where.date.gte).toEqual(new Date('2026-03-03T00:00:00.000Z'));
    // No baseCurrency filter — a data change re-values every base's series.
    expect('baseCurrency' in arg.where).toBe(false);
  });

  it('lowers the contiguous-frontier watermark (one raw UPDATE)', async () => {
    const tx = makeTx();

    await evictNavSnapshotsFrom(
      tx as unknown as Prisma.TransactionClient,
      'pf1',
      '2026-03-03',
    );

    // The LEAST(computedThrough, day-1) math is exercised end-to-end against the
    // live DB in the service integration; here we lock that exactly one raw
    // watermark UPDATE is issued (in the same tx as the delete).
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
