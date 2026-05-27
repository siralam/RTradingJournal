import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { cashflowEffect } from '../portfolio/write-hooks';
import {
  advanceInZone,
  frequencyToCalendarUnit,
} from '../common/utils/timezone';
import { getUserTimezone } from '../common/utils/user-timezone';
import {
  CreateRecurringCashflowDto,
  UpdateRecurringCashflowDto,
  RecurringCashflowResponseDto,
} from './dto';

type Tx = Prisma.TransactionClient;

@Injectable()
export class RecurringCashflowsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async findAll(userId: string): Promise<RecurringCashflowResponseDto[]> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const recurringCashflows = await this.prisma.recurringCashflow.findMany({
      where: { portfolioId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    // Batch-fetch generated counts for all AFTER_COUNT templates in one query.
    // Counts include generated cashflows even if archived — endCount enforces
    // a hard upper bound on lifetime executions, not currently-live ones.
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
      mapToResponseDto(rc, countMap.get(rc.id) ?? 0),
    );
  }

  async create(
    userId: string,
    dto: CreateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const { template, generatedCount } = await this.prisma.$transaction(
      async (tx) => {
        // Read TZ inside the tx so a concurrent settings PATCH (which
        // may rebase template UTC instants) cannot commit between the
        // TZ read and the template read.
        const timezone = await getUserTimezone(tx, userId);
        const created = await tx.recurringCashflow.create({
          data: {
            portfolioId,
            type: dto.type,
            currency: dto.currency,
            amount: dto.amount,
            remarks: dto.remarks ?? null,
            tags: dto.tags,
            frequency: dto.frequency,
            interval: dto.interval,
            startDate: new Date(dto.startDate),
            endType: dto.endType,
            endCount: dto.endCount ?? null,
            endDate: dto.endDate ? new Date(dto.endDate) : null,
            isActive: dto.isActive ?? true,
            lastGeneratedDate: null,
          },
        });

        let generated = 0;
        if (dto.backfillFromStartDate) {
          generated = await this.backfillCashflows(tx, created, timezone);
        }

        const totalGenerated =
          created.endType === 'AFTER_COUNT'
            ? await tx.cashflow.count({
                where: { recurringCashflowId: created.id },
              })
            : generated;

        return { template: created, generatedCount: totalGenerated };
      },
    );

    return mapToResponseDto(template, generatedCount);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    // Wrap in $transaction so the find-then-update pair is atomic. Without
    // this, a concurrent delete between read and update would resurrect the
    // soft-deleted row.
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.recurringCashflow.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(
          `Recurring cashflow with ID ${id} not found`,
        );
      }

      const updateData: Prisma.RecurringCashflowUpdateInput = {};
      if (dto.type !== undefined) updateData.type = dto.type;
      if (dto.currency !== undefined) updateData.currency = dto.currency;
      if (dto.amount !== undefined) updateData.amount = dto.amount;
      if (dto.remarks !== undefined) updateData.remarks = dto.remarks;
      if (dto.tags !== undefined) updateData.tags = dto.tags;
      if (dto.frequency !== undefined) updateData.frequency = dto.frequency;
      if (dto.interval !== undefined) updateData.interval = dto.interval;
      if (dto.startDate !== undefined)
        updateData.startDate = new Date(dto.startDate);
      if (dto.endType !== undefined) updateData.endType = dto.endType;
      if (dto.endCount !== undefined) updateData.endCount = dto.endCount;
      if (dto.endDate !== undefined) {
        updateData.endDate = dto.endDate ? new Date(dto.endDate) : null;
      }
      if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

      return tx.recurringCashflow.update({ where: { id }, data: updateData });
    });

    return mapToResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.recurringCashflow.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(
          `Recurring cashflow with ID ${id} not found`,
        );
      }

      // Soft-delete the template only. Already-generated Cashflow rows
      // represent real cash movements and stay live. See CLAUDE.md §12.
      await tx.recurringCashflow.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    });
  }

  async regenerate(userId: string): Promise<{ generated: number }> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    return this.prisma.$transaction(async (tx) => {
      // See comment in `create` — TZ read joins the tx snapshot.
      const timezone = await getUserTimezone(tx, userId);
      const recurring = await tx.recurringCashflow.findMany({
        where: { portfolioId, isActive: true, deletedAt: null },
      });

      let totalGenerated = 0;
      const now = new Date();
      for (const rc of recurring) {
        totalGenerated += await this.generateCashflowsForRecurring(
          tx,
          rc,
          now,
          timezone,
        );
      }
      return { generated: totalGenerated };
    });
  }

  // ===========================================================================
  // Private helpers — all run inside the caller's $transaction so the bulk
  // Cashflow inserts and the matching Balance adjustment commit atomically.
  // ===========================================================================

  /**
   * Generate cashflows from `startDate` up to now and apply the cumulative
   * Balance impact in one update. Returns the number of rows created.
   */
  private async backfillCashflows(
    tx: Tx,
    rc: RecurringCashflow,
    timezone: string,
  ): Promise<number> {
    const now = new Date();
    const rows = this.buildOccurrences(
      rc,
      new Date(rc.startDate),
      now,
      0,
      timezone,
    );
    if (rows.length === 0) return 0;
    await this.persistGeneratedCashflows(tx, rc, rows);
    return rows.length;
  }

  /**
   * Generate cashflows from `lastGeneratedDate` up to `upToDate` and apply
   * cumulative Balance impact. Returns the number of rows created.
   */
  private async generateCashflowsForRecurring(
    tx: Tx,
    rc: RecurringCashflow,
    upToDate: Date,
    timezone: string,
  ): Promise<number> {
    const startDate = rc.lastGeneratedDate
      ? new Date(rc.lastGeneratedDate)
      : new Date(rc.startDate);

    // For AFTER_COUNT, seed count with existing rows (including archived) so
    // the cumulative total never exceeds endCount across multiple regenerate
    // runs. Matches legacy behavior.
    let alreadyGenerated = 0;
    if (rc.endType === 'AFTER_COUNT') {
      alreadyGenerated = await tx.cashflow.count({
        where: { recurringCashflowId: rc.id },
      });
    }

    const firstDate = this.getNextOccurrence(startDate, rc, timezone);
    const rows = this.buildOccurrences(
      rc,
      firstDate,
      upToDate,
      alreadyGenerated,
      timezone,
    );
    if (rows.length === 0) return 0;
    await this.persistGeneratedCashflows(tx, rc, rows);
    return rows.length;
  }

  private buildOccurrences(
    rc: RecurringCashflow,
    startInclusive: Date,
    endInclusive: Date,
    seedCount: number,
    timezone: string,
  ): Prisma.CashflowCreateManyInput[] {
    const rows: Prisma.CashflowCreateManyInput[] = [];
    let currentDate = new Date(startInclusive);
    let count = seedCount;

    while (currentDate <= endInclusive) {
      if (this.shouldStopGenerating(rc, currentDate, count)) break;
      rows.push({
        portfolioId: rc.portfolioId,
        type: rc.type,
        date: new Date(currentDate),
        currency: rc.currency,
        amount: rc.amount,
        remarks: rc.remarks,
        tags: rc.tags,
        recurringCashflowId: rc.id,
      });
      count++;
      currentDate = this.getNextOccurrence(currentDate, rc, timezone);
    }
    return rows;
  }

  /**
   * Persists N generated cashflows + applies their cumulative Balance delta.
   * All rows share the template's currency/type/amount, so the per-row
   * `cashflowEffect` is identical and we can multiply once instead of looping.
   */
  private async persistGeneratedCashflows(
    tx: Tx,
    rc: RecurringCashflow,
    rows: Prisma.CashflowCreateManyInput[],
  ): Promise<void> {
    await tx.cashflow.createMany({ data: rows });
    await tx.recurringCashflow.update({
      where: { id: rc.id },
      data: { lastGeneratedDate: rows[rows.length - 1].date },
    });

    const perRowDelta = cashflowEffect(rc);
    if (!perRowDelta.isZero()) {
      await tx.balance.update({
        where: {
          portfolioId_currency: {
            portfolioId: rc.portfolioId,
            currency: rc.currency,
          },
        },
        data: {
          amount: { increment: perRowDelta.times(rows.length) },
        },
      });
    }
  }

  private getNextOccurrence(
    currentDate: Date,
    rc: RecurringCashflow,
    timezone: string,
  ): Date {
    return advanceInZone(
      currentDate,
      rc.interval,
      frequencyToCalendarUnit(rc.frequency),
      timezone,
    );
  }

  private shouldStopGenerating(
    rc: RecurringCashflow,
    currentDate: Date,
    count: number,
  ): boolean {
    switch (rc.endType) {
      case 'NEVER':
        return false;
      case 'AFTER_COUNT':
        return count >= (rc.endCount ?? 0);
      case 'ON_DATE':
        return rc.endDate !== null && currentDate > new Date(rc.endDate);
      default:
        return false;
    }
  }
}

function mapToResponseDto(
  rc: RecurringCashflow,
  generatedCount = 0,
): RecurringCashflowResponseDto {
  const remainingCount =
    rc.endType === 'AFTER_COUNT' && rc.endCount != null
      ? Math.max(0, rc.endCount - generatedCount)
      : null;

  return {
    id: rc.id,
    portfolioId: rc.portfolioId,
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
