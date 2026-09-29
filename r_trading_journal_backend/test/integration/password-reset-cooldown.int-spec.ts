import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PasswordResetService } from '../../src/auth/password-reset.service';
import type { MailService } from '../../src/mail/mail.service';
import type { GoogleAuthService } from '../../src/auth/google-auth.service';
import type { TrustedDeviceService } from '../../src/auth/trusted-device/trusted-device.service';
import { createIntegrationPrisma, seedTestAccount } from './harness';

/**
 * The forgot-password cooldown against a REAL database.
 *
 * The unit spec can only show that the service asks for a row lock before
 * the cooldown check. Whether that lock really makes concurrent requests for
 * one account wait for each other — so only ONE of them sends an email — is
 * a property of Postgres, and only a real database can show it.
 */
describe('PasswordResetService.requestReset cooldown (integration)', () => {
  let prisma: PrismaService;
  let service: PasswordResetService;
  const sendPasswordResetEmail = jest.fn().mockResolvedValue(undefined);

  beforeAll(() => {
    prisma = createIntegrationPrisma();
    service = new PasswordResetService(
      prisma,
      new ConfigService({ WEB_BASE_URL: 'https://app.example.com' }),
      { sendPasswordResetEmail } as unknown as MailService,
      {} as GoogleAuthService,
      {} as TrustedDeviceService,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(() => {
    sendPasswordResetEmail.mockClear();
  });

  async function seedEmail(): Promise<{ userId: string; email: string }> {
    const { userId } = await seedTestAccount(prisma);
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    return { userId, email: user.email };
  }

  /**
   * Make every cooldown check wait a little AFTER it has read the table,
   * inside its transaction. That forces the race: without the row lock,
   * all requests would read "no recent token" before any of them writes one.
   */
  function slowCooldownCheck(): jest.SpyInstance {
    const realTransaction = prisma.$transaction.bind(prisma) as (
      cb: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) => Promise<unknown>;
    return jest.spyOn(prisma, '$transaction').mockImplementation(((
      cb: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) =>
      realTransaction((tx) =>
        cb(
          new Proxy(tx, {
            get(target, prop) {
              const value: unknown = Reflect.get(target, prop);
              if (prop === 'passwordResetToken') {
                const delegate = target.passwordResetToken;
                return new Proxy(delegate, {
                  get(d, method) {
                    if (method !== 'findFirst') {
                      const fn: unknown = Reflect.get(d, method);
                      return typeof fn === 'function'
                        ? (fn as (...a: unknown[]) => unknown).bind(d)
                        : fn;
                    }
                    return async (...args: Parameters<typeof d.findFirst>) => {
                      const found = await d.findFirst(...args);
                      await new Promise((r) => setTimeout(r, 100));
                      return found;
                    };
                  },
                });
              }
              return typeof value === 'function'
                ? (value as (...a: unknown[]) => unknown).bind(target)
                : value;
            },
          }),
        ),
      )) as never);
  }

  it('sends ONE email when many requests for one account arrive at the same moment', async () => {
    const { userId, email } = await seedEmail();
    const spy = slowCooldownCheck();

    try {
      await Promise.all(
        Array.from({ length: 5 }, () => service.requestReset(email, '1.2.3.4')),
      );
    } finally {
      spy.mockRestore();
    }

    expect(await prisma.passwordResetToken.count({ where: { userId } })).toBe(
      1,
    );
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  });

  it('keeps the first link valid when a second request comes inside the window', async () => {
    const { userId, email } = await seedEmail();

    await service.requestReset(email);
    await service.requestReset(email);

    const tokens = await prisma.passwordResetToken.findMany({
      where: { userId },
    });
    expect(tokens).toHaveLength(1);
    expect(tokens[0].usedAt).toBeNull();
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  });

  it('issues a new token once the window has passed, and retires the old one', async () => {
    const { userId, email } = await seedEmail();

    await service.requestReset(email);
    // Age the first token past the window instead of waiting 60 seconds.
    await prisma.passwordResetToken.updateMany({
      where: { userId },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
    await service.requestReset(email);

    const tokens = await prisma.passwordResetToken.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    expect(tokens).toHaveLength(2);
    expect(tokens[0].usedAt).not.toBeNull();
    expect(tokens[1].usedAt).toBeNull();
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2);
  });
});
