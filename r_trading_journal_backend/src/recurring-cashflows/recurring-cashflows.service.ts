import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateRecurringCashflowDto,
  UpdateRecurringCashflowDto,
  RecurringCashflowResponseDto,
} from './dto';

@Injectable()
export class RecurringCashflowsService {
  constructor(private prisma: PrismaService) {}

  async findAll(userId: string): Promise<RecurringCashflowResponseDto[]> {
    const recurringCashflows = await this.prisma.recurringCashflow.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    // Batch-fetch generated counts for all AFTER_COUNT templates in one query
    const afterCountIds = recurringCashflows
      .filter((rc) => rc.endType === 'AFTER_COUNT')
      .map((rc) => rc.id);

    const countMap = new Map<string, number>();
    if (afterCountIds.length > 0) {
      const rows = await this.prisma.cashflow.groupBy({
        by: ['recurringCashflowId'],
        where: { recurringCashflowId: { in: afterCountIds } },
        _count: { id: true },
      });
      for (const row of rows) {
        if (row.recurringCashflowId) {
          countMap.set(row.recurringCashflowId, row._count.id);
        }
      }
    }

    return recurringCashflows.map((rc) =>
      this.mapToResponseDto(rc, countMap.get(rc.id) ?? 0),
    );
  }

  async create(
    userId: string,
    createDto: CreateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    const recurringCashflow = await this.prisma.recurringCashflow.create({
      data: {
        type: createDto.type,
        currency: createDto.currency,
        amount: createDto.amount,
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

    if (createDto.backfillFromStartDate) {
      await this.backfillCashflows(recurringCashflow);
    }

    const generatedCount =
      recurringCashflow.endType === 'AFTER_COUNT'
        ? await this.prisma.cashflow.count({
            where: { recurringCashflowId: recurringCashflow.id },
          })
        : 0;

    return this.mapToResponseDto(recurringCashflow, generatedCount);
  }

  async update(
    id: string,
    userId: string,
    updateDto: UpdateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    // Verify ownership
    const recurringCashflow = await this.prisma.recurringCashflow.findUnique({
      where: { id },
    });

    if (!recurringCashflow) {
      throw new NotFoundException(`Recurring cashflow with ID ${id} not found`);
    }

    if (recurringCashflow.userId !== userId) {
      throw new NotFoundException(`Recurring cashflow with ID ${id} not found`);
    }

    // Build update data
    const updateData: Prisma.RecurringCashflowUpdateInput = {};

    if (updateDto.type !== undefined) {
      updateData.type = updateDto.type;
    }
    if (updateDto.currency !== undefined) {
      updateData.currency = updateDto.currency;
    }
    if (updateDto.amount !== undefined) {
      updateData.amount = updateDto.amount;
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

    const updated = await this.prisma.recurringCashflow.update({
      where: { id },
      data: updateData,
    });

    return this.mapToResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const recurringCashflow = await this.prisma.recurringCashflow.findUnique({
      where: { id },
    });

    if (!recurringCashflow) {
      throw new NotFoundException(`Recurring cashflow with ID ${id} not found`);
    }

    if (recurringCashflow.userId !== userId) {
      throw new NotFoundException(`Recurring cashflow with ID ${id} not found`);
    }

    // Delete recurring cashflow
    await this.prisma.recurringCashflow.delete({
      where: { id },
    });
  }

  async regenerate(userId: string): Promise<{ generated: number }> {
    // Get all active recurring cashflows for the user
    const recurringCashflows = await this.prisma.recurringCashflow.findMany({
      where: {
        userId,
        isActive: true,
      },
    });

    let totalGenerated = 0;
    const now = new Date();

    for (const rc of recurringCashflows) {
      const generated = await this.generateCashflowsForRecurring(rc, now);
      totalGenerated += generated;
    }

    return { generated: totalGenerated };
  }

  private async backfillCashflows(
    recurringCashflow: RecurringCashflow,
  ): Promise<void> {
    const now = new Date();
    const cashflowsToCreate: Prisma.CashflowCreateManyInput[] = [];
    let currentDate = new Date(recurringCashflow.startDate);
    let count = 0;

    while (currentDate <= now) {
      if (this.shouldStopGenerating(recurringCashflow, currentDate, count)) {
        break;
      }

      cashflowsToCreate.push({
        userId: recurringCashflow.userId,
        type: recurringCashflow.type,
        date: new Date(currentDate),
        currency: recurringCashflow.currency,
        amount: recurringCashflow.amount,
        remarks: recurringCashflow.remarks,
        tags: recurringCashflow.tags,
        recurringCashflowId: recurringCashflow.id,
      });

      count++;
      currentDate = this.getNextOccurrence(currentDate, recurringCashflow);
    }

    if (cashflowsToCreate.length === 0) return;

    await this.prisma.cashflow.createMany({ data: cashflowsToCreate });
    await this.prisma.recurringCashflow.update({
      where: { id: recurringCashflow.id },
      data: {
        lastGeneratedDate: cashflowsToCreate[cashflowsToCreate.length - 1].date,
      },
    });
  }

  private async generateCashflowsForRecurring(
    recurringCashflow: RecurringCashflow,
    upToDate: Date,
  ): Promise<number> {
    const startDate = recurringCashflow.lastGeneratedDate
      ? new Date(recurringCashflow.lastGeneratedDate)
      : new Date(recurringCashflow.startDate);

    const cashflowsToCreate: Prisma.CashflowCreateManyInput[] = [];
    let currentDate = this.getNextOccurrence(startDate, recurringCashflow);

    // For AFTER_COUNT, seed count with cashflows already generated so the
    // cumulative total never exceeds endCount across backfill + regenerate runs.
    let count = 0;
    if (recurringCashflow.endType === 'AFTER_COUNT') {
      count = await this.prisma.cashflow.count({
        where: { recurringCashflowId: recurringCashflow.id },
      });
    }

    // Generate cashflows up to the current date
    while (currentDate <= upToDate) {
      // Check if we should stop based on end conditions
      if (this.shouldStopGenerating(recurringCashflow, currentDate, count)) {
        break;
      }

      cashflowsToCreate.push({
        userId: recurringCashflow.userId,
        type: recurringCashflow.type,
        date: currentDate,
        currency: recurringCashflow.currency,
        amount: recurringCashflow.amount,
        remarks: recurringCashflow.remarks,
        tags: recurringCashflow.tags,
        recurringCashflowId: recurringCashflow.id,
      });

      count++;
      currentDate = this.getNextOccurrence(currentDate, recurringCashflow);
    }

    // Create all cashflows in a transaction
    if (cashflowsToCreate.length > 0) {
      await this.prisma.cashflow.createMany({
        data: cashflowsToCreate,
      });

      // Update lastGeneratedDate
      await this.prisma.recurringCashflow.update({
        where: { id: recurringCashflow.id },
        data: {
          lastGeneratedDate:
            cashflowsToCreate[cashflowsToCreate.length - 1].date,
        },
      });
    }

    return cashflowsToCreate.length;
  }

  private getNextOccurrence(
    currentDate: Date,
    recurringCashflow: RecurringCashflow,
  ): Date {
    const next = new Date(currentDate);

    switch (recurringCashflow.frequency) {
      case 'DAILY':
        next.setDate(next.getDate() + recurringCashflow.interval);
        break;
      case 'WEEKLY':
        next.setDate(next.getDate() + 7 * recurringCashflow.interval);
        break;
      case 'MONTHLY':
        next.setMonth(next.getMonth() + recurringCashflow.interval);
        break;
      case 'YEARLY':
        next.setFullYear(next.getFullYear() + recurringCashflow.interval);
        break;
    }

    return next;
  }

  private shouldStopGenerating(
    recurringCashflow: RecurringCashflow,
    currentDate: Date,
    count: number,
  ): boolean {
    switch (recurringCashflow.endType) {
      case 'NEVER':
        return false;
      case 'AFTER_COUNT':
        return count >= (recurringCashflow.endCount ?? 0);
      case 'ON_DATE':
        return (
          recurringCashflow.endDate !== null &&
          currentDate > new Date(recurringCashflow.endDate)
        );
      default:
        return false;
    }
  }

  private mapToResponseDto(
    rc: RecurringCashflow,
    generatedCount = 0,
  ): RecurringCashflowResponseDto {
    const remainingCount =
      rc.endType === 'AFTER_COUNT' && rc.endCount != null
        ? Math.max(0, rc.endCount - generatedCount)
        : null;

    return {
      id: rc.id,
      userId: rc.userId,
      type: rc.type,
      currency: rc.currency,
      amount: rc.amount.toString(),
      remarks: rc.remarks,
      tags: rc.tags,
      frequency: rc.frequency,
      interval: rc.interval,
      startDate: rc.startDate.toISOString(),
      endType: rc.endType,
      endCount: rc.endCount,
      endDate: rc.endDate ? rc.endDate.toISOString() : null,
      isActive: rc.isActive,
      lastGeneratedDate: rc.lastGeneratedDate
        ? rc.lastGeneratedDate.toISOString()
        : null,
      createdAt: rc.createdAt.toISOString(),
      updatedAt: rc.updatedAt.toISOString(),
      remainingCount,
    };
  }
}
