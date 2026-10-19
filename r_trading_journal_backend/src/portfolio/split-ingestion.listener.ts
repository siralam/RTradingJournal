import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SPLIT_INGESTED_EVENT } from '../historical-data/events';
import type { SplitIngestedEvent } from '../historical-data/events';
import { recomputePositionDenormalized } from './write-hooks/position-hooks';

/**
 * Portfolio-side consumer of the historical-data `split.ingested` event
 * (design §6.2). Keeps the dependency pointing the correct way: portfolio
 * depends on historical facts, never the reverse — historical-data emits and
 * has no knowledge of positions.
 *
 * When a split is ingested every *open* position holding that ticker must
 * refresh its denormalized columns (quantity / average cost) so the
 * open-positions view reflects the split immediately, not only on the user's
 * next trade. Each position is recomputed in its own transaction (the
 * recompute re-reads the now-current stock_split_history). Best-effort: one
 * position failing is logged and does not block the others — the next
 * transaction-write recompute or the next idempotent backfill tick self-heals.
 *
 * `@nestjs/event-emitter` does NOT await an async `@OnEvent` handler, so the
 * whole body must be self-contained: an *unguarded* rejection here would be
 * an unhandled promise rejection (the emitter never sees it). The entire
 * handler is therefore wrapped — every failure path is logged, never thrown.
 */
@Injectable()
export class SplitIngestionListener {
  private readonly logger = new Logger(SplitIngestionListener.name);

  constructor(private readonly prisma: PrismaService) {}

  @OnEvent(SPLIT_INGESTED_EVENT)
  async onSplitIngested(event: SplitIngestedEvent): Promise<void> {
    const key = event.ticker;
    try {
      // `key` is the stock_split_history ticker = `canonicalSymbol ?? ticker`;
      // match positions on either form (legacy rows have null canonicalSymbol).
      const positions = await this.prisma.position.findMany({
        where: {
          assetType: 'STOCK',
          deletedAt: null,
          currentQuantity: { not: new Prisma.Decimal(0) },
          OR: [
            { canonicalSymbol: key },
            { canonicalSymbol: null, ticker: key },
          ],
        },
        select: { id: true },
      });

      for (const p of positions) {
        try {
          await this.prisma.$transaction((txc) =>
            recomputePositionDenormalized(txc, p.id),
          );
        } catch (err) {
          this.logger.warn(
            `Split recompute failed for position ${p.id} (${key}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (positions.length > 0) {
        this.logger.log(
          `Split ingested for ${key}: recomputed ${positions.length} open position(s)`,
        );
      }
    } catch (err) {
      // The emitter does not await this handler — never let a rejection
      // escape. Self-heals on the next txn-write recompute / backfill tick.
      this.logger.warn(
        `Split-ingested handler failed for ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
