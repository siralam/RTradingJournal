import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { DEFAULT_PORTFOLIO_NAME } from '../portfolio/constants';
import {
  normalizeIanaTimezone,
  rebaseInstantBetweenZones,
} from '../common/utils/timezone';
import { settleLegacyWatermarks } from '../common/utils/legacy-recurrence';
import { UpdateUserSettingsDto, UserSettingsResponseDto } from './dto';

/**
 * UserSettings + base currency / R% live on different tables now (Step A
 * redesign): UserSettings keeps language, display name + timezone; the user's
 * default Portfolio owns `currency` and `rPercentage`.
 *
 * The API surface keeps a single `/settings` endpoint that reads/writes
 * both, projected through the response DTO. Frontend doesn't need to know
 * the underlying split. The DTO also carries `reachedAiUsageCap` (computed from
 * the AI-usage ledger + role entitlements) so the UI can pre-block the AI input
 * (ADR-44) — the only AI-budget signal exposed; the cap value + spend stay
 * server-internal. It also carries `attachmentsEnabled`, a DEPLOYMENT
 * capability (is object storage configured?) rather than a user attribute —
 * it rides on this payload because the client already fetches it on load, and
 * the Help & Feedback form needs it to decide whether to offer an attachment
 * control at all.
 *
 * The caller (controller) passes the authenticated user's email so we can
 * derive the displayName fallback without a third DB round-trip.
 */
@Injectable()
export class UserSettingsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
    private aiUsage: AiUsageService,
    private entitlements: EntitlementsService,
    private storage: SupportUploadsStorageService,
  ) {}

  async getSettings(
    userId: string,
    email: string,
  ): Promise<UserSettingsResponseDto> {
    const [settings, defaultPortfolio, reachedAiUsageCap, isAdmin] =
      await Promise.all([
        this.prisma.userSettings.findUnique({ where: { userId } }),
        this.prisma.portfolio.findFirst({
          where: { userId, name: DEFAULT_PORTFOLIO_NAME },
          select: { currency: true, rPercentage: true },
        }),
        this.aiUsage.hasReachedCap(userId),
        this.entitlements.hasAdminAccess(userId),
      ]);

    if (!settings || !defaultPortfolio) {
      throw new NotFoundException(`Settings not found for user ${userId}`);
    }

    return {
      currency: defaultPortfolio.currency,
      rPercentage: defaultPortfolio.rPercentage.toFixed(),
      preferredLanguage: settings.preferredLanguage,
      theme: settings.theme,
      priceColors: settings.priceColors,
      displayName: resolveDisplayName(settings.displayName, email),
      timezone: settings.timezone,
      reachedAiUsageCap,
      isAdmin,
      attachmentsEnabled: this.storage.isConfigured,
    };
  }

  async updateSettings(
    userId: string,
    email: string,
    dto: UpdateUserSettingsDto,
  ): Promise<UserSettingsResponseDto> {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const [settings, defaultPortfolio] = await Promise.all([
          tx.userSettings.findUnique({ where: { userId } }),
          tx.portfolio.findFirst({
            where: { userId, name: DEFAULT_PORTFOLIO_NAME },
          }),
        ]);

        if (!settings || !defaultPortfolio) {
          throw new NotFoundException(`Settings not found for user ${userId}`);
        }

        // UserSettings updates (language, theme, price colours, display
        // name, timezone)
        const settingsUpdate: Prisma.UserSettingsUpdateInput = {};
        if (dto.preferredLanguage !== undefined) {
          settingsUpdate.preferredLanguage = dto.preferredLanguage;
        }
        if (dto.theme !== undefined) {
          settingsUpdate.theme = dto.theme;
        }
        if (dto.priceColors !== undefined) {
          settingsUpdate.priceColors = dto.priceColors;
        }
        if (dto.displayName !== undefined) {
          settingsUpdate.displayName = dto.displayName;
        }
        const oldTimezone = settings.timezone;
        let newTimezone: string | null = null;
        if (dto.timezone !== undefined) {
          // DTO has already validated (via @IsIanaTimezone) that this is
          // a known IANA name; canonicalise here so storage is normalised
          // (e.g. 'utc' → 'UTC', 'US/Eastern' → 'America/New_York').
          // Validator + normaliser share the same Intl backend, so a value
          // that passes validation must also normalise — but we fall back
          // defensively to the raw input rather than crashing if it ever
          // doesn't.
          newTimezone = normalizeIanaTimezone(dto.timezone) ?? dto.timezone;
          settingsUpdate.timezone = newTimezone;
        }
        const updatedSettings = Object.keys(settingsUpdate).length
          ? await tx.userSettings.update({
              where: { userId },
              data: settingsUpdate,
            })
          : settings;

        // Portfolio updates (currency, R%)
        const portfolioUpdate: Prisma.PortfolioUpdateInput = {};
        if (dto.currency !== undefined) portfolioUpdate.currency = dto.currency;
        if (dto.rPercentage !== undefined)
          portfolioUpdate.rPercentage = dto.rPercentage;
        const updatedPortfolio = Object.keys(portfolioUpdate).length
          ? await tx.portfolio.update({
              where: { id: defaultPortfolio.id },
              data: portfolioUpdate,
            })
          : defaultPortfolio;

        // A template made before the fixed schedule must be settled in the
        // zone its old schedule ran in, before the zone changes
        // (`legacy-recurrence.ts`).
        if (newTimezone !== null && newTimezone !== oldTimezone) {
          await settleLegacyWatermarks(tx, userId, oldTimezone);
        }

        // Shift recurring schedules: rebase startDate / endDate /
        // lastGeneratedDate on all the user's active recurring entries so
        // each row fires at the same wall-clock in the new TZ. Only runs
        // when the caller opts in AND the timezone actually changed (a no-op
        // request shouldn't trigger a write). Scoped to the user's own
        // portfolios via the joined `portfolio.userId` filter — multi-tenant
        // safe even if the user owns more than one portfolio.
        if (
          dto.shiftRecurringSchedules === true &&
          newTimezone !== null &&
          newTimezone !== oldTimezone
        ) {
          await shiftRecurringSchedulesForUser(
            tx,
            userId,
            oldTimezone,
            newTimezone,
          );
        }

        return {
          currency: updatedPortfolio.currency,
          rPercentage: updatedPortfolio.rPercentage.toFixed(),
          preferredLanguage: updatedSettings.preferredLanguage,
          theme: updatedSettings.theme,
          priceColors: updatedSettings.priceColors,
          displayName: resolveDisplayName(updatedSettings.displayName, email),
          timezone: updatedSettings.timezone,
        };
        // A timezone change may settle old recurring templates first
        // (`settleLegacyWatermarks`): a few ms each, up to ~60 ms for a
        // decade-old daily one, so allow more than Prisma's default 5 s.
      },
      { timeout: 30_000 },
    );

    // Computed outside the write tx — independent reads of the AI-usage
    // ledger + role entitlements (a settings update never changes either).
    // These are advisory UI flags, so a read blip must NOT fail an
    // already-COMMITTED settings write (same best-effort principle as LLM
    // metering) — degrade to false; the 429 cap gate / AdminGuard stay the
    // real backstops. A transient false `isAdmin` only hides the admin nav
    // entry until the next settings read.
    let reachedAiUsageCap = false;
    let isAdmin = false;
    try {
      [reachedAiUsageCap, isAdmin] = await Promise.all([
        this.aiUsage.hasReachedCap(userId),
        this.entitlements.hasAdminAccess(userId),
      ]);
    } catch {
      // ignore — the committed write succeeded; the flags refresh on next read.
    }
    return {
      ...result,
      reachedAiUsageCap,
      isAdmin,
      attachmentsEnabled: this.storage.isConfigured,
    };
  }
}

