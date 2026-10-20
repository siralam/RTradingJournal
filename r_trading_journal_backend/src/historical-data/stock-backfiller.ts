import { Injectable, Logger } from '@nestjs/common';
import { BackfillAssetClass, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetBackfiller,
  BackfillResult,
  BackfillWatermark,
  BACKFILL_HORIZON,
  DAY_MS,
  UPSERT_CHUNK,
  HORIZON_TOLERANCE_DAYS,
  RESUME_OVERLAP_DAYS,
} from './asset-backfiller.interface';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  YahooProvider,
  DailyBar,
  SplitEvent,
  DividendEvent,
} from '../market-data/providers/yahoo.provider';
import {
  SPLIT_INGESTED_EVENT,
  SplitIngestedEvent,
  CLOSE_INGESTED_EVENT,
  CloseIngestedEvent,
} from './events';
import { getStockBenchmarks } from '../common/benchmarks';
import {
  isStockMarketOpen,
  liveTradingDayUtc,
} from '../market-data/market-hours';
import {
  hasVenueSuffix,
  usClassShareDashForm,
} from '../market-data/symbol-venue';
import { stockListingSymbol } from '../market-data/stock-price-cache';

const YAHOO_SOURCE = 'yahoo';

/**
 * Stock price + split backfill. One Yahoo `v8/finance/chart` call yields raw
 * daily closes, the quote currency, and split events together (design §4).
 *
 * The backfill key / `stock_price_history.ticker` is the exchange-qualified
 * `canonicalSymbol` when present, else the user-facing `ticker` — the same
 * identifier sent to Yahoo and the form the design's "symbol incl. exchange
 * suffix" intends. Phase 5 (NAV sweep) consumes by this key.
 */
@Injectable()
export class StockBackfiller implements AssetBackfiller {
  readonly assetClass = BackfillAssetClass.STOCK;
  private readonly logger = new Logger(StockBackfiller.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly yahoo: YahooProvider,
    private readonly events: EventEmitter2,
  ) {}

