import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  Prisma,
  RecurrenceEndType,
  RecurrenceFrequency,
  RecurringFXConversion,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  fxConversionEffects,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import {
  advanceInZone,
  frequencyToCalendarUnit,
} from '../common/utils/timezone';
import { getUserTimezone } from '../common/utils/user-timezone';
import { CreateRecurringFXConversionDto } from './dto/create-recurring-fx-conversion.dto';
import { UpdateRecurringFXConversionDto } from './dto/update-recurring-fx-conversion.dto';

export interface RecurringFXConversionResponseDto {
  id: string;
  portfolioId: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  transactionCostCurrency: string;
  transactionCost: string;
  remarks: string | null;
  tags: string[];
  frequency: RecurrenceFrequency;
  interval: number;
  startDate: string;
  endType: RecurrenceEndType;
  endCount: number | null;
  endDate: string | null;
  isActive: boolean;
  lastGeneratedDate: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * For AFTER_COUNT templates: occurrences still to fire = endCount − already
   * generated (floored at 0). `null` for NEVER / ON_DATE (no count to remain).
   * Mirrors RecurringCashflow so the shared web `recurringDisplay` SSOT can show
   * a "remaining / total" ends pill identically on both pages.
   */
  remainingCount: number | null;
}

type Tx = Prisma.TransactionClient;

// See RecurringCashflowsService for the rationale behind these bounds — the
// two services share the same scheduler design (DECISIONS.md ADR-28).
const MAX_TEMPLATES_PER_PORTFOLIO = 100;
const MAX_GENERATE_PER_RUN = 5000;
const MAX_SKIP_ITERATIONS = 500_000;
const SCAN_BATCH_SIZE = 200;

@Injectable()
export class RecurringFxConversionsService {
  private readonly logger = new Logger(RecurringFxConversionsService.name);
  private isGenerating = false;

  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async findAll(userId: string): Promise<RecurringFXConversionResponseDto[]> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const rows = await this.prisma.recurringFXConversion.findMany({
      where: { portfolioId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    // Batch-fetch generated counts for all AFTER_COUNT templates in one query.
    // Counts include generated conversions even if archived — endCount is a
    // hard upper bound on lifetime executions, not currently-live ones.
    const afterCountIds = rows
      .filter((rfc) => rfc.endType === 'AFTER_COUNT')
      .map((rfc) => rfc.id);

    const countMap = new Map<string, number>();
    if (afterCountIds.length > 0) {
      // portfolioId scope: quota counts must only ever see this portfolio's
      // rows, so a row forged to point at a foreign template can't skew them.
      const grouped = await this.prisma.fXConversion.groupBy({
        by: ['recurringFXConversionId'],
        where: { recurringFXConversionId: { in: afterCountIds }, portfolioId },
        _count: { id: true },
      });
      for (const g of grouped) {
        if (g.recurringFXConversionId) {
          countMap.set(g.recurringFXConversionId, g._count.id);
        }
      }
    }

    return rows.map((rfc) => mapToResponseDto(rfc, countMap.get(rfc.id) ?? 0));
  }

  async create(
    userId: string,
    dto: CreateRecurringFXConversionDto,
  ): Promise<RecurringFXConversionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const { created, generatedCount } = await this.prisma.$transaction(
      async (tx) => {
        const activeCount = await tx.recurringFXConversion.count({
          where: { portfolioId, deletedAt: null },
        });
        if (activeCount >= MAX_TEMPLATES_PER_PORTFOLIO) {
          throw new BadRequestException({
            message: `You can have at most ${MAX_TEMPLATES_PER_PORTFOLIO} recurring FX conversions.`,
            errorCode: 'RECURRING_LIMIT_REACHED',
          });
        }

        // TZ read inside the tx (joins the same snapshot as the template) — the
        // backfill generator advances occurrences in the user's timezone.
        const timezone = await getUserTimezone(tx, userId);
        const now = new Date();
        const startDate = new Date(dto.startDate);

        // backfillFromStartDate → start with a NULL watermark so the generator
        // materialises every occurrence from startDate up to now. Otherwise seed
        // the watermark to "now" for a past-dated startDate so the scheduler is
        // future-only (a future-dated startDate keeps a null watermark so its
        // first occurrence still fires). See DECISIONS.md ADR-28.
        const row = await tx.recurringFXConversion.create({
          data: {
            portfolioId,
            fromCurrency: dto.fromCurrency,
            fromAmount: dto.fromAmount,
            toCurrency: dto.toCurrency,
            transactionCostCurrency: dto.transactionCostCurrency,
            transactionCost: dto.transactionCost,
            remarks: dto.remarks ?? null,
            tags: dto.tags,
            frequency: dto.frequency,
            interval: dto.interval,
            startDate,
            endType: dto.endType,
            endCount: dto.endCount ?? null,
            endDate: dto.endDate ? new Date(dto.endDate) : null,
            isActive: dto.isActive ?? true,
            lastGeneratedDate: dto.backfillFromStartDate
              ? null
              : startDate <= now
                ? now
                : null,
          },
        });

        // Reuse the scheduler's generator for the backfill: with a null
        // watermark it materialises occurrences from startDate to now, deriving
        // each toAmount from the LATEST rate (no historical FX is stored — every
        // backfilled occurrence is valued at today's rate), and advances the
        // watermark. If the rate is unavailable it generates nothing and the
        // null watermark self-heals on the next scheduled tick.
        let generated = 0;
        if (dto.backfillFromStartDate) {
          generated = await this.generateFXConversionsForRecurring(
            tx,
            row,
            now,
            timezone,
          );
        }

        const totalGenerated =
          row.endType === 'AFTER_COUNT'
            ? await tx.fXConversion.count({
                where: { recurringFXConversionId: row.id, portfolioId },
              })
            : generated;

        return { created: row, generatedCount: totalGenerated };
      },
    );

    return mapToResponseDto(created, generatedCount);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateRecurringFXConversionDto,
  ): Promise<RecurringFXConversionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    // $transaction wrap: same race-window argument as RecurringCashflowsService.
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.recurringFXConversion.findUnique({
        where: { id },
      });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(
          `Recurring FX conversion with ID ${id} not found`,
        );
      }

