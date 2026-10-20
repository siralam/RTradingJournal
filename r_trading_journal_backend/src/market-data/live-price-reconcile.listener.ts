import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CLOSE_INGESTED_EVENT } from '../historical-data/events';
import type { CloseIngestedEvent } from '../historical-data/events';
import { isStockMarketOpen, liveTradingDayUtc } from './market-hours';
import { isoDay } from '../common/nearest-prior-resolver';
import {
  STOCK_PRICE_CACHE_TTL_SECONDS,
  parseCachedStockPrice,
  stockPriceCacheKey,
} from './stock-price-cache';
import type { StockPriceRecord } from './stock-price-cache';
import { Decimal } from '../common/decimal';

/**
 * Market-data consumer of the historical-data `close.ingested` event. Heals a
 * **stale live price** off-hours (see below for the rejected alternatives).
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
 *      the legacy fallback). During a session (and its 2h post-close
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
 *      yesterday's settled close. The trading day is read from the PROVIDER's
 *      vintage (`providerAsOf`) rather than our fetch time, falling back to
 *      `updatedAt` only for records written before that field existed. A
 *      snapshot carrying neither has an unknown trading day, so the no-regress
 *      guard cannot run — the safe default there is to NOT heal.
 *
 * Rejected alternatives: (a) a read-side guard in `benchmark-price.service`
 * (prefer the settled close when the market is closed) — it fixes only the
 * benchmark, not the position's own `currentPrice` / NAV, and brings back the
 * benchmark currency-awareness that was removed on purpose; (b) a plain
 * time-since-`updatedAt` threshold — it fires every weekend, because Friday's
 * correct close is about 2 days old by Sunday (the real question is "did a
 * close happen after `updatedAt`", which needs the market schedule); (c) doing
 * nothing — there is then no self-heal for a deploy at the close, provider lag
 * or a Redis flush.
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
      // Guard 0 — a PROVISIONAL ingest (ADR-76) is this cache's own live price
      // on its way into history. Healing from it would overwrite an honest
      // record with a re-derived copy of itself, trading a real `providerAsOf`
      // for the day-granular midnight anchor below. Nothing to reconcile to:
      // the provider has not spoken yet.
      if (event.provisional === true) return;

      // Guard 1 — during a session + grace the live refresh owns the price.
      // `ticker` is the canonicalSymbol when resolved (the event contract), so
      // its suffix identifies the exchange; currency is the legacy fallback.
      if (isStockMarketOpen(ticker, currency)) return;

      // Only heal an existing live key; never materialise one for an unheld
      // ticker. `ticker` is the history key (`canonicalSymbol ?? ticker`),
      // which is also the live cache key — the two share one listing rule
      // (ADR-76 amendment), so this reads the listing's own price.
      const redisKey = stockPriceCacheKey(ticker);
      const raw = await this.redis.get(redisKey);
      if (!raw) return;
      // Shared ingress: normalises an absent field (a record written before the
      // field existed) to `null`, so the two flavours of "unknown" cannot be
      // told apart by accident downstream.
      const live = parseCachedStockPrice(raw);
      if (!live) return;

      // The no-regress guard (Guard 2) needs the live price's own trading day to
      // know it is not rolling a *newer* price backward.
      //
      // `providerAsOf` (when the price was PRINTED) answers that; `updatedAt`
      // (when we fetched) only approximates it and is exactly wrong in the case
      // this guard exists for — a refresh that kept polling a provider frozen
      // on a stale print advances `updatedAt` every 60s while the price stands
      // still. Prefer the honest vintage; fall back to the fetch time whenever
      // it is absent — which is NOT only pre-deploy records: a provider that
      // supplies no vintage yields null too, and that case got more common when
      // the `Date.now()` fabrication was removed. The fallback is safe in the
      // direction that matters: `updatedAt` is always >= the true print time, so
      // the derived day can only be too LATE, which biases towards not healing.
      // Neither present → vintage unknown, and the safe default is to NOT heal.
      const vintage = live.providerAsOf ?? live.updatedAt;
      if (!vintage) return;

      // Latest two SETTLED closes: the current value + the prior day, so
      // `change` / `previousClose` can be recomputed on the settled basis.
      //
      // `isProvisional = false` is load-bearing, not defensive. A provisional
      // row (ADR-76) is this very cache's own live price written into history;
      // without the filter the heal reads it straight back and overwrites the
      // record with it, replacing the honest `providerAsOf` with the heal's
      // day-granular midnight anchor and recomputing `change` against a basis
      // that may itself be provisional. The result is indistinguishable from a
      // real reconciliation, and the idempotence check below (`live.price ===
      // settledClose`) hides the loop except when a later tick has moved the
      // price — i.e. exactly when it does damage. This listener reconciles to
      // the PROVIDER's authority; our own estimate is not that.
      const rows = await this.prisma.$queryRaw<
        Array<{ date: Date; close: Decimal }>
      >`
        SELECT "date", "close"
        FROM "stock_price_history"
        WHERE "ticker" = ${ticker} AND "isProvisional" = false
        ORDER BY "date" DESC
        LIMIT 2
      `;
      if (rows.length === 0) return;
      const latest = rows[0];
      const latestDay = isoDay(latest.date);

      // Guard 2 — never roll the live price back to an older trading day than
      // it already reflects. (Vintage presence is enforced above.)
      // Wrap-aware: for a midnight-wrapping session, a snapshot stamped in the
      // pre-midnight arm belongs to the NEXT UTC day's bar (see market-hours).
      const liveDay = liveTradingDayUtc(new Date(vintage), ticker, currency);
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
      const healed: StockPriceRecord = {
        ticker: live.ticker,
        // The key this record lives under IS the listing (the history key), so
        // the healed record states it — including when it heals a record
        // written before the field existed.
        listing: ticker,
        assetType: 'STOCK',
        price: settledClose,
        // A settled-close reconciliation knows only the close. Every other
        // observation is dropped EXPLICITLY rather than carried stale from the
        // mid-session snapshot — the record type requires each one, so a future
        // field cannot be forgotten here and silently read as absent data.
        open: null,
        high: null,
        low: null,
        volume: null,
        latestTradingDay: null,
        previousClose,
        change,
        changePercent,
        updatedAt: `${latestDay}T00:00:00.000Z`,
        // The healed value IS the settled close for `latestDay`, so its
        // vintage is that day — not the heal time. Anchoring both stamps keeps
        // the provisional-close writer (ADR-76) idempotent: it derives the bar
        // day from `providerAsOf`, lands on `latestDay`, finds the settled row
        // already there and does nothing. A heal-time vintage would instead
        // point at today and invite a bar for a session this price never
        // belonged to.
        //
        // Midnight UTC round-trips back to `latestDay` through
        // `liveTradingDayUtc`, and by structure rather than by luck of the
        // window table: `belongsToNextUtcDay` fires only when
        // `openMin > closeMin`, and `closeMin >= 0` forces `openMin >= 1`, so
        // `minutes = 0` can never satisfy `minutes >= openMin` for ANY wrapping
        // window — including one added later. Asserted through the shared
        // function in the spec, because reading this vintage as exchange-local
        // instead would put every Americas venue on the previous local day.
        providerAsOf: `${latestDay}T00:00:00.000Z`,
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
