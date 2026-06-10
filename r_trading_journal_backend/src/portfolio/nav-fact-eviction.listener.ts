import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import {
  CLOSE_INGESTED_EVENT,
  SPLIT_INGESTED_EVENT,
  FX_INGESTED_EVENT,
  CRYPTO_INGESTED_EVENT,
} from '../historical-data/events';
import type {
  CloseIngestedEvent,
  SplitIngestedEvent,
  FxIngestedEvent,
  CryptoIngestedEvent,
} from '../historical-data/events';
import { evictNavSnapshotsFrom } from './write-hooks/nav-snapshot-evict';

/**
 * Portfolio-side consumer of the historical-data ingestion events that maps
 * each newly ingested FACT (stock close / split / crypto price / FX rate) to
 * the portfolios whose persisted NAV snapshots it stales, and evicts those
 * snapshots from the earliest affected day (design §6.5 — the fact-driven
 * half of date-scoped invalidation; the mutation-driven half lives in the
 * write hooks). Dependency direction stays correct: portfolio depends on
 * historical facts, never the reverse.
 *
 * Reverse-maps deliberately include positions that are now FLAT (unlike
 * `SplitIngestionListener`, which refreshes the denormalized columns of open
 * positions only): a newly ingested past price/split re-values the days a
 * now-closed position was still held, so its portfolio's historical NAV is
 * stale all the same. Soft-deleted entities are excluded — the sweep never
 * reads them.
 *
 * Each portfolio is evicted in its own `$transaction` (the evict's first
 * statement takes the per-portfolio advisory lock, serializing against any
 * in-flight read-path recompute); one portfolio failing is logged and does
 * not block the others.
 *
 * Best-effort by design: the eviction is NOT atomic with the backfill's
 * upsert (it runs after the fact is committed, via a fire-and-forget event).
 * A crash in the gap leaves snapshots stale until the next backfill tick —
 * the 4×/day re-ingest re-emits the event and self-heals.
 *
 * `@nestjs/event-emitter` does NOT await an async `@OnEvent` handler, so
 * every handler body is fully wrapped — a rejection here would otherwise be
 * an unhandled promise rejection the emitter never sees.
 */
@Injectable()
export class NavFactEvictionListener {
  private readonly logger = new Logger(NavFactEvictionListener.name);

  constructor(private readonly prisma: PrismaService) {}

  @OnEvent(CLOSE_INGESTED_EVENT)
  async onCloseIngested(event: CloseIngestedEvent): Promise<void> {
    await this.guarded(`close ${event.ticker}`, async () => {
      const portfolioIds = await this.stockHolderPortfolios(event.ticker);
      await this.evictPortfolios(
        portfolioIds,
        event.earliestDay,
        `close ${event.ticker}`,
      );
    });
  }

  @OnEvent(SPLIT_INGESTED_EVENT)
  async onSplitIngested(event: SplitIngestedEvent): Promise<void> {
    await this.guarded(`split ${event.ticker}`, async () => {
      const portfolioIds = await this.stockHolderPortfolios(event.ticker);
      await this.evictPortfolios(
        portfolioIds,
        event.earliestExDate,
        `split ${event.ticker}`,
      );
    });
  }

  @OnEvent(CRYPTO_INGESTED_EVENT)
  async onCryptoIngested(event: CryptoIngestedEvent): Promise<void> {
    await this.guarded(`crypto ${event.cryptoAssetId}`, async () => {
      const positions = await this.prisma.position.findMany({
        where: {
          assetType: 'CRYPTO',
          deletedAt: null,
          cryptoAssetId: event.cryptoAssetId,
        },
        distinct: ['portfolioId'],
        select: { portfolioId: true },
      });
      await this.evictPortfolios(
        positions.map((p) => p.portfolioId),
        event.earliestDay,
        `crypto ${event.cryptoAssetId}`,
      );
    });
  }

  @OnEvent(FX_INGESTED_EVENT)
  async onFxIngested(event: FxIngestedEvent): Promise<void> {
    await this.guarded(`fx ${event.quote}`, async () => {
      // The BROAD reverse-map: a USD/quote rate participates in the sweep's
      // USD-pivot conversion whenever the quote currency appears on EITHER
      // side — as the portfolio's base, a position's valuation currency
      // (transactions inherit it; CRYPTO values in USD, which never emits),
      // a cashflow's currency, or ANY of an FX conversion's three currency
      // fields (from / to / transactionCost — the cost is a cash delta in
      // its OWN currency, which may differ from both legs). Scanning four
      // tables by currency per event (≤ 7 non-USD currencies × 4 backfill
      // ticks/day) is the accepted cost at the ~100k-user target; eviction
      // itself stays cheap (tail DELETE + watermark lower) and the recompute
      // is lazy on the next read.
      const quote = event.quote;
      const [bases, positions, cashflows, fxConversions] = await Promise.all([
        this.prisma.portfolio.findMany({
          where: { currency: quote },
          select: { id: true },
        }),
        this.prisma.position.findMany({
          where: { deletedAt: null, currency: quote },
          distinct: ['portfolioId'],
          select: { portfolioId: true },
        }),
        this.prisma.cashflow.findMany({
          where: { deletedAt: null, currency: quote },
          distinct: ['portfolioId'],
          select: { portfolioId: true },
        }),
        this.prisma.fXConversion.findMany({
          where: {
            deletedAt: null,
            OR: [
              { fromCurrency: quote },
              { toCurrency: quote },
              { transactionCostCurrency: quote },
            ],
          },
          distinct: ['portfolioId'],
          select: { portfolioId: true },
        }),
      ]);
      const portfolioIds = new Set<string>([
        ...bases.map((p) => p.id),
        ...positions.map((p) => p.portfolioId),
        ...cashflows.map((c) => c.portfolioId),
        ...fxConversions.map((f) => f.portfolioId),
      ]);
      await this.evictPortfolios(
        [...portfolioIds],
        event.earliestDay,
        `fx ${quote}`,
      );
    });
  }

  /**
   * Stock reverse-map: the history key is `canonicalSymbol ?? ticker`, so
   * match either form (legacy rows have null canonicalSymbol) — same matching
   * rule as `SplitIngestionListener`, but WITHOUT the open-quantity filter
   * (see class doc).
   */
  private async stockHolderPortfolios(key: string): Promise<string[]> {
    const positions = await this.prisma.position.findMany({
      where: {
        assetType: 'STOCK',
        deletedAt: null,
        OR: [{ canonicalSymbol: key }, { canonicalSymbol: null, ticker: key }],
      },
      distinct: ['portfolioId'],
      select: { portfolioId: true },
    });
    return positions.map((p) => p.portfolioId);
  }

  private async evictPortfolios(
    portfolioIds: string[],
    day: string,
    context: string,
  ): Promise<void> {
    for (const portfolioId of portfolioIds) {
      try {
        await this.prisma.$transaction((tx) =>
          evictNavSnapshotsFrom(tx, portfolioId, day),
        );
      } catch (err) {
        this.logger.warn(
          `NAV snapshot eviction failed for portfolio ${portfolioId} (${context}, >= ${day}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (portfolioIds.length > 0) {
      this.logger.log(
        `Fact ingested (${context}): evicted NAV snapshots >= ${day} for ${portfolioIds.length} portfolio(s)`,
      );
    }
  }

  /** Containment wrapper — the emitter never awaits us; never let a rejection escape. */
  private async guarded(context: string, body: () => Promise<void>) {
    try {
      await body();
    } catch (err) {
      this.logger.warn(
        `NAV fact-eviction handler failed (${context}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