      const updateData: Prisma.RecurringFXConversionUpdateInput = {};
      if (dto.fromCurrency !== undefined)
        updateData.fromCurrency = dto.fromCurrency;
      if (dto.fromAmount !== undefined) updateData.fromAmount = dto.fromAmount;
      if (dto.toCurrency !== undefined) updateData.toCurrency = dto.toCurrency;
      if (dto.transactionCostCurrency !== undefined)
        updateData.transactionCostCurrency = dto.transactionCostCurrency;
      if (dto.transactionCost !== undefined)
        updateData.transactionCost = dto.transactionCost;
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

      return tx.recurringFXConversion.update({
        where: { id },
        data: updateData,
      });
    });
    // generatedCount defaults to 0 here, so for an AFTER_COUNT template that has
    // already fired occurrences this response's remainingCount is transiently
    // high. The web always refetches findAll (which computes the real count via
    // groupBy) after a mutation, so this value is never rendered. Mirrors the
    // recurring-cashflows update path.
    return mapToResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.recurringFXConversion.findUnique({
        where: { id },
      });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(
          `Recurring FX conversion with ID ${id} not found`,
        );
      }

      // Soft-delete the template only. Already-generated FXConversion rows
      // represent real transfers and stay live. See CLAUDE.md §12.
      await tx.recurringFXConversion.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    });
  }

  async regenerate(userId: string): Promise<{ generated: number }> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    return this.prisma.$transaction(async (tx) => {
      // TZ read inside the tx joins the same snapshot as the template
      // reads — guards against a settings-PATCH commit landing between.
      const timezone = await getUserTimezone(tx, userId);
      const recurring = await tx.recurringFXConversion.findMany({
        where: { portfolioId, isActive: true, deletedAt: null },
      });

      let totalGenerated = 0;
      const now = new Date();
      for (const rfc of recurring) {
        totalGenerated += await this.generateFXConversionsForRecurring(
          tx,
          rfc,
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
   * across all portfolios. Missed ticks self-heal on the next run (catch-up
   * from each template's watermark to now). The `isGenerating` guard makes an
   * overrun a no-op rather than a double-run.
   */
  @Cron('0 * * * *', { timeZone: 'UTC' })
  async handleScheduledGeneration(): Promise<void> {
    if (this.isGenerating) {
      this.logger.warn(
        'Previous recurring-FX generation still running; skipping this tick.',
      );
      return;
    }
    this.isGenerating = true;
    try {
      await this.generateDueForAllTemplates();
    } catch (err) {
      this.logger.error(
        'Recurring-FX generation tick failed',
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
        await this.prisma.recurringFXConversion.findMany({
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
            const rfc = await tx.recurringFXConversion.findUnique({
              where: { id: row.id },
            });
            if (!rfc || !rfc.isActive || rfc.deletedAt) return 0;
            const timezone = await getUserTimezone(tx, row.portfolio.userId);
            return this.generateFXConversionsForRecurring(
              tx,
              rfc,
              now,
              timezone,
            );
          });
        } catch (err) {
          failed++;
          this.logger.error(
            `Recurring FX conversion ${row.id} generation failed`,
            err instanceof Error ? err.stack : String(err),
          );
        }
      }

      if (batch.length < SCAN_BATCH_SIZE) break;
    }

    if (generated > 0 || failed > 0) {
      this.logger.log(
        `Recurring FX conversions: processed=${processed} generated=${generated} failed=${failed}`,
      );
    }
    return { processed, generated, failed };
  }

  private async generateFXConversionsForRecurring(
    tx: Tx,
    rfc: RecurringFXConversion,
    upToDate: Date,
    timezone: string,
  ): Promise<number> {
    // For AFTER_COUNT, seed with rows already generated (including archived) so
    // the cumulative total never exceeds endCount across multiple runs.
    let count = 0;
    if (rfc.endType === 'AFTER_COUNT') {
      count = await tx.fXConversion.count({
        where: {
          recurringFXConversionId: rfc.id,
          portfolioId: rfc.portfolioId,
        },
      });
    }

    // Collect the due occurrence DATES first, so we only fetch the FX rate when
    // something is actually due (and never inside the row-building loop).
    const dates: Date[] = [];
    let currentDate = this.firstOccurrenceAfterWatermark(rfc, timezone);

    while (currentDate <= upToDate) {
      if (this.shouldStopGenerating(rfc, currentDate, count)) break;
      if (dates.length >= MAX_GENERATE_PER_RUN) {
        this.logger.warn(
          `Recurring FX conversion ${rfc.id}: hit per-run cap of ${MAX_GENERATE_PER_RUN}; remaining occurrences continue on the next tick.`,
        );
        break;
      }
      dates.push(new Date(currentDate));
      count++;
      currentDate = this.getNextOccurrence(currentDate, rfc, timezone);
    }

    if (dates.length === 0) return 0;

    // The target amount is derived from the LATEST FX rate at generation time —
    // a recurring template can't store a future rate. Every occurrence in this
    // run shares the one current rate, so the per-row Balance delta below still
    // multiplies cleanly (catch-up occurrences are all booked at today's rate —
    // intentional; we never look up per-occurrence-date historical rates). If
    // the rate is unavailable we DEFER: generate nothing, leave the watermark
    // untouched, and retry on the next tick — never fabricate a toAmount
    // (convention 14 / gap-never-fabricate).
    //
    // This resolves INSIDE the tx on purpose: `getFXRates` is Redis-backed and
    // kept warm by the market-data refresh job, so the common case is a sub-ms
    // cache read (only ~9 currencies exist). The cron wraps each template in its
    // own short tx; the rare cold-cache external fetch holding a tx briefly is an
    // accepted trade-off vs. the stale-currency edge a pre-tx resolve would add
    // (the fresh rfc read in the tx is authoritative for the currency pair).
    const toAmount = await this.portfolio.convertAmount(
      rfc.fromAmount,
      rfc.fromCurrency,
      rfc.toCurrency,
    );
    if (toAmount === null) {
      this.logger.warn(
        `Recurring FX conversion ${rfc.id}: FX rate ${rfc.fromCurrency}->${rfc.toCurrency} unavailable; deferring ${dates.length} occurrence(s) to the next tick.`,
      );
      return 0;
    }

    const rows: Prisma.FXConversionCreateManyInput[] = dates.map((date) => ({
      portfolioId: rfc.portfolioId,
      date,
      fromCurrency: rfc.fromCurrency,
      fromAmount: rfc.fromAmount,
      toCurrency: rfc.toCurrency,
      toAmount,
      transactionCostCurrency: rfc.transactionCostCurrency,
      transactionCost: rfc.transactionCost,
      remarks: rfc.remarks,
      tags: rfc.tags,
      recurringFXConversionId: rfc.id,
    }));

    await tx.fXConversion.createMany({ data: rows });
    await tx.recurringFXConversion.update({
      where: { id: rfc.id },
      data: { lastGeneratedDate: rows[rows.length - 1].date },
    });

    // Apply cumulative Balance impact: every generated row shares the same
    // parameters (incl. the one rate-derived toAmount), so each currency's
    // per-row delta multiplies cleanly. `fxConversionEffects` reads toAmount,
    // which the template no longer stores — feed it the computed value.
    const effectSource = {
      fromCurrency: rfc.fromCurrency,
      fromAmount: rfc.fromAmount,
      toCurrency: rfc.toCurrency,
      toAmount,
      transactionCostCurrency: rfc.transactionCostCurrency,
      transactionCost: rfc.transactionCost,
    };
    for (const { currency, delta } of fxConversionEffects(effectSource)) {
      if (delta.isZero()) continue;
      await tx.balance.update({
        where: {
          portfolioId_currency: {
            portfolioId: rfc.portfolioId,
            currency,
          },
        },
        data: { amount: { increment: delta.times(rows.length) } },
      });
    }

    // Generated occurrences change NAV from the earliest one forward. `rows` is
    // ascending and non-empty here (the caller only persists a non-empty batch).
    await evictNavSnapshotsFrom(
      tx,
      rfc.portfolioId,
      earliestAffectedDay(rows.map((r) => new Date(r.date))),
    );

    return rows.length;
  }

  /**
   * First grid occurrence to (potentially) generate. See the matching method
   * in RecurringCashflowsService for the full rationale: occurrences anchor on
   * `startDate`; a watermark fast-forwards past handled occurrences; a null
   * watermark starts at `startDate` so a future-dated template still fires.
   */
  private firstOccurrenceAfterWatermark(
    rfc: RecurringFXConversion,
    timezone: string,
  ): Date {
    let occ = new Date(rfc.startDate);
    if (rfc.lastGeneratedDate) {
      const watermark = new Date(rfc.lastGeneratedDate);
      let iterations = 0;
      while (occ <= watermark) {
        occ = this.getNextOccurrence(occ, rfc, timezone);
        if (++iterations > MAX_SKIP_ITERATIONS) {
          this.logger.warn(
            `Recurring FX conversion ${rfc.id}: watermark fast-forward exceeded ${MAX_SKIP_ITERATIONS} iterations; check interval/startDate.`,
          );
          break;
        }
      }
    }
    return occ;
  }

  private getNextOccurrence(
    currentDate: Date,
    rfc: RecurringFXConversion,
    timezone: string,
  ): Date {
    return advanceInZone(
      currentDate,
      rfc.interval,
      frequencyToCalendarUnit(rfc.frequency),
      timezone,
    );
  }

  private shouldStopGenerating(
    rfc: RecurringFXConversion,
    currentDate: Date,
    count: number,
  ): boolean {
    switch (rfc.endType) {
      case 'NEVER':
        return false;
      case 'AFTER_COUNT':
        return count >= (rfc.endCount ?? 0);
      case 'ON_DATE':
        return rfc.endDate !== null && currentDate > new Date(rfc.endDate);
      default:
        return false;
    }
  }
}

function mapToResponseDto(
  rfc: RecurringFXConversion,
  generatedCount = 0,
): RecurringFXConversionResponseDto {
  const remainingCount =
    rfc.endType === 'AFTER_COUNT' && rfc.endCount != null
      ? Math.max(0, rfc.endCount - generatedCount)
      : null;

  return {
    id: rfc.id,
    portfolioId: rfc.portfolioId,
    fromCurrency: rfc.fromCurrency,
    fromAmount: rfc.fromAmount.toString(),
    toCurrency: rfc.toCurrency,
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
    remainingCount,
  };
}
