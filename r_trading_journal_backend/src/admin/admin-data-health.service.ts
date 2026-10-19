import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { serializeDecimal } from '../common/decimal';
import { getStockBenchmarks } from '../common/benchmarks';
import {
  UNRECONCILED_PROVISIONAL_DAYS,
  unreconciledProvisionalWhere,
} from '../historical-data/provisional-close.rules';
import {
  AdminUnreconciledClosesQueryDto,
  AdminUnreconciledClosesResponseDto,
} from './dto/admin-data-health.dto';

/**
 * The admin console's "Data health" list (ADR-76).
 *
 * A provisional close is our own post-session live price, written because the
 * provider had not published its settled bar yet. The backfill replaces it the
 * moment the real bar arrives. A row that is STILL provisional after
 * `UNRECONCILED_PROVISIONAL_DAYS` means the provider never sent that bar — the
 * symbol probably has a problem worth checking.
 *
 * Read straight from `stock_price_history`, with no table of its own: the
 * provisional row already IS the durable record, and it drops off this list by
 * itself when the settled bar lands. A separate "alerts" table would be a
 * second copy that could disagree with the first.
 */
@Injectable()
export class AdminDataHealthService {
  constructor(private readonly prisma: PrismaService) {}

  async getUnreconciledCloses(
    query: AdminUnreconciledClosesQueryDto,
    now: Date = new Date(),
  ): Promise<AdminUnreconciledClosesResponseDto> {
    // The one shared rule — the sweep's log alarm embeds the same fragment.
    const unreconciled = unreconciledProvisionalWhere(now);
    const skip = (query.page - 1) * query.pageSize;

    const [rows, totals] = await Promise.all([
      // Uses the `idx_stock_price_provisional` partial index on ("date").
      this.prisma.$queryRaw<
        Array<{
          ticker: string;
          date: Date;
          close: Prisma.Decimal;
          currency: string;
        }>
      >`
        SELECT "ticker", "date", "close", "currency"
        FROM "stock_price_history"
        WHERE ${unreconciled}
        ORDER BY "date" DESC, "ticker" ASC
        LIMIT ${query.pageSize} OFFSET ${skip}
      `,
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS "count"
        FROM "stock_price_history"
        WHERE ${unreconciled}
      `,
    ]);

    const positionCounts = await this.countPositions(rows.map((r) => r.ticker));

    const benchmarks = new Set<string>(getStockBenchmarks());
    const totalItems = Number(totals[0]?.count ?? 0n);

    return {
      thresholdDays: UNRECONCILED_PROVISIONAL_DAYS,
      data: rows.map((r) => ({
        ticker: r.ticker,
        date: r.date.toISOString().slice(0, 10),
        close: serializeDecimal(r.close),
        currency: r.currency,
        // A key absent from the grouped result has no positions: a genuine 0.
        positionCount: positionCounts.get(r.ticker) ?? 0,
        isBenchmark: benchmarks.has(r.ticker),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.pageSize)),
      },
    };
  }

  /**
   * Positions per history key, for one page of keys, in ONE grouped query.
   * (A per-row subquery would read the whole `Position` table once per listed
   * row.) It still scans `Position` once per page load — no index covers these
   * columns — which is acceptable for an admin-only screen. Matches on `COALESCE("canonicalSymbol", "ticker")` — the same key the
   * backfill and the sweep write history under.
   */
  private async countPositions(
    keys: readonly string[],
  ): Promise<Map<string, number>> {
    if (keys.length === 0) return new Map();
    const unique = [...new Set(keys)];
    const counts = await this.prisma.$queryRaw<
      Array<{ key: string; count: number }>
    >`
      SELECT COALESCE("canonicalSymbol", "ticker") AS "key", COUNT(*)::int AS "count"
      FROM "Position"
      WHERE "assetType" = 'STOCK'
        AND "deletedAt" IS NULL
        AND (
          "canonicalSymbol" = ANY(${unique}::text[])
          OR ("canonicalSymbol" IS NULL AND "ticker" = ANY(${unique}::text[]))
        )
      GROUP BY 1
    `;
    return new Map(counts.map((c) => [c.key, c.count]));
  }
}
