import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  resolveDisplayName,
  shiftRecurringSchedulesForUser,
  UserSettingsService,
} from './user-settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';
import { Decimal } from '../common/decimal';

describe('resolveDisplayName', () => {
  it('returns the stored value when set', () => {
    expect(resolveDisplayName('Alice', 'alice@example.com')).toBe('Alice');
  });

  it('trims surrounding whitespace from the stored value', () => {
    expect(resolveDisplayName('  Alice  ', 'alice@example.com')).toBe('Alice');
  });

  it('falls back to the email local-part when stored is null', () => {
    expect(resolveDisplayName(null, 'alice@example.com')).toBe('alice');
  });

  it('falls back when stored is an empty string', () => {
    expect(resolveDisplayName('', 'alice@example.com')).toBe('alice');
  });

  it('falls back when stored is whitespace-only', () => {
    expect(resolveDisplayName('   ', 'alice@example.com')).toBe('alice');
  });

  it('returns "user" when the email has no "@"', () => {
    expect(resolveDisplayName(null, 'malformed')).toBe('user');
  });

  it('returns "user" when "@" is at the very start of the email', () => {
    expect(resolveDisplayName(null, '@example.com')).toBe('user');
  });
});

describe('shiftRecurringSchedulesForUser', () => {
  // Asia/Hong_Kong → America/Los_Angeles.
  //   HKT 09:00 Jan 15 (UTC 01:00) becomes PST 09:00 Jan 15 (UTC 17:00).
  //   HKT 18:00 Mar 30 (UTC 10:00) becomes PDT 18:00 Mar 30 (UTC = LA + 7h = 01:00 Mar 31)
  //   — both rows shift consistently into the user's wall-clock in LA.
  it('rebases startDate, endDate, lastGeneratedDate on all active recurring rows the user owns', async () => {
    const cashflowRow = {
      id: 'rc-1',
      startDate: new Date(Date.UTC(2026, 0, 15, 1, 0, 0, 0)), // 09:00 HKT
      endDate: new Date(Date.UTC(2026, 11, 31, 1, 0, 0, 0)), // 09:00 HKT
      lastGeneratedDate: new Date(Date.UTC(2026, 1, 15, 1, 0, 0, 0)), // 09:00 HKT
    };
    const fxRow = {
      id: 'rfc-1',
      startDate: new Date(Date.UTC(2026, 2, 30, 10, 0, 0, 0)), // 18:00 HKT
      endDate: null,
      lastGeneratedDate: null,
    };

    const tx = {
      recurringCashflow: {
        findMany: jest.fn().mockResolvedValue([cashflowRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      recurringFXConversion: {
        findMany: jest.fn().mockResolvedValue([fxRow]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    // The helper takes the real `Prisma.TransactionClient`; we mock just
    // the two delegates it touches.
    await shiftRecurringSchedulesForUser(
      tx as unknown as Prisma.TransactionClient,
      'user-1',
      'Asia/Hong_Kong',
      'America/Los_Angeles',
    );

    // Both queries scoped via `portfolio.userId` (multi-tenancy gate).
    expect(tx.recurringCashflow.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { portfolio: { userId: 'user-1' }, deletedAt: null },
      }),
    );
    expect(tx.recurringFXConversion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { portfolio: { userId: 'user-1' }, deletedAt: null },
      }),
    );

    // RecurringCashflow update should rebase all three dates.
    type UpdateArgs = {
      where: { id: string };
      data: {
        startDate: Date;
        endDate: Date | null;
        lastGeneratedDate: Date | null;
      };
    };
    const rcCalls = tx.recurringCashflow.update.mock
      .calls as unknown as UpdateArgs[][];
    const rcCall = rcCalls[0][0];
    expect(rcCall.where.id).toBe('rc-1');
    // HKT 09:00 Jan 15 (UTC 01:00) → PST 09:00 Jan 15 (= UTC 17:00 Jan 15).
    expect(rcCall.data.startDate.toISOString()).toBe(
      '2026-01-15T17:00:00.000Z',
    );
    // HKT 09:00 Dec 31 (UTC 01:00 Dec 31) → PST 09:00 Dec 31 (UTC 17:00 Dec 31).
    expect(rcCall.data.endDate?.toISOString()).toBe('2026-12-31T17:00:00.000Z');
    // HKT 09:00 Feb 15 → PST 09:00 Feb 15 (UTC 17:00 Feb 15).
    expect(rcCall.data.lastGeneratedDate?.toISOString()).toBe(
      '2026-02-15T17:00:00.000Z',
    );

    // RecurringFXConversion update, end/lastGenerated null preserved.
    const rfcCalls = tx.recurringFXConversion.update.mock
      .calls as unknown as UpdateArgs[][];
    const rfcCall = rfcCalls[0][0];
    expect(rfcCall.where.id).toBe('rfc-1');
    // HKT 18:00 Mar 30 = UTC 10:00 Mar 30. LA on Mar 30 is in PDT (DST started
    // Mar 8, 2026), so PDT 18:00 Mar 30 = UTC 01:00 Mar 31.
    expect(rfcCall.data.startDate.toISOString()).toBe(
      '2026-03-31T01:00:00.000Z',
    );
    expect(rfcCall.data.endDate).toBeNull();
    expect(rfcCall.data.lastGeneratedDate).toBeNull();
  });

  describe('updateSettings shift dispatch', () => {
    // End-to-end mock of the updateSettings flow to verify the gating
    // logic at user-settings.service.ts:126-137: the shift helper must
    // be called only when (a) the caller opts in AND (b) the
    // canonicalised new TZ differs from the stored one.

    function makeTxMock(initialTimezone: string) {
      return {
        userSettings: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ timezone: initialTimezone }),
          update: jest.fn().mockImplementation(
            ({
              data,
            }: {
              data: {
                timezone?: string;
                theme?: string | null;
                priceColors?: string;
              };
            }) =>
              Promise.resolve({
                timezone: data.timezone ?? initialTimezone,
                preferredLanguage: 'en',
                theme: data.theme === undefined ? null : data.theme,
                priceColors:
                  data.priceColors === undefined ? null : data.priceColors,
                displayName: null,
              }),
          ),
        },
        portfolio: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'p-1',
            currency: 'USD',
            rPercentage: new Decimal('1.0'),
          }),
          update: jest.fn(),
        },
        // No active recurring rows — the helper still runs but no-ops.
        recurringCashflow: {
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn(),
        },
        recurringFXConversion: {
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn(),
        },
        // The legacy-template settling reads each template's last entry.
        cashflow: { findFirst: jest.fn().mockResolvedValue(null) },
        fXConversion: { findFirst: jest.fn().mockResolvedValue(null) },
      };
    }

    async function buildService(initialTimezone: string) {
      const tx = makeTxMock(initialTimezone);
      const prisma = {
        $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
          fn(tx),
        ),
      };
      const portfolioSvc = { getDefaultPortfolioId: jest.fn() };
      const moduleRef: TestingModule = await Test.createTestingModule({
        providers: [
          UserSettingsService,
          { provide: PrismaService, useValue: prisma },
          { provide: PortfolioService, useValue: portfolioSvc },
          {
            provide: AiUsageService,
            useValue: { hasReachedCap: jest.fn().mockResolvedValue(false) },
          },
          {
            provide: EntitlementsService,
            useValue: { hasAdminAccess: jest.fn().mockResolvedValue(false) },
          },
          {
            provide: SupportUploadsStorageService,
            useValue: { isConfigured: true },
          },
        ],
      }).compile();
      const service = moduleRef.get<UserSettingsService>(UserSettingsService);
      return { service, tx };
    }

    it('surfaces reachedAiUsageCap on the update response (post-tx read)', async () => {
      const { service } = await buildService('UTC');
      const result = await service.updateSettings('user-1', 'a@b.com', {
        preferredLanguage: 'en',
      });
      // The buildService AiUsageService mock resolves false; the assertion
      // proves the field is spread onto the response after the write tx.
      expect(result.reachedAiUsageCap).toBe(false);
    });

    it('writes an explicit theme and returns it', async () => {
      const { service, tx } = await buildService('UTC');
      const result = await service.updateSettings('user-1', 'a@b.com', {
        theme: 'dark',
      });
      expect(tx.userSettings.update).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        data: { theme: 'dark' },
      });
      expect(result.theme).toBe('dark');
    });

    it('clears the theme when null is sent (null is a real "not chosen" value, not an omission)', async () => {
      const { service, tx } = await buildService('UTC');
      const result = await service.updateSettings('user-1', 'a@b.com', {
        theme: null,
      });
      expect(tx.userSettings.update).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        data: { theme: null },
      });
      expect(result.theme).toBeNull();
    });

    it('leaves the theme untouched when the field is omitted', async () => {
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        preferredLanguage: 'en',
      });
      const calls = tx.userSettings.update.mock.calls as [
        { data: Record<string, unknown> },
      ][];
      expect(calls[0][0].data).not.toHaveProperty('theme');
    });

    it('writes the price colours and returns them', async () => {
      const { service, tx } = await buildService('UTC');
      const result = await service.updateSettings('user-1', 'a@b.com', {
        priceColors: 'up-red',
      });
      expect(tx.userSettings.update).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        data: { priceColors: 'up-red' },
      });
      expect(result.priceColors).toBe('up-red');
    });

    it('leaves the price colours untouched when the field is omitted', async () => {
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        preferredLanguage: 'en',
      });
      const calls = tx.userSettings.update.mock.calls as [
        { data: Record<string, unknown> },
      ][];
      expect(calls[0][0].data).not.toHaveProperty('priceColors');
    });

    it('calls the shift helper when opt-in and TZ changes', async () => {
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        timezone: 'Asia/Hong_Kong',
        shiftRecurringSchedules: true,
      });
      expect(tx.recurringCashflow.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { portfolio: { userId: 'user-1' }, deletedAt: null },
        }),
      );
      expect(tx.recurringFXConversion.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { portfolio: { userId: 'user-1' }, deletedAt: null },
        }),
      );
    });

    it('does NOT call the shift helper when opt-in but TZ is unchanged (canonicalised compare)', async () => {
      // Old TZ already 'UTC'; the caller sends 'utc' (alias). After
      // canonicalisation both sides equal 'UTC' so the helper is skipped.
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        timezone: 'utc',
        shiftRecurringSchedules: true,
      });
      expect(tx.recurringCashflow.findMany).not.toHaveBeenCalled();
      expect(tx.recurringFXConversion.findMany).not.toHaveBeenCalled();
    });

    it('does NOT call the shift helper when TZ changes but opt-in is omitted', async () => {
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        timezone: 'Asia/Hong_Kong',
        // shiftRecurringSchedules omitted
      });
      // Only the legacy-template settling reads templates; nothing is shifted.
      const legacyOnly = {
        where: {
          portfolio: { userId: 'user-1' },
          legacyWatermark: true,
          deletedAt: null,
        },
      };
      expect(tx.recurringCashflow.findMany.mock.calls).toEqual([[legacyOnly]]);
      expect(tx.recurringFXConversion.findMany.mock.calls).toEqual([
        [legacyOnly],
      ]);
    });

    it('settles a legacy template in the OLD timezone before the change', async () => {
      // "Monthly on the 31st" in UTC that the old scheduler let drift to the
      // 28th: its 28 Sep entry is September's, so it becomes 30 Sep.
      const { service, tx } = await buildService('UTC');
      tx.recurringCashflow.findMany.mockResolvedValueOnce([
        {
          id: 'rc-legacy',
          frequency: 'MONTHLY',
          interval: 1,
          startDate: new Date('2026-01-31T16:00:00.000Z'),
          lastGeneratedDate: new Date('2026-09-28T16:00:00.000Z'),
          legacyWatermark: true,
        },
      ]);
      await service.updateSettings('user-1', 'a@b.com', {
        timezone: 'Asia/Hong_Kong',
      });
      expect(tx.recurringCashflow.update).toHaveBeenCalledWith({
        where: { id: 'rc-legacy' },
        data: {
          lastGeneratedDate: new Date('2026-09-30T16:00:00.000Z'),
          legacyWatermark: false,
        },
      });
    });

    it('does NOT call the shift helper when opt-in but timezone field is absent', async () => {
      const { service, tx } = await buildService('UTC');
      await service.updateSettings('user-1', 'a@b.com', {
        shiftRecurringSchedules: true,
      });
      expect(tx.recurringCashflow.findMany).not.toHaveBeenCalled();
      expect(tx.recurringFXConversion.findMany).not.toHaveBeenCalled();
    });
  });

  it('does nothing when the user has no active recurring rows', async () => {
    const tx = {
      recurringCashflow: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
      recurringFXConversion: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
    };
    await shiftRecurringSchedulesForUser(
      tx as unknown as Prisma.TransactionClient,
      'user-1',
      'UTC',
      'Asia/Hong_Kong',
    );
    expect(tx.recurringCashflow.update).not.toHaveBeenCalled();
    expect(tx.recurringFXConversion.update).not.toHaveBeenCalled();
  });
});