  async discoverKeys(): Promise<string[]> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK', deletedAt: null },
      select: { ticker: true, canonicalSymbol: true },
    });
    const keys = new Set<string>();
    for (const p of positions) {
      // The listing rule shared with the live cache key: the heal event this
      // key rides on is used to find the live record, so the two must never
      // derive it differently (ADR-76 amendment).
      keys.add(stockListingSymbol(p));
    }
    // Always include benchmark ETFs so the equity-curve / position-vs-benchmark
    // comparison has prices ready regardless of whether anyone holds the
    // symbol. Yahoo accepts these bare US tickers (no exchange suffix).
    // Holdings-only backfill was rejected: a first opt-in would hit a "building
    // history" gap exactly when the user wants the comparison.
    for (const b of getStockBenchmarks()) {
      keys.add(b);
    }
    return [...keys];
  }

  async backfillKey(
    key: string,
    watermark: BackfillWatermark,
  ): Promise<BackfillResult> {
    const today = new Date();
    const from = watermark.latestFilled
      ? new Date(
          Math.max(
            BACKFILL_HORIZON.getTime(),
            watermark.latestFilled.getTime() - RESUME_OVERLAP_DAYS * DAY_MS,
          ),
        )
      : BACKFILL_HORIZON;

    // The Yahoo QUERY symbol can differ from the storage key: a dotted US
    // class share whose suffix collides with a venue code ("MKC.V" — NYSE
    // class share, `V` = TSX Venture) is string-undecidable, so the stored
    // venue decides and the dash form Yahoo wants is passed in directly
    // (see symbol-venue.ts). Storage (bars/splits/dividends/events) always uses `key`.
    // The non-colliding class shares ("BRK.B") need nothing here —
    // `toYahooSymbol` inside the provider translates them from the string.
    const querySymbol = await this.resolveYahooQuerySymbol(key);
    const history = await this.yahoo.getDailyHistory(querySymbol, from, today);

    // Splits are idempotent and rare — always upsert whatever Yahoo returned
    // for the window, independent of whether price bars exist. Ingesting a
    // split must recompute the denormalized columns of every open position
    // holding this ticker (design §6.2 — second recompute trigger alongside
    // the transaction-driven one).
    if (history.splits.length > 0) {
      await this.upsertSplits(key, history.splits);
      // Announce the fact; portfolio subscribes and recomputes affected
      // positions. historical-data stays a pure fact store with no knowledge
      // of positions (design §6.2 — decoupled via domain event).
      this.events.emit(SPLIT_INGESTED_EVENT, {
        ticker: key,
        earliestExDate: history.splits.map((s) => s.date).sort()[0],
      } satisfies SplitIngestedEvent);
    }

    // Drop any bar for a session that has NOT closed yet.
    //
    // Yahoo's 1d series includes an in-progress candle whose `close` is the
    // last trade, not the official close. Nothing here used to notice, and the
    // partial simply got corrected on a later tick — but the cron does run
    // inside live sessions (`deferStock` only defers the US venue, so the 00:02
    // UTC tick lands two minutes into Tokyo's session), and with ADR-76 the
    // stakes changed: this path now stamps `isProvisional = false`, so writing
    // a partial here asserts it is settled. That claim would let an intraday
    // price age into the 30-day immutable-fact cache TTL, and would overwrite a
    // correctly-flagged provisional bar with a WORSE value.
    //
    // A venue is mid-session exactly when `isStockMarketOpen` says so (padded
    // close + 2h grace), and the session it is trading is `liveTradingDayUtc`
    // of now — the same wrap-aware attribution the rest of the system uses, so
    // ASX/NZX sessions that straddle UTC midnight are handled without a second
    // rule. Once the market is closed, that day's bar IS settled and is kept.
    // `key` is the canonical symbol, so its exchange suffix resolves the
    // session on its own; the provider's reported currency is passed only as
    // market-hours' documented legacy fallback. Taken from the
    // response rather than the resolved `currency` below, which is not
    // computed until after the empty-bars branch.
    const venueCurrency = history.currency ?? null;
    // ONE clock read for the whole decision. Two (or one per bar, as the filter
    // callback would do) can straddle a UTC midnight and keep or drop a bar
    // inconsistently with the gate that admitted it.
    const at = new Date();
    const sessionDay = liveTradingDayUtc(at, key, venueCurrency);
    const settledBars = isStockMarketOpen(key, venueCurrency, at)
      ? history.bars.filter((b) => b.date < sessionDay)
      : history.bars;

    if (settledBars.length === 0) {
      // The provider HAS data, we just dropped all of it as unsettled (a fresh
      // key whose only bar is the session currently trading — an IPO's first
      // day, or a first sight of a symbol mid-session).
      //
      // This must NOT settle the key. `processKey` records DONE or EXHAUSTED
      // with `latestFilled` left null, and the settled re-claim branch
      // compares `latestFilled < …`, which is UNKNOWN against NULL in SQL — so
      // the row would be dropped from every future claim and the key would be
      // permanently dead. Throwing returns it to PENDING, which is exactly the
      // retry semantics wanted; by the next tick the session has usually
      // closed. Checked BEFORE the watermark branch below, because that branch
      // is the safe no-op case (a key already caught up to today).
      if (!watermark.latestFilled && history.bars.length > 0) {
        throw new Error(
          `Only unsettled session bars for ${key} (${history.bars.length} bar(s), ` +
            'none from a closed session) — deferring rather than settling a key ' +
            'with no coverage, which the settled re-claim query could never match',
        );
      }
      if (watermark.latestFilled) {
        return {
          earliestFilled: watermark.earliestFilled,
          latestFilled: watermark.latestFilled,
          exhausted:
            (watermark.earliestFilled?.getTime() ?? 0) >
            BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS,
        };
      }
      this.logger.warn(`No Yahoo price history for ${key}`);
      return { earliestFilled: null, latestFilled: null, exhausted: true };
    }

    const currency = history.currency ?? (await this.fallbackCurrency(key));
    if (!currency) {
      // Bars exist but no currency could be resolved. Returning a clean
      // result would mark the key DONE with zero rows written and it would
      // never resume (watermark unchanged, skipDuplicates blocks re-enqueue).
      // Throw so the orchestrator returns it to PENDING and retries later.
      throw new Error(
        `No quote currency for ${key} (Yahoo meta + position fallback both empty)`,
      );
    }

    await this.upsertBars(key, currency, settledBars);

    // Dividends (benchmark total return, ADR-47). Stored in the SEPARATE
    // `dividend_history` table — NOT the `stock_split_history` table — so they
    // never enter the split-only NAV sweep / position recompute, and cannot double-count a
    // user's journaled DIVIDEND transactions. No domain event is emitted: a
    // benchmark dividend changes no NAV and triggers no position recompute
    // (positions use journaled dividends, not auto-ingested ones). Upserted
    // alongside the bars so the quote currency is resolved and the reinvestment
    // base (the raw closes) lands in the same pass. Asymmetry vs splits (which
    // upsert BEFORE the empty-bars early-return): a dividend needs the resolved
    // currency and has no reinvestment base without closes, so a bars-empty pass
    // skips it — self-healing, since a later pass that returns bars re-upserts
    // the same window idempotently (always true for the always-backfilled
    // benchmark whitelist).
    if (history.dividends.length > 0) {
      await this.upsertDividends(key, currency, history.dividends);
    }

    const dates = settledBars.map((b) => b.date).sort();

    // Announce settled closes so market-data can heal a stale live price (an
    // intraday snapshot frozen before the official close settled) off-hours
    // (see the listener doc comment), and so portfolio can evict NAV snapshots from the
    // earliest ingested bar date. historical-data stays a pure fact store —
    // decoupled via domain event.
    this.events.emit(CLOSE_INGESTED_EVENT, {
      ticker: key,
      currency,
      earliestDay: dates[0],
    } satisfies CloseIngestedEvent);
    const runEarliest = new Date(`${dates[0]}T00:00:00.000Z`);
    const runLatest = new Date(`${dates[dates.length - 1]}T00:00:00.000Z`);
    const overallEarliest = watermark.earliestFilled
      ? new Date(
          Math.min(watermark.earliestFilled.getTime(), runEarliest.getTime()),
        )
      : runEarliest;
    const exhausted =
      overallEarliest.getTime() >
      BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS;

    this.logger.log(
      `Stock backfill ${key}: ${history.bars.length} days ${dates[0]}..${dates[dates.length - 1]}, ${history.splits.length} split(s)` +
        (exhausted ? ' (provider horizon reached)' : ''),
    );
    return {
      earliestFilled: runEarliest,
      latestFilled: runLatest,
      exhausted,
    };
  }

  /**
   * The symbol to send Yahoo for `key`. Only a venue-suffixed key can hide a
   * US class share (`V` collision), so only that shape pays the one
   * indexed StockAsset lookup: stored venue `US` + a dot ⇒ Yahoo's dash form.
   * Everything else returns the key unchanged (`toYahooSymbol` handles the
   * string-provable translations — HK padding, non-colliding class shares).
   */
  private async resolveYahooQuerySymbol(key: string): Promise<string> {
    if (!hasVenueSuffix(key)) return key;
    const asset = await this.prisma.stockAsset.findUnique({
      where: { canonicalSymbol: key },
      select: { exchange: { select: { exchangeCode: true } } },
    });
    if (asset?.exchange?.exchangeCode === 'US') {
      return usClassShareDashForm(key);
    }
    return key;
  }

  private async fallbackCurrency(key: string): Promise<string | null> {
    const pos = await this.prisma.position.findFirst({
      where: {
        assetType: 'STOCK',
        deletedAt: null,
        OR: [{ canonicalSymbol: key }, { ticker: key }],
      },
      select: { currency: true },
    });
    return pos?.currency ?? null;
  }

  private async upsertBars(
    ticker: string,
    currency: string,
    bars: DailyBar[],
  ): Promise<void> {
    // Decimal contract: `b.close` is already a plain decimal string from the
    // provider layer — bound as a string and explicitly cast `::numeric` into
    // numeric(65,30), never an IEEE-754 number. The cast is required: a bound
    // string is a `text` parameter and Postgres will not implicitly coerce
    // text → numeric in this INSERT context. Splits are corrected on the
    // quantity side (design §6), not by rewriting price.
    for (let i = 0; i < bars.length; i += UPSERT_CHUNK) {
      const chunk = bars.slice(i, i + UPSERT_CHUNK);
      await this.prisma.$executeRaw`
        INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
        VALUES ${Prisma.join(
          chunk.map(
            (b) =>
              Prisma.sql`(${ticker}, ${b.date}::date, ${b.close}::numeric, ${currency}, false)`,
          ),
        )}
        ON CONFLICT ("ticker", "date")
        DO UPDATE SET "close" = EXCLUDED."close",
                      "currency" = EXCLUDED."currency",
                      -- Clearing this is the other half of ADR-76 and is easy
                      -- to forget: without it a provisional row that the
                      -- settled close has already corrected stays flagged
                      -- forever, and any future reader of the marker (the
                      -- planned staleness alarm) reports a problem that no
                      -- longer exists. Bars reaching here are settled because
                      -- backfillKey drops any whose session is still open —
                      -- that filter is what makes this false honest.
                      "isProvisional" = false
      `;
    }
  }

  private async upsertSplits(
    ticker: string,
    splits: SplitEvent[],
  ): Promise<void> {
    // One round trip per split is intentional: splits are rare (typically 0–2
    // per ticker per backfill window), so this is negligible versus the
    // chunked price upserts — not worth batching.
    for (const s of splits) {
      await this.prisma.$executeRaw`
        INSERT INTO "stock_split_history" ("ticker", "exDate", "ratio", "source")
        VALUES (${ticker}, ${s.date}::date, ${s.ratio}::numeric, ${YAHOO_SOURCE})
        ON CONFLICT ("ticker", "exDate")
        DO UPDATE SET "ratio" = EXCLUDED."ratio", "source" = EXCLUDED."source"
      `;
    }
  }

  private async upsertDividends(
    ticker: string,
    currency: string,
    dividends: DividendEvent[],
  ): Promise<void> {
    // Like splits: dividends are rare (≤ a few per ticker per backfill window),
    // so one round trip each is negligible vs the chunked price upserts — not
    // worth batching. Decimal contract: `d.amount` is already a plain decimal
    // string from the provider layer — bound as a string and cast `::numeric`
    // into numeric(65,30), never an IEEE-754 number. The raw close stays
    // immutable (ADR-25); the dividend is reinvested at READ time (ADR-47).
    for (const d of dividends) {
      await this.prisma.$executeRaw`
        INSERT INTO "dividend_history" ("ticker", "exDate", "amount", "currency", "source")
        VALUES (${ticker}, ${d.date}::date, ${d.amount}::numeric, ${currency}, ${YAHOO_SOURCE})
        ON CONFLICT ("ticker", "exDate")
        DO UPDATE SET "amount" = EXCLUDED."amount", "currency" = EXCLUDED."currency", "source" = EXCLUDED."source"
      `;
    }
  }
}
