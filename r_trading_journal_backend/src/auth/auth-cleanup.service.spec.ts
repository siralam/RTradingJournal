import { AuthCleanupService } from './auth-cleanup.service';

function makeService() {
  const passwordResetToken = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const emailVerificationCode = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const trustedDevice = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    passwordResetToken,
    emailVerificationCode,
    trustedDevice,
  } as unknown as ConstructorParameters<typeof AuthCleanupService>[0];
  const service = new AuthCleanupService(prisma);
  return { service, passwordResetToken, emailVerificationCode, trustedDevice };
}

const NOW = new Date('2026-07-21T03:45:00.000Z');
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

type DateFilterCall = [{ where: { expiresAt: { lt: Date } } }];
type DeviceFilterCall = [
  {
    where: {
      OR: [{ expiresAt: { lt: Date } }, { revokedAt: { lt: Date } }];
    };
  },
];

describe('AuthCleanupService.sweep', () => {
  it('deletes reset tokens and OTP codes expired more than 30 days ago', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    const expectedCutoff = new Date(NOW.getTime() - THIRTY_DAYS_MS);
    const [resetCall] = h.passwordResetToken.deleteMany.mock
      .calls as DateFilterCall[];
    const [otpCall] = h.emailVerificationCode.deleteMany.mock
      .calls as DateFilterCall[];

    expect(resetCall[0].where.expiresAt.lt).toEqual(expectedCutoff);
    expect(otpCall[0].where.expiresAt.lt).toEqual(expectedCutoff);
  });

  it('deletes trusted devices expired OR revoked more than 7 days ago', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    const expectedCutoff = new Date(NOW.getTime() - SEVEN_DAYS_MS);
    const [deviceCall] = h.trustedDevice.deleteMany.mock
      .calls as DeviceFilterCall[];

    // OR shape matters: an active row must fail BOTH arms (Prisma `lt` never
    // matches null `revokedAt`), while either an old expiry or an old revoke
    // alone qualifies the row for deletion.
    expect(deviceCall[0].where.OR).toEqual([
      { expiresAt: { lt: expectedCutoff } },
      { revokedAt: { lt: expectedCutoff } },
    ]);
  });

  it('runs all three purges even when every table is already clean', async () => {
    const h = makeService();
    await h.service.sweep(NOW);

    expect(h.passwordResetToken.deleteMany).toHaveBeenCalledTimes(1);
    expect(h.emailVerificationCode.deleteMany).toHaveBeenCalledTimes(1);
    expect(h.trustedDevice.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('cron entrypoint delegates to sweep', async () => {
    const h = makeService();
    const sweepSpy = jest.spyOn(h.service, 'sweep');
    await h.service.purgeExpiredAuthRows();
    expect(sweepSpy).toHaveBeenCalledTimes(1);
  });
});
