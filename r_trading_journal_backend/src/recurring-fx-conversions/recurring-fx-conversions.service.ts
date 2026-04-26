import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RecurringFXConversion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRecurringFXConversionDto } from './dto/create-recurring-fx-conversion.dto';
import { UpdateRecurringFXConversionDto } from './dto/update-recurring-fx-conversion.dto';

export interface RecurringFXConversionResponseDto {
  id: string;
  userId: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCostCurrency: string;
  transactionCost: string;
  remarks: string | null;
  tags: string[];
  frequency: string;
  interval: number;
  startDate: string;
  endType: string;
  endCount: number | null;
  endDate: string | null;
  isActive: boolean;
  lastGeneratedDate: string | null;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class RecurringFxConversionsService {
  constructor(private prisma: PrismaService) {}

  async findAll(userId: string): Promise<RecurringFXConversionResponseDto[]> {
    const recurringFXConversions =
      await this.prisma.recurringFXConversion.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });

    return recurringFXConversions.map((rfc) => this.mapToResponseDto(rfc));
  }

  async create(
    userId: string,
    createDto: CreateRecurringFXConversionDto,
  ): Promise<RecurringFXConversionResponseDto> {
    const recurringFXConversion =
      await this.prisma.recurringFXConversion.create({
        data: {
          fromCurrency: createDto.fromCurrency,
          fromAmount: createDto.fromAmount,
          toCurrency: createDto.toCurrency,
          toAmount: createDto.toAmount,
          transactionCostCurrency: createDto.transactionCostCurrency,
          transactionCost: createDto.transactionCost,
          remarks: createDto.remarks ?? null,
          tags: createDto.tags,
          frequency: createDto.frequency,
          interval: createDto.interval,
          startDate: new Date(createDto.startDate),
          endType: createDto.endType,
          endCount: createDto.endCount ?? null,
          endDate: createDto.endDate ? new Date(createDto.endDate) : null,
          isActive: createDto.isActive ?? true,
          lastGeneratedDate: null,
          user: {
            connect: { id: userId },
          },
        },
      });

    return this.mapToResponseDto(recurringFXConversion);
  }

  async update(
    id: string,
    userId: string,
    updateDto: UpdateRecurringFXConversionDto,
  ): Promise<RecurringFXConversionResponseDto> {
    // Verify ownership
    const recurringFXConversion =
      await this.prisma.recurringFXConversion.findUnique({
        where: { id },
      });

    if (!recurringFXConversion) {
      throw new NotFoundException(
        `Recurring FX conversion with ID ${id} not found`,
      );
    }

    if (recurringFXConversion.userId !== userId) {
      throw new NotFoundException(
        `Recurring FX conversion with ID ${id} not found`,
      );
    }

    // Build update data
    const updateData: Prisma.RecurringFXConversionUpdateInput = {};

    if (updateDto.fromCurrency !== undefined) {
      updateData.fromCurrency = updateDto.fromCurrency;
    }
    if (updateDto.fromAmount !== undefined) {
      updateData.fromAmount = updateDto.fromAmount;
    }
    if (updateDto.toCurrency !== undefined) {
      updateData.toCurrency = updateDto.toCurrency;
    }
    if (updateDto.toAmount !== undefined) {
      updateData.toAmount = updateDto.toAmount;
    }
    if (updateDto.transactionCostCurrency !== undefined) {
      updateData.transactionCostCurrency = updateDto.transactionCostCurrency;
    }
    if (updateDto.transactionCost !== undefined) {
      updateData.transactionCost = updateDto.transactionCost;
    }
    if (updateDto.remarks !== undefined) {
      updateData.remarks = updateDto.remarks;
    }
    if (updateDto.tags !== undefined) {
      updateData.tags = updateDto.tags;
    }
    if (updateDto.frequency !== undefined) {
      updateData.frequency = updateDto.frequency;
    }
    if (updateDto.interval !== undefined) {
      updateData.interval = updateDto.interval;
    }
    if (updateDto.startDate !== undefined) {
      updateData.startDate = new Date(updateDto.startDate);
    }
    if (updateDto.endType !== undefined) {
      updateData.endType = updateDto.endType;
    }
    if (updateDto.endCount !== undefined) {
      updateData.endCount = updateDto.endCount;
    }
    if (updateDto.endDate !== undefined) {
      updateData.endDate = updateDto.endDate
        ? new Date(updateDto.endDate)
        : null;
    }
    if (updateDto.isActive !== undefined) {
      updateData.isActive = updateDto.isActive;
    }

    const updated = await this.prisma.recurringFXConversion.update({
      where: { id },
      data: updateData,
    });

    return this.mapToResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const recurringFXConversion =
      await this.prisma.recurringFXConversion.findUnique({
        where: { id },
      });

    if (!recurringFXConversion) {
      throw new NotFoundException(
        `Recurring FX conversion with ID ${id} not found`,
      );
    }

    if (recurringFXConversion.userId !== userId) {
      throw new NotFoundException(
        `Recurring FX conversion with ID ${id} not found`,
      );
    }

    // Delete recurring FX conversion
    await this.prisma.recurringFXConversion.delete({
      where: { id },
    });
  }

  async regenerate(userId: string): Promise<{ generated: number }> {
    // Get all active recurring FX conversions for the user
    const recurringFXConversions =
      await this.prisma.recurringFXConversion.findMany({
        where: {
          userId,
          isActive: true,
        },
      });

    let totalGenerated = 0;
    const now = new Date();

    for (const rfc of recurringFXConversions) {
      const generated = await this.generateFXConversionsForRecurring(rfc, now);
      totalGenerated += generated;
    }

    return { generated: totalGenerated };
  }

  private async generateFXConversionsForRecurring(
    recurringFXConversion: RecurringFXConversion,
    upToDate: Date,
  ): Promise<number> {
    const startDate = recurringFXConversion.lastGeneratedDate
      ? new Date(recurringFXConversion.lastGeneratedDate)
      : new Date(recurringFXConversion.startDate);

    const fxConversionsToCreate: Prisma.FXConversionCreateManyInput[] = [];
    let currentDate = this.getNextOccurrence(startDate, recurringFXConversion);
    let count = 0;

    // Generate FX conversions up to the current date
    while (currentDate <= upToDate) {
      // Check if we should stop based on end conditions
      if (
        this.shouldStopGenerating(recurringFXConversion, currentDate, count)
      ) {
        break;
      }

      fxConversionsToCreate.push({
        userId: recurringFXConversion.userId,
        date: currentDate,
        fromCurrency: recurringFXConversion.fromCurrency,
        fromAmount: recurringFXConversion.fromAmount,
        toCurrency: recurringFXConversion.toCurrency,
        toAmount: recurringFXConversion.toAmount,
        transactionCostCurrency: recurringFXConversion.transactionCostCurrency,
        transactionCost: recurringFXConversion.transactionCost,
        remarks: recurringFXConversion.remarks,
        tags: recurringFXConversion.tags,
        recurringFXConversionId: recurringFXConversion.id,
      });

      count++;
      currentDate = this.getNextOccurrence(currentDate, recurringFXConversion);
    }

    // Create all FX conversions in a transaction
    if (fxConversionsToCreate.length > 0) {
      await this.prisma.fXConversion.createMany({
        data: fxConversionsToCreate,
      });

      // Update lastGeneratedDate
      await this.prisma.recurringFXConversion.update({
        where: { id: recurringFXConversion.id },
        data: {
          lastGeneratedDate:
            fxConversionsToCreate[fxConversionsToCreate.length - 1].date,
        },
      });
    }

    return fxConversionsToCreate.length;
  }

  private getNextOccurrence(
    currentDate: Date,
    recurringFXConversion: RecurringFXConversion,
  ): Date {
    const next = new Date(currentDate);

    switch (recurringFXConversion.frequency) {
      case 'DAILY':
        next.setDate(next.getDate() + recurringFXConversion.interval);
        break;
      case 'WEEKLY':
        next.setDate(next.getDate() + 7 * recurringFXConversion.interval);
        break;
      case 'MONTHLY':
        next.setMonth(next.getMonth() + recurringFXConversion.interval);
        break;
      case 'YEARLY':
        next.setFullYear(next.getFullYear() + recurringFXConversion.interval);
        break;
    }

    return next;
  }

  private shouldStopGenerating(
    recurringFXConversion: RecurringFXConversion,
    currentDate: Date,
    count: number,
  ): boolean {
    switch (recurringFXConversion.endType) {
      case 'NEVER':
        return false;
      case 'AFTER_COUNT':
        return count >= (recurringFXConversion.endCount ?? 0);
      case 'ON_DATE':
        return (
          recurringFXConversion.endDate !== null &&
          currentDate > new Date(recurringFXConversion.endDate)
        );
      default:
        return false;
    }
  }

  private mapToResponseDto(
    rfc: RecurringFXConversion,
  ): RecurringFXConversionResponseDto {
    return {
      id: rfc.id,
      userId: rfc.userId,
      fromCurrency: rfc.fromCurrency,
      fromAmount: rfc.fromAmount.toString(),
      toCurrency: rfc.toCurrency,
      toAmount: rfc.toAmount.toString(),
      transactionCostCurrency: rfc.transactionCostCurrency,
      transactionCost: rfc.transactionCost.toString(),
      remarks: rfc.remarks,
      tags: rfc.tags,
      frequency: rfc.frequency,
      interval: rfc.interval,
      startDate: rfc.startDate.toISOString(),
      endType: rfc.endType,
      endCount: rfc.endCount,
      endDate: rfc.endDate ? rfc.endDate.toISOString() : null,
      isActive: rfc.isActive,
      lastGeneratedDate: rfc.lastGeneratedDate
        ? rfc.lastGeneratedDate.toISOString()
        : null,
      createdAt: rfc.createdAt.toISOString(),
      updatedAt: rfc.updatedAt.toISOString(),
    };
  }
}
