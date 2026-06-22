import { Prisma } from '@prisma/client';
import { TrialExpiryService } from './trial-expiry.service';
import { PrismaService } from '../prisma/prisma.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { TRIAL_DURATION_DAYS } from './role-defs';

function build() {
  const prisma = {
    userRole: { findMany: jest.fn(), deleteMany: jest.fn() },
    aiUsageLedger: { deleteMany: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const aiUsage = {
    periodMonth: jest.fn().mockReturnValue('2026-06'),
  };
  const service = new TrialExpiryService(
    prisma as unknown as PrismaService,
    aiUsage as unknown as AiUsageService,
  );
  return { service, prisma, aiUsage };
}

describe('TrialExpiryService.sweep', () => {
  it('queries trial roles older than the trial window', async () => {
    const { service, prisma } = build();
    prisma.userRole.findMany.mockResolvedValue([]);
    const now = new Date('2026-06-22T03:30:00.000Z');
    await service.sweep(now);

    const [args] = (
      prisma.userRole.findMany.mock.calls as [Prisma.UserRoleFindManyArgs][]
    )[0];
    expect(args.where?.role).toEqual({ name: 'trial' });
    const cutoff = (args.where?.createdAt as { lte: Date }).lte;
    // Exactly TRIAL_DURATION_DAYS before `now`.
    expect(now.getTime() - cutoff.getTime()).toBe(
      TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000,
    );
  });

  it('does nothing (no transaction) when no trial is expired', async () => {
    const { service, prisma } = build();
    prisma.userRole.findMany.mockResolvedValue([]);
    const processed = await service.sweep(new Date('2026-06-22T03:30:00Z'));
    expect(processed).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('removes the role AND zeros the current-month ledger, atomically, per trial', async () => {
    const { service, prisma } = build();
    prisma.userRole.findMany.mockResolvedValue([
      { id: 'ur-1', userId: 'u1' },
      { id: 'ur-2', userId: 'u2' },
    ]);
    prisma.userRole.deleteMany.mockReturnValue('del-role-op');
    prisma.aiUsageLedger.deleteMany.mockReturnValue('del-ledger-op');

    const processed = await service.sweep(new Date('2026-06-22T03:30:00Z'));

    expect(processed).toBe(2);
    // One atomic $transaction per trial, each bundling BOTH deletes in a single
    // call (not two separate transactions) — assert the array passed to it.
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenNthCalledWith(1, [
      'del-role-op',
      'del-ledger-op',
    ]);
    expect(prisma.userRole.deleteMany).toHaveBeenCalledWith({
      where: { id: 'ur-1' },
    });
    expect(prisma.aiUsageLedger.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', periodMonth: '2026-06' },
    });
  });

  it('keeps going (logs) when one trial fails, returning the success count', async () => {
    const { service, prisma } = build();
    prisma.userRole.findMany.mockResolvedValue([
      { id: 'ur-1', userId: 'u1' },
      { id: 'ur-2', userId: 'u2' },
    ]);
    prisma.$transaction
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValueOnce([]);

    const processed = await service.sweep(new Date('2026-06-22T03:30:00Z'));
    expect(processed).toBe(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
