import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { DEFAULT_PORTFOLIO_NAME } from '../portfolio/constants';
import { UpdateUserSettingsDto, UserSettingsResponseDto } from './dto';

/**
 * UserSettings + base currency / R% live on different tables now (Step A
 * redesign): UserSettings keeps subscription tier, FX-in-performance flag,
 * language; the user's default Portfolio owns `currency` and `rPercentage`.
 *
 * The API surface keeps a single `/settings` endpoint that reads/writes
 * both, projected through the response DTO. Frontend doesn't need to know
 * the underlying split.
 */
@Injectable()
export class UserSettingsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async getSettings(userId: string): Promise<UserSettingsResponseDto> {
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
    };
  }

  async updateSettings(
    userId: string,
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

      // UserSettings updates (FX flag, language)
      const settingsUpdate: Prisma.UserSettingsUpdateInput = {};
      if (dto.includeFXInPerformance !== undefined) {
        settingsUpdate.includeFXInPerformance = dto.includeFXInPerformance;
      }
      if (dto.preferredLanguage !== undefined) {
        settingsUpdate.preferredLanguage = dto.preferredLanguage;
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
      };
    });
  }
}
