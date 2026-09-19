import { NotificationCleanupService } from './notification-cleanup.service';

function makeService() {
  const notification = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    notification,
  } as unknown as ConstructorParameters<typeof NotificationCleanupService>[0];
  const service = new NotificationCleanupService(prisma);
  return { service, notification };
}

const NOW = new Date('2026-09-19T04:15:00.000Z');
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

type SweepCall = [
  {
    where: {
      OR: [
        { isRead: true; createdAt: { lt: Date } },
        { deletedAt: { lt: Date } },
      ];
    };
  },
];

describe('NotificationCleanupService.sweep', () => {
  it('deletes read notifications created more than a year ago', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    const [call] = h.notification.deleteMany.mock.calls as SweepCall[];
    const [readArm] = call[0].where.OR;
    expect(readArm.isRead).toBe(true);
    expect(readArm.createdAt.lt).toEqual(new Date(NOW.getTime() - ONE_YEAR_MS));
  });

  it('deletes soft-deleted notifications past the same cutoff', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    const [call] = h.notification.deleteMany.mock.calls as SweepCall[];
    const [, deletedArm] = call[0].where.OR;
    expect(deletedArm.deletedAt.lt).toEqual(
      new Date(NOW.getTime() - ONE_YEAR_MS),
    );
  });

  // The load-bearing safety property: age alone must never delete anything.
  // A user who has not opened the bell in years still gets their messages.
  it('never deletes an unread row on age alone', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    const [call] = h.notification.deleteMany.mock.calls as SweepCall[];
    const arms = call[0].where.OR;
    // Every arm must constrain something other than plain age: the read arm
    // requires isRead, the soft-delete arm requires a non-null deletedAt
    // (Prisma `lt` never matches null).
    expect(arms).toHaveLength(2);
    expect(arms[0].isRead).toBe(true);
    expect(arms[1]).toHaveProperty('deletedAt');
    expect(
      arms.some((arm) => Object.keys(arm).length === 1 && 'createdAt' in arm),
    ).toBe(false);
  });

  it('is quiet when there was nothing to delete', async () => {
    const h = makeService();
    const logSpy = jest.spyOn(h.service['logger'], 'log');
    await h.service.sweep(NOW);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('logs the count when rows were deleted', async () => {
    const h = makeService();
    h.notification.deleteMany.mockResolvedValue({ count: 7 });
    const logSpy = jest.spyOn(h.service['logger'], 'log');
    await h.service.sweep(NOW);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('7 old notification(s)'),
    );
  });

  it('defaults the clock to now when none is given', async () => {
    const h = makeService();
    const before = Date.now();
    await h.service.sweep();
    const after = Date.now();

    const [call] = h.notification.deleteMany.mock.calls as SweepCall[];
    const cutoff = call[0].where.OR[0].createdAt.lt.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - ONE_YEAR_MS);
    expect(cutoff).toBeLessThanOrEqual(after - ONE_YEAR_MS);
  });
});
