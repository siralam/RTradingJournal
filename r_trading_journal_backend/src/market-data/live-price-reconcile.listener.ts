import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CLOSE_INGESTED_EVENT } from '../historical-data/events';
import type { CloseIngestedEvent } from '../historical-data/events';
import { isStockMarketOpen, liveTradingDayUtc } from './market-hours';
import { isoDay } from '../common/nearest-prior-resolver';
import {
  STOCK_PRICE_CACHE_TTL_SECONDS,
  stockPriceCacheKey,
} from './stock-price-cache';

/**
 * Shape of the live stock price cached under `price:STOCK:<ticker>` by
 * `StockRefreshService.fetchAndCache`. The heal path rebuilds the object rather
 * than spreading the parsed value, so a field added to the cached shape later
 * would be dropped on reconcile — keep this in sync if that shape grows.
 */
interface CachedStockPrice {
  ticker: string;
  assetType: 'STOCK';
  price?: number;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  previousClose?: number | null;
  change?: number | null;
  changePercent?: number | null;
  updatedAt?: string;
}

/**
 * Market-data consumer of the historical-data `close.ingested` event. Heals a
 * **stale live price** off-hours (DECISIONS.md ADR-36).
 *
 * The live Redis price is whatever the refresh loop last fetched. If that loop
 * stopped before the official close settled (server restart mid-afternoon, a
 * deploy around the close, a provider that froze on an intraday print), Redis
 * keeps a mid-session price instead of the settled close. Every reader of the
 * live price — a position's `currentPrice` / NAV, a benchmark's window-end —
 * then sees a wrong value; the benchmark case is especially visible because its
 * entry price comes from the settled `stock_price_history` while its window-end
 * comes from the stale live cache, producing a spurious return.
 *
 * The historical backfill is the authority for settled closes. When it ingests
 * them this listener reconciles the live cache to the latest settled close,
 * subject to two guards:
 *
 *   1. **Market closed** — `isStockMarketOpen(ticker, currency)` must be false
 *      (session resolved from the ticker's exchange suffix, currency only as
 *      the legacy fallback — ADR-55). During a session (and its 2h post-close
 *      grace) the live refresh holds the freshest intraday price; overwriting
 *      it with a settled close would roll the price backwards. Only off-hours
 *      is the settled close the most current value.
 *   2. **No regress** — the latest settled-close date must be ≥ the live price's
 *      own trading day (`liveTradingDayUtc(updatedAt, …)` — wrap-aware: for a
 *      midnight-wrapping session a price captured in the pre-midnight arm
 *      belongs to the NEXT UTC day's bar, so the raw UTC day would under-count
 *      by one and let this heal regress a fresh intraday price to the prior
 *      session's close). Guards the gap where a market has closed for the day
 *      but the backfill has not yet ingested *today's* close: we must not
 *      replace today's (still-fresh, captured during grace) live price with
 *      yesterday's settled close. A snapshot with no `updatedAt` (the live
 *      writer always sets it; only some other/legacy writer would not) has an
 *      unknown trading day, so the no-regress guard cannot run — the safe
 *      default there is to NOT heal.
 *
 * Only an **existing** live key is touched — a ticker nobody holds (and that is
 * not in the live-refreshed benchmark whitelist) never gets a cache entry
 * materialised here. The write is idempotent: a live price already equal to the
 * settled close is left untouched.
 *
 * `@nestjs/event-emitter` does not await an async `@OnEvent` handler, so the
 * whole body is wrapped — an unguarded rejection would be an unhandled promise
 * rejection. Every failure path is logged, never thrown; the next backfill tick
 * self-heals.
 */
@Injectable()
export class LivePriceReconcileListener {
  private readonly logger = new Logger(LivePriceReconcileListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @OnEvent(CLOSE_INGESTED_EVENT)
  async onCloseIngested(event: CloseIngestedEvent): Promise<void> {
    const { ticker, currency } = event;
    try {
      // Guard 1 — during a session + grace the live refresh owns the price.
      // `ticker` is the canonicalSymbol when resolved (the event contract), so
      // its suffix identifies the exchange; currency is the legacy fallback.
      if (isStockMarketOpen(ticker, currency)) return;

      // Only heal an existing live key; never materialise one for an unheld
      // ticker.
      const redisKey = stockPriceCacheKey(ticker);
      const raw = await this.redis.get(redisKey);
      if (!raw) return;
      const live = JSON.parse(raw) as CachedStockPrice;

      // The no-regress guard (Guard 2) needs the live price's own trading day to
      // know it is not rolling a *newer* price backward. Without `updatedAt`
      // that day is unknown, so the safe default is to NOT heal — overwriting a
      // price of unknown vintage with an arbitrary settled close could itself be
      // a regress. The live writer always stamps `updatedAt`, so this only
      // suppresses snapshots from some other/legacy writer, never normal ones.
      if (!live.updatedAt) return;

      // Latest two settled closes: the current value + the prior day, so
      // `change` / `previousClose` can be recomputed on the settled basis.
      const rows = await this.prisma.$queryRaw<
        Array<{ date: Date; close: Prisma.Decimal }>
      >`
        SELECT "date", "close"
        FROM "stock_price_history"
        WHERE "ticker" = ${ticker}
        ORDER BY "date" DESC
        LIMIT 2
      `;
      if (rows.length === 0) return;
      const latest = rows[0];
      const latestDay = isoDay(latest.date);

      // Guard 2 — never roll the live price back to an older trading day than
      // it already reflects. (`updatedAt` presence is enforced above.)
      // Wrap-aware: for a midnight-wrapping session, a snapshot stamped in the
      // pre-midnight arm belongs to the NEXT UTC day's bar (see market-hours).
      const liveDay = liveTradingDayUtc(
        new Date(live.updatedAt),
        ticker,
        currency,
      );
      if (latestDay < liveDay) return;

      const settledClose = latest.close.toNumber();
      // Idempotent: already on the settled close, nothing to do.
      if (live.price === settledClose) return;

      // Recompute change vs the prior settled close; null (never fabricated 0)
      // when there is no prior day to compare against.
      const prior = rows[1] ?? null;
      const previousClose = prior ? prior.close.toNumber() : null;
      const change =
        previousClose !== null ? settledClose - previousClose : null;
      const changePercent =
        previousClose !== null && previousClose !== 0
          ? (change! / previousClose) * 100
          : null;

      // Rebuild the snapshot. A settled-close reconciliation knows only the
      // close — the intraday open/high/low are dropped (null, never carried
      // stale from the mid-session snapshot). `updatedAt` is anchored to the
      // close day so the trading-day comparison above stays meaningful and a
      // "last refreshed" display reflects the real basis, not the heal time.
      const healed: CachedStockPrice = {
        ticker: live.ticker,
        assetType: 'STOCK',
        price: settledClose,
        open: null,
        high: null,
        low: null,
        previousClose,
        change,
        changePercent,
        updatedAt: `${latestDay}T00:00:00.000Z`,
      };
      await this.redis.set(
        redisKey,
        JSON.stringify(healed),
        STOCK_PRICE_CACHE_TTL_SECONDS,
      );
      this.logger.log(
        `Reconciled stale live price for ${ticker} → settled close ${settledClose} (${latestDay})`,
      );
    } catch (err) {
      this.logger.warn(
        `Live-price reconcile failed for ${ticker}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