/**
 * Rebase every active recurring cashflow / FX conversion the user owns
 * so its stored UTC instants (startDate, endDate, lastGeneratedDate)
 * land at the same wall-clock components in `newTz` as they currently do
 * in `oldTz`. Runs inside the caller's transaction.
 *
 * Skips soft-deleted templates (`deletedAt: null` filter) since shifting
 * a logically-removed schedule is meaningless. Already-generated
 * Cashflow / FXConversion rows are NOT rewritten — they are historical
 * facts at their original UTC instants. Only the templates' next-fire
 * scaffolding moves.
 *
 * Exported for unit testing.
 */
export async function shiftRecurringSchedulesForUser(
  tx: Prisma.TransactionClient,
  userId: string,
  oldTz: string,
  newTz: string,
): Promise<void> {
  // Walk through portfolios → recurring rows. We scope by portfolio.userId
  // rather than collecting portfolioIds first so the filter can't drift
  // out of sync with the multi-portfolio data model.
  const cashflows = await tx.recurringCashflow.findMany({
    where: { portfolio: { userId }, deletedAt: null },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      lastGeneratedDate: true,
    },
  });
  for (const rc of cashflows) {
    await tx.recurringCashflow.update({
      where: { id: rc.id },
      data: {
        startDate: rebaseInstantBetweenZones(rc.startDate, oldTz, newTz),
        endDate: rc.endDate
          ? rebaseInstantBetweenZones(rc.endDate, oldTz, newTz)
          : null,
        lastGeneratedDate: rc.lastGeneratedDate
          ? rebaseInstantBetweenZones(rc.lastGeneratedDate, oldTz, newTz)
          : null,
      },
    });
  }

  const fxs = await tx.recurringFXConversion.findMany({
    where: { portfolio: { userId }, deletedAt: null },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      lastGeneratedDate: true,
    },
  });
  for (const rfc of fxs) {
    await tx.recurringFXConversion.update({
      where: { id: rfc.id },
      data: {
        startDate: rebaseInstantBetweenZones(rfc.startDate, oldTz, newTz),
        endDate: rfc.endDate
          ? rebaseInstantBetweenZones(rfc.endDate, oldTz, newTz)
          : null,
        lastGeneratedDate: rfc.lastGeneratedDate
          ? rebaseInstantBetweenZones(rfc.lastGeneratedDate, oldTz, newTz)
          : null,
      },
    });
  }
}

/**
 * Resolve the display name shown in the UI. Order of precedence:
 *   1. The user's stored displayName (trimmed, if non-empty).
 *   2. The local part of the email (before "@").
 *   3. The literal "user" — last-resort safety net for malformed emails
 *      (no "@", or "@" at position 0). Should never trigger in practice
 *      because signup validates the email shape.
 *
 * Always returns a non-empty string so callers can render without guards.
 *
 * Exported for unit testing.
 */
export function resolveDisplayName(
  stored: string | null,
  email: string,
): string {
  const trimmed = stored?.trim();
  if (trimmed) return trimmed;
  const atIndex = email.indexOf('@');
  if (atIndex > 0) return email.slice(0, atIndex);
  return 'user';
}
