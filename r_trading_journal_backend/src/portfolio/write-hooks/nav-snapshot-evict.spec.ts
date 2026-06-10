import { Prisma } from '@prisma/client';
import {
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from './nav-snapshot-evict';

describe('earliestAffectedDay', () => {
  it('returns the single date as a UTC YYYY-MM-DD day (create/delete)', () => {
    expect(earliestAffectedDay([new Date('2026-03-05T18:30:00.000Z')])).toBe(
      '2026-03-05',
    );
  });

  it('returns the EARLIER of two dates (edit: min(old, new))', () => {
    const older = new Date('2026-02-10T00:00:00.000Z');
    const newer = new Date('2026-04-01T00:00:00.000Z');
    expect(earliestAffectedDay([newer, older])).toBe('2026-02-10');
    expect(earliestAffectedDay([older, newer])).toBe('2026-02-10');
  });

  it('returns the minimum across a bulk batch', () => {
    expect(
      earliestAffectedDay([
        new Date('2026-05-01T00:00:00.000Z'),
        new Date('2026-01-15T00:00:00.000Z'),
        new Date('2026-03-20T00:00:00.000Z'),
      ]),
    ).toBe('2026-01-15');
  });
});

describe('evictNavSnapshotsFrom', () => {
  const makeTx = () => ({
    navSnapshot: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  });

  it('acquires the per-portfolio advisory lock before deleting (excludes a racing recompute)', async () => {
    const tx = makeTx();

    await evictNavSnapshotsFrom(
      tx as unknown as Prisma.TransactionClient,
      'pf1',
      '2026-03-03',
    );

    // First raw statement must be the advisory lock, carrying the portfolio id.
    const lockCall = tx.$executeRaw.mock.calls[0] as [string[], string];
    expect(lockCall[0].join('')).toContain('pg_advisory_xact_lock');
    expect(lockCall[1]).toBe('pf1');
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
    // live DB in the service integration; here we lock that two raw statements
    // fire in the same tx — the advisory lock, then the watermark UPDATE.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });
});
