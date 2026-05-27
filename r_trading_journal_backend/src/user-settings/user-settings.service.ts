import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { DEFAULT_PORTFOLIO_NAME } from '../portfolio/constants';
import { normalizeIanaTimezone } from '../common/utils/timezone';
import { UpdateUserSettingsDto, UserSettingsResponseDto } from './dto';

/**
 * UserSettings + base currency / R% live on different tables now (Step A
 * redesign): UserSettings keeps subscription tier, FX-in-performance flag,
 * language, display name; the user's default Portfolio owns `currency` and
 * `rPercentage`.
 *
 * The API surface keeps a single `/settings` endpoint that reads/writes
 * both, projected through the response DTO. Frontend doesn't need to know
 * the underlying split.
 *
 * The caller (controller) passes the authenticated user's email so we can
 * derive the displayName fallback without a third DB round-trip.
 */
@Injectable()
export class UserSettingsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async getSettings(
    userId: string,
    email: string,
  ): Promise<UserSettingsResponseDto> {
    const [settings, defaultPortfolio] = await Promise.all([
      this.prisma.userSettings.findUnique({ where: { userId } }),
      this.prisma.portfolio.findFirst({
        where: { userId, name: DEFAULT_PORTFOLIO_NAME },
        select: { currency: true, rPercentage: true },
      }),
    ]);

    if (!settings || !defaultPortfolio) {
      throw new NotFoundException(`Settings not found for user ${userId}`);
    }

    return {
      currency: defaultPortfolio.currency,
      rPercentage: defaultPortfolio.rPercentage.toString(),
      includeFXInPerformance: settings.includeFXInPerformance,
      subscriptionTier: settings.subscriptionTier,
      preferredLanguage: settings.preferredLanguage,
      displayName: resolveDisplayName(settings.displayName, email),
      timezone: settings.timezone,
    };
  }

  async updateSettings(
    userId: string,
    email: string,
    dto: UpdateUserSettingsDto,
  ): Promise<UserSettingsResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const [settings, defaultPortfolio] = await Promise.all([
        tx.userSettings.findUnique({ where: { userId } }),
        tx.portfolio.findFirst({
          where: { userId, name: DEFAULT_PORTFOLIO_NAME },
        }),
      ]);

      if (!settings || !defaultPortfolio) {
        throw new NotFoundException(`Settings not found for user ${userId}`);
      }

      // UserSettings updates (FX flag, language, display name, timezone)
      const settingsUpdate: Prisma.UserSettingsUpdateInput = {};
      if (dto.includeFXInPerformance !== undefined) {
        settingsUpdate.includeFXInPerformance = dto.includeFXInPerformance;
      }
      if (dto.preferredLanguage !== undefined) {
        settingsUpdate.preferredLanguage = dto.preferredLanguage;
      }
      if (dto.displayName !== undefined) {
        settingsUpdate.displayName = dto.displayName;
      }
      if (dto.timezone !== undefined) {
        // DTO has already validated (via @IsIanaTimezone) that this is
        // a known IANA name; canonicalise here so storage is normalised
        // (e.g. 'utc' → 'UTC', 'US/Eastern' → 'America/New_York').
        // Validator + normaliser share the same Intl backend, so a value
        // that passes validation must also normalise — but we fall back
        // defensively to the raw input rather than crashing if it ever
        // doesn't.
        settingsUpdate.timezone =
          normalizeIanaTimezone(dto.timezone) ?? dto.timezone;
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

      return {
        currency: updatedPortfolio.currency,
        rPercentage: updatedPortfolio.rPercentage.toString(),
        includeFXInPerformance: updatedSettings.includeFXInPerformance,
        subscriptionTier: updatedSettings.subscriptionTier,
        preferredLanguage: updatedSettings.preferredLanguage,
        displayName: resolveDisplayName(updatedSettings.displayName, email),
        timezone: updatedSettings.timezone,
      };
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
