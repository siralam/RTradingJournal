import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  cashflowEffect,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import {
  collectDueOccurrences,
  MAX_GENERATE_PER_RUN,
  MAX_SKIP_ITERATIONS,
} from '../common/utils/recurrence';
import { getUserTimezone } from '../common/utils/user-timezone';
import {
  CreateRecurringCashflowDto,
  UpdateRecurringCashflowDto,
  RecurringCashflowResponseDto,
} from './dto';

type Tx = Prisma.TransactionClient;

// Max non-deleted recurring templates a single portfolio may hold. Bounds the
// scheduled-generation scan fan-out and the shift-on-TZ-change loop (CLAUDE.md
// §11). Enforced at create time. See DECISIONS.md ADR-28.
const MAX_TEMPLATES_PER_PORTFOLIO = 100;

// Templates scanned per page by the scheduled global generation.
const SCAN_BATCH_SIZE = 200;

@Injectable()
export class RecurringCashflowsService {
  private readonly logger = new Logger(RecurringCashflowsService.name);
  private isGenerating = false;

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
      // portfolioId scope: quota counts must only ever see this portfolio's
      // rows, so a row forged to point at a foreign template can't skew them.
      const rows = await this.prisma.cashflow.groupBy({
        by: ['recurringCashflowId'],
        where: { recurringCashflowId: { in: afterCountIds }, portfolioId },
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
        const activeCount = await tx.recurringCashflow.count({
          where: { portfolioId, deletedAt: null },
        });
        if (activeCount >= MAX_TEMPLATES_PER_PORTFOLIO) {
          throw new BadRequestException({
            message: `You can have at most ${MAX_TEMPLATES_PER_PORTFOLIO} recurring cashflows.`,
            errorCode: 'RECURRING_LIMIT_REACHED',
          });
        }

        // Read TZ inside the tx so a concurrent settings PATCH (which
        // may rebase template UTC instants) cannot commit between the
        // TZ read and the template read.
        const timezone = await getUserTimezone(tx, userId);
        const now = new Date();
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

        // backfillFromStartDate → the row was created with a NULL watermark, so
        // the scheduler's own generator materialises every occurrence from
        // startDate up to now (same unified path the FX twin uses).
        let generated = 0;
        if (dto.backfillFromStartDate) {
          generated = await this.generateCashflowsForRecurring(
            tx,
            created,
            now,
            timezone,
          );
        } else if (created.startDate <= now) {
          // No backfill requested: seed the generation watermark to "now" so
          // the scheduler only ever materialises occurrences AFTER creation
          // (future-only). Without this, a past-dated startDate would make the
          // first scheduled tick retroactively fill every missed occurrence. A
          // future-dated startDate keeps a null watermark so its first
          // occurrence (at startDate) still fires. See DECISIONS.md ADR-28.
          await tx.recurringCashflow.update({
            where: { id: created.id },
            data: { lastGeneratedDate: now },
          });
          created.lastGeneratedDate = now;
        }

        const totalGenerated =
          created.endType === 'AFTER_COUNT'
            ? await tx.cashflow.count({
                where: { recurringCashflowId: created.id, portfolioId },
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
  // Scheduled generation — runs for ALL users (see DECISIONS.md ADR-28).
  // ===========================================================================

  /**
   * Hourly tick: materialise every due occurrence for every active template,
   * across all portfolios. Missed ticks (e.g. server downtime) self-heal — the
   * next successful run generates everything from each template's watermark up
   * to now. The `isGenerating` guard turns an overrun into a no-op rather than
   * a double-run (single API instance, so no distributed lock needed).
   */
  @Cron('0 * * * *', { timeZone: 'UTC' })
  async handleScheduledGeneration(): Promise<void> {
    if (this.isGenerating) {
      this.logger.warn(
        'Previous recurring-cashflow generation still running; skipping this tick.',
      );
      return;
    }
    this.isGenerating = true;
    try {
      await this.generateDueForAllTemplates();
    } catch (err) {
      this.logger.error(
        'Recurring-cashflow generation tick failed',
        err instanceof Error ? err.stack : String(err),
      );
    } finally {
      this.isGenerating = false;
    }
  }

  /**
   * Walk every active, non-deleted template in id-ordered batches and generate
   * its due occurrences. Each template runs in its own $transaction so one
   * failure is isolated (logged + counted) instead of rolling back the batch.
   */
  async generateDueForAllTemplates(
    now: Date = new Date(),
  ): Promise<{ processed: number; generated: number; failed: number }> {
    let cursor: string | null = null;
    let processed = 0;
    let generated = 0;
    let failed = 0;

    for (;;) {
      // Explicit annotation: the Prisma type-graph (deeper since the StockAsset
      // ↔ Exchange relation landed) tips this nested-select + cursor-spread
      // findMany into a TS7022 circular-`any` inference without it.
      const batch: { id: string; portfolio: { userId: string } }[] =
        await this.prisma.recurringCashflow.findMany({
          where: { isActive: true, deletedAt: null },
          orderBy: { id: 'asc' },
          take: SCAN_BATCH_SIZE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: { id: true, portfolio: { select: { userId: true } } },
        });
      if (batch.length === 0) break;
      cursor = batch[batch.length - 1].id;

      for (const row of batch) {
        processed++;
        try {
          generated += await this.prisma.$transaction(async (tx) => {
            const rc = await tx.recurringCashflow.findUnique({
              where: { id: row.id },
            });
            if (!rc || !rc.isActive || rc.deletedAt) return 0;
            const timezone = await getUserTimezone(tx, row.portfolio.userId);
            return this.generateCashflowsForRecurring(tx, rc, now, timezone);
          });
        } catch (err) {
          failed++;
          this.logger.error(
            `Recurring cashflow ${row.id} generation failed`,
            err instanceof Error ? err.stack : String(err),
          );
        }
      }

      if (batch.length < SCAN_BATCH_SIZE) break;
    }

    if (generated > 0 || failed > 0) {
      this.logger.log(
        `Recurring cashflows: processed=${processed} generated=${generated} failed=${failed}`,
      );
    }
    return { processed, generated, failed };
  }

  // ===========================================================================
  // Private helpers — all run inside the caller's $transaction so the bulk
  // Cashflow inserts and the matching Balance adjustment commit atomically.
  // ===========================================================================

  /**
   * Generate cashflows from the watermark up to `upToDate` and apply the
   * cumulative Balance impact. Returns the number of rows created. Walk/stop
   * rules live in `common/utils/recurrence.ts` (shared with the FX twin).
   */
  private async generateCashflowsForRecurring(
    tx: Tx,
    rc: RecurringCashflow,
    upToDate: Date,
    timezone: string,
  ): Promise<number> {
    // For AFTER_COUNT, seed count with existing rows (including archived) so
    // the cumulative total never exceeds endCount across multiple runs.
    let alreadyGenerated = 0;
    if (rc.endType === 'AFTER_COUNT') {
      alreadyGenerated = await tx.cashflow.count({
        where: { recurringCashflowId: rc.id, portfolioId: rc.portfolioId },
      });
    }

    const { dates, hitRunCap, hitSkipCap } = collectDueOccurrences(
      rc,
      timezone,
      { seedCount: alreadyGenerated, upTo: upToDate },
    );
    if (hitSkipCap) {
      this.logger.warn(
        `Recurring cashflow ${rc.id}: watermark fast-forward exceeded ${MAX_SKIP_ITERATIONS} iterations; check interval/startDate.`,
      );
    }
    if (hitRunCap) {
      this.logger.warn(
        `Recurring cashflow ${rc.id}: hit per-run cap of ${MAX_GENERATE_PER_RUN}; remaining occurrences continue on the next tick.`,
      );
    }
    if (dates.length === 0) return 0;

    const rows: Prisma.CashflowCreateManyInput[] = dates.map((date) => ({
      portfolioId: rc.portfolioId,
      type: rc.type,
      date,
      currency: rc.currency,
      amount: rc.amount,
      remarks: rc.remarks,
      tags: rc.tags,
      recurringCashflowId: rc.id,
    }));
    await this.persistGeneratedCashflows(tx, rc, rows);
    return rows.length;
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

    // Generated occurrences change NAV from the earliest one forward. `rows` is
    // ascending and non-empty (callers guarantee it; see `lastGeneratedDate`).
    await evictNavSnapshotsFrom(
      tx,
      rc.portfolioId,
      earliestAffectedDay(rows.map((r) => new Date(r.date))),
    );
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
