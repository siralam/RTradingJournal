import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserSettingsDto, UserSettingsResponseDto } from './dto';

@Injectable()
export class UserSettingsService {
  constructor(private prisma: PrismaService) {}

  async getSettings(userId: string): Promise<UserSettingsResponseDto> {
    // Try to find existing settings
    let settings = await this.prisma.userSettings.findUnique({
      where: { userId },
    });

    // If no settings exist, create default settings
    if (!settings) {
      settings = await this.prisma.userSettings.create({
        data: {
          userId,
          currency: 'USD',
          rPercentage: '1.0',
          includeFXInPerformance: true,
        },
      });
    }

    return {
      currency: settings.currency,
      rPercentage: settings.rPercentage.toString(),
      includeFXInPerformance: settings.includeFXInPerformance,
      subscriptionTier: settings.subscriptionTier,
      preferredLanguage: settings.preferredLanguage,
    };
  }

  async updateSettings(
    userId: string,
    updateDto: UpdateUserSettingsDto,
  ): Promise<UserSettingsResponseDto> {
    // Check if settings exist
    const existingSettings = await this.prisma.userSettings.findUnique({
      where: { userId },
    });

    let settings;

    if (!existingSettings) {
      // Create new settings with provided values and defaults
      settings = await this.prisma.userSettings.create({
        data: {
          userId,
          currency: updateDto.currency ?? 'USD',
          rPercentage: updateDto.rPercentage ?? '1.0',
          includeFXInPerformance: updateDto.includeFXInPerformance ?? true,
          preferredLanguage: updateDto.preferredLanguage ?? null,
        },
      });
    } else {
      // Update existing settings
      const updateData: Prisma.UserSettingsUpdateInput = {};

      if (updateDto.currency !== undefined) {
        updateData.currency = updateDto.currency;
      }
      if (updateDto.rPercentage !== undefined) {
        updateData.rPercentage = updateDto.rPercentage;
      }
      if (updateDto.includeFXInPerformance !== undefined) {
        updateData.includeFXInPerformance = updateDto.includeFXInPerformance;
      }
      if (updateDto.preferredLanguage !== undefined) {
        updateData.preferredLanguage = updateDto.preferredLanguage;
      }

      settings = await this.prisma.userSettings.update({
        where: { userId },
        data: updateData,
      });
    }

    return {
      currency: settings.currency,
      rPercentage: settings.rPercentage.toString(),
      includeFXInPerformance: settings.includeFXInPerformance,
      subscriptionTier: settings.subscriptionTier,
      preferredLanguage: settings.preferredLanguage,
    };
  }
}