describe('UserSettingsService.getSettings — reachedAiUsageCap + isAdmin + attachmentsEnabled', () => {
  function build(
    reached: boolean,
    isAdmin = false,
    attachments = true,
    priceColors: string | null = 'up-red',
  ) {
    const prisma = {
      userSettings: {
        findUnique: jest.fn().mockResolvedValue({
          preferredLanguage: 'en',
          theme: null,
          priceColors,
          displayName: null,
          timezone: 'UTC',
        }),
      },
      portfolio: {
        findFirst: jest.fn().mockResolvedValue({
          currency: 'USD',
          rPercentage: new Decimal('1.0'),
        }),
      },
    };
    const aiUsage = { hasReachedCap: jest.fn().mockResolvedValue(reached) };
    const entitlements = {
      hasAdminAccess: jest.fn().mockResolvedValue(isAdmin),
    };
    const service = new UserSettingsService(
      prisma as unknown as PrismaService,
      {} as unknown as PortfolioService,
      aiUsage as unknown as AiUsageService,
      entitlements as unknown as EntitlementsService,
      { isConfigured: attachments } as unknown as SupportUploadsStorageService,
    );
    return { service };
  }

  it('surfaces an unset theme as null (never a guessed default)', async () => {
    const { service } = build(false);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.theme).toBeNull();
  });

  it('surfaces unset price colours as null (the web app picks from the browser language)', async () => {
    const { service } = build(false, false, true, null);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.priceColors).toBeNull();
  });

  it('surfaces the stored price colours', async () => {
    const { service } = build(false);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.priceColors).toBe('up-red');
  });

  it('surfaces the AI-usage cap flag (true) from AiUsageService', async () => {
    const { service } = build(true);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.reachedAiUsageCap).toBe(true);
  });

  it('surfaces a genuine false (not capped)', async () => {
    const { service } = build(false);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.reachedAiUsageCap).toBe(false);
  });

  it('surfaces isAdmin=true from the composed access.admin entitlement', async () => {
    const { service } = build(false, true);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.isAdmin).toBe(true);
  });

  it('surfaces isAdmin=false for a regular user', async () => {
    const { service } = build(false, false);
    const dto = await service.getSettings('u1', 'a@b.com');
    expect(dto.isAdmin).toBe(false);
  });

  it('reports attachmentsEnabled from whether object storage is configured', async () => {
    // Drives whether the Help & Feedback form offers an attachment control at
    // all — a deployment without the S3 vars must not show one that always
    // fails.
    expect(
      (await build(false, false, true).service.getSettings('u1', 'a@b.com'))
        .attachmentsEnabled,
    ).toBe(true);
    expect(
      (await build(false, false, false).service.getSettings('u1', 'a@b.com'))
        .attachmentsEnabled,
    ).toBe(false);
  });
});
