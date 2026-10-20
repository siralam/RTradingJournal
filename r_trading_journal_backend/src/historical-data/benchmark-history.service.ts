import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Decimal } from '../common/decimal';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { isCryptoBenchmark, SupportedBenchmark } from '../common/benchmarks';
import { parseDayParam } from '../common/day-param';
import {
  buildNearestPriorResolver,
  isoDay,
} from '../common/nearest-prior-resolver';
import { serializeDecimal } from '../common/decimal';
import { cumulativeSplitRatio } from '../common/splits';
import { buildTotalReturnFactor } from '../common/total-return';
import { BenchmarkHistorySeriesDto } from './dto/benchmark-history.dto';

// Same ~100y pathological-range guard as `GET /portfolio/nav/history` — the
// two endpoints are consumed together by the performance chart, so they must
// accept the same windows.
const MAX_RANGE_DAYS = 100 * 366;

// A live today-point may only EXTEND a series whose last settled close is recent
// (≤ this many calendar days stale). Beyond it the backfill is genuinely behind,
// and splicing a live price would draw a misleading flat line with a jump across
// the data gap — better to leave the honest gap (the line ends at its last
// settled close). 7 = headroom over the longest regular market closure (~4
// trading days), the same rationale as the chart's pre-window baseline buffer.
const LIVE_TERMINAL_MAX_STALE_DAYS = 7;

// Stock closes are loaded from this many calendar days BEFORE the window start
// so the total-return calculator can resolve the prior close of a dividend whose
// ex-date is the first in-window trading day (its prior trading day can fall
// before `from` across a weekend/holiday). 10 comfortably covers the longest
// regular market closure. Buffer rows feed the prior-close resolver only — they
// are never emitted as chart points.
const TR_PRIOR_CLOSE_BUFFER_DAYS = 10;

/**
 * Read path for daily benchmark close series, backing the dashboard
 * performance chart.
 *
 * Serves the settled history from the backfilled fact tables
 * (`stock_price_history` / `crypto_price_history`). The benchmark whitelist is
 * always discovered by the daily backfill regardless of holdings (see
 * `stock-backfiller.ts` / `crypto-backfiller.ts`), so in steady state the data
 * is present; a still-backfilling symbol simply yields fewer (or zero) points —
 * a genuine gap, never a fabricated value.
 *
 * When the window ends **today**, each series that already has ≥1 settled close
 * is given a live intraday terminal point read from the live Redis price cache
 * (`getSeries` → {@link spliceLiveTerminal}), so the chart's benchmark lines
 * reach the same right edge as the portfolio line (whose today-point is the
 * live NAV). Market open → the point moves intraday; market closed → the live
 * cache has been healed to the last settled close, so the line goes
 * flat through the weekend/holiday — a real carry-forward, never a fabricated
 * value. This is a Redis read of an already-fetched price, not a live provider
 * call. The line ends at the live intraday price on purpose: the owner wants
 * "how am I doing vs SPY right now". Carrying a real reconciled close flat
 * through a weekend is carry-forward of a fact, not fabrication.
 *
 * Stock closes are **total-return** at compute time (`DECISIONS.md` ADR-47):
 * the immutable raw close is split-adjusted onto the `to`-day basis (ADR-25/26,
 * `cumulativeSplitRatio`) AND multiplied by a dividend-reinvestment factor
 * (`common/total-return.ts`, `buildTotalReturnFactor`) so the line's % change
 * includes reinvested dividends. This matches the dashboard's portfolio + tag-
 * basket lines, which already include journaled dividends, so the
 * comparison is total-return on both sides. The stored raw close stays
 * immutable; both adjustments are read-time only. Crypto closes are raw USD
 * consolidated prices (no splits, no dividends). The consumer renders unit-less
 * % returns, so per-symbol quote currency is irrelevant (see benchmark-price.service.ts).
 */
@Injectable()
export class BenchmarkHistoryService {
  private readonly logger = new Logger(BenchmarkHistoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
  ) {}

  /**
   * Validate the `[from, to]` window (strict calendar dates, `from <= to`,
   * `to` not in the future, pathological-span guard). Both required — the
   * chart always knows its window.
   */
  resolveRange(from: string, to: string): { fromDay: string; toDay: string } {
    const today = isoDay(new Date());
    const toDay = parseDayParam(to, 'to');
    if (toDay > today) {
      throw new BadRequestException('`to` cannot be in the future');
    }
    const fromDay = parseDayParam(from, 'from');
    if (fromDay > toDay) {
      throw new BadRequestException('`from` must be on or before `to`');
    }
    const spanDays =
      (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) /
      86_400_000;
    if (spanDays > MAX_RANGE_DAYS) {
      throw new BadRequestException(
        `Requested range too large (max ${MAX_RANGE_DAYS} days)`,
      );
    }
    return { fromDay, toDay };
  }

  /**
   * Daily close series for each requested symbol over `[fromDay, toDay]`,
   * ascending, in request order (first occurrence wins for duplicates).
   */
  async getSeries(
    symbols: readonly SupportedBenchmark[],
    fromDay: string,
    toDay: string,
  ): Promise<BenchmarkHistorySeriesDto[]> {
    const unique = [...new Set(symbols)];
    const stockSymbols = unique.filter((s) => !isCryptoBenchmark(s));
    const cryptoSymbols = unique.filter((s) => isCryptoBenchmark(s));

    const fromBound = new Date(`${fromDay}T00:00:00.000Z`);
    const toBound = new Date(`${toDay}T23:59:59.999Z`);
    // Stock closes load from a pre-window buffer so the total-return calculator
    // can resolve the prior close of a dividend whose ex-date is the first
    // in-window trading day. Buffer rows feed the resolver only, never emitted.
    const bufferBound = new Date(fromBound);
    bufferBound.setUTCDate(
      bufferBound.getUTCDate() - TR_PRIOR_CLOSE_BUFFER_DAYS,
    );

    // Crypto benchmark symbol → canonical CryptoAsset id (ADR-23). Unresolved
    // (no row synced yet) → empty series for that symbol (a genuine gap).
    const cryptoAssetIdBySymbol = new Map<string, string>();
    if (cryptoSymbols.length > 0) {
      const assets = await this.prisma.cryptoAsset.findMany({
        where: { symbol: { in: cryptoSymbols } },
        select: { id: true, symbol: true },
      });
      for (const a of assets) cryptoAssetIdBySymbol.set(a.symbol, a.id);
    }
    const cryptoAssetIds = [...cryptoAssetIdBySymbol.values()];

    const [stockRows, cryptoRows, splitRows, dividendRows] = await Promise.all([
      stockSymbols.length > 0
        ? this.prisma.stockPriceHistory.findMany({
            // `bufferBound` (not `fromBound`): include pre-window closes so an
            // early-window dividend's prior close is resolvable. Pre-window rows
            // are filtered out of the emitted points below.
            where: {
              ticker: { in: stockSymbols },
              date: { gte: bufferBound, lte: toBound },
            },
            select: { ticker: true, date: true, close: true },
            orderBy: { date: 'asc' },
          })
        : Promise.resolve(
            [] as Array<{ ticker: string; date: Date; close: Decimal }>,
          ),
      cryptoAssetIds.length > 0
        ? this.prisma.cryptoPriceHistory.findMany({
            where: {
              cryptoAssetId: { in: cryptoAssetIds },
              date: { gte: fromBound, lte: toBound },
            },
            select: { cryptoAssetId: true, date: true, priceUsd: true },
            orderBy: { date: 'asc' },
          })
        : Promise.resolve(
            [] as Array<{
              cryptoAssetId: string;
              date: Date;
              priceUsd: Decimal;
            }>,
          ),
      // Only splits with exDay in `(fromDay, toDay]` can affect an in-window
      // close: anything earlier is already baked into every in-window raw
      // close (post-split basis), anything later is outside the comparison.
      stockSymbols.length > 0
        ? this.prisma.stockSplitHistory.findMany({
            where: {
              ticker: { in: stockSymbols },
              exDate: { gt: fromBound, lte: toBound },
            },
            select: { ticker: true, exDate: true, ratio: true },
          })
        : Promise.resolve(
            [] as Array<{ ticker: string; exDate: Date; ratio: Decimal }>,
          ),
      // Dividends with ex-date in `(fromDay, toDay]` (total return, ADR-47).
      // Half-open like splits: a dividend ON `fromDay` is part of the re-base
      // baseline and excluded. Earlier dividends cancel in the chart's re-base.
      stockSymbols.length > 0
        ? this.prisma.dividendHistory.findMany({
            where: {
              ticker: { in: stockSymbols },
              exDate: { gt: fromBound, lte: toBound },
            },
            select: { ticker: true, exDate: true, amount: true },
          })
        : Promise.resolve(
            [] as Array<{ ticker: string; exDate: Date; amount: Decimal }>,
          ),
    ]);

    const splitsByTicker = new Map<
      string,
      Array<{ exDay: string; ratio: Decimal }>
    >();
    for (const r of splitRows) {
      const list = splitsByTicker.get(r.ticker) ?? [];
      list.push({ exDay: isoDay(r.exDate), ratio: r.ratio });
      splitsByTicker.set(r.ticker, list);
    }

    // Per-ticker total-return factor (ADR-47). The nearest-prior RAW-close
    // resolver is built over ALL loaded stock rows (incl. the pre-window
    // buffer) so a dividend's prior close resolves even before `fromDay`.
    const closeResolver = buildNearestPriorResolver(
      stockRows.map((r) => ({
        key: r.ticker,
        day: isoDay(r.date),
        value: r.close,
      })),
    );
    const dividendsByTicker = new Map<
      string,
      Array<{ exDay: string; amount: Decimal }>
    >();
    for (const d of dividendRows) {
      const list = dividendsByTicker.get(d.ticker) ?? [];
      list.push({ exDay: isoDay(d.exDate), amount: d.amount });
      dividendsByTicker.set(d.ticker, list);
    }
    const trByTicker = new Map<string, (day: string) => Decimal>();
    let skippedDividends = 0;
    for (const ticker of stockSymbols) {
      const { factorAt, skipped } = buildTotalReturnFactor(
        dividendsByTicker.get(ticker) ?? [],
        (day) => closeResolver(ticker, day),
        fromDay,
      );
      trByTicker.set(ticker, factorAt);
      skippedDividends += skipped;
    }
    if (skippedDividends > 0) {
      // Honest under-count, never a fabricated yield (convention 14): a dividend whose
      // prior close is missing is dropped from the TR factor. Expected-rare
      // (deep benchmark backfill + the pre-window buffer); logged for ops.
      this.logger.warn(
        `Benchmark total-return: skipped ${skippedDividends} dividend(s) with no resolvable prior close — TR slightly understated for [${fromDay}, ${toDay}]`,
      );
    }

    const pointsBySymbol = new Map<
      string,
      Array<{ date: string; close: string }>
    >();
    for (const s of unique) pointsBySymbol.set(s, []);

    for (const row of stockRows) {
      const day = isoDay(row.date);
      // Buffer rows (before `fromDay`) feed the prior-close resolver only.
      if (day < fromDay) continue;
      // Total-return close (ADR-47): split-adjust the raw close onto the `toDay`
      // basis (stored close stays immutable — ADR-25/26), then multiply by the
      // dividend-reinvestment factor. Order is independent (both are multipliers).
      let close = row.close;
      const ratio = cumulativeSplitRatio(
        splitsByTicker.get(row.ticker) ?? [],
        day,
        toDay,
      );
      if (!ratio.isZero() && !ratio.equals(1)) {
        close = close.div(ratio);
      }
      const trFactor = trByTicker.get(row.ticker);
      if (trFactor) close = close.times(trFactor(day));
      pointsBySymbol.get(row.ticker)?.push({
        date: day,
        close: serializeDecimal(close),
      });
    }

    const symbolByCryptoAssetId = new Map<string, string>();
    for (const [symbol, id] of cryptoAssetIdBySymbol) {
      symbolByCryptoAssetId.set(id, symbol);
    }
    for (const row of cryptoRows) {
      const symbol = symbolByCryptoAssetId.get(row.cryptoAssetId);
      if (symbol === undefined) continue;
      pointsBySymbol.get(symbol)?.push({
        date: isoDay(row.date),
        close: serializeDecimal(row.priceUsd),
      });
    }

    // Live intraday terminal — only when the window ends today (a past `to`,
    // e.g. a custom range, has no "today" to splice).
    if (toDay === isoDay(new Date())) {
      await this.spliceLiveTerminal(
        unique,
        pointsBySymbol,
        stockSymbols,
        cryptoAssetIdBySymbol,
        toDay,
        trByTicker,
      );
    }

    return unique.map((symbol) => ({
      symbol,
      points: pointsBySymbol.get(symbol) ?? [],
    }));
  }

  /**
   * Splice a live "today" close into each series that already has ≥1 settled
   * close in the window. Live values are read from the Redis price cache via
   * {@link MarketDataService.getBatchPriceDetails} (`timeoutMs = 0` →
   * non-blocking, a missing price is simply absent, never a 503).
   *
   * No split adjustment is applied (`toDay === today`, so the live quote is
   * already on today's split basis), BUT today's **total-return factor IS**
   * applied (ADR-47): in-window dividends are baked into every settled close via
   * `factorAt(day)`, so the live today-point must be scaled by `factorAt(today)`
   * to land on the same TR series — otherwise the right-edge point would drop
   * back to a bare price level. Crypto benchmarks have no dividends (factor 1).
   *
   * - **≥1 settled close required** — a series still backfilling (zero in-window
   *   closes) has no prior close to re-base against, so it gets NO live point (a
   *   lone today-point would render a misleading flat 0%). It stays a gap.
   * - **Missing live price** — the series is left ending at its last settled
   *   close (current behaviour), never a fabricated value.
   * - **Replace, don't duplicate** — once today's settled close has landed in
   *   the table, its row is overwritten with the live value rather than emitting
   *   two points for the same day (mirrors the portfolio line's
   *   `withLiveTerminal`).
   * - **Stale series excluded** — a live today-point only EXTENDS a current
   *   series; if the last settled close is older than a normal market gap
   *   ({@link LIVE_TERMINAL_MAX_STALE_DAYS}) the backfill is behind, so splicing
   *   would jump across a data gap — the line is left ending at its last close.
   *
   * Live prices come from the shared {@link MarketDataService.getLiveBenchmarkPricesByKey}
   * (keyed STOCK → listing symbol, CRYPTO → cryptoAssetId), the single source of truth
   * also used by the per-position window-end.
   */
  private async spliceLiveTerminal(
    symbols: readonly SupportedBenchmark[],
    pointsBySymbol: Map<string, Array<{ date: string; close: string }>>,
    stockSymbols: readonly SupportedBenchmark[],
    cryptoAssetIdBySymbol: ReadonlyMap<string, string>,
    today: string,
    trByTicker: ReadonlyMap<string, (day: string) => Decimal>,
  ): Promise<void> {
    const liveByKey = await this.marketData.getLiveBenchmarkPricesByKey(
      stockSymbols,
      cryptoAssetIdBySymbol,
    );
    if (liveByKey.size === 0) return;

    const todayMs = Date.parse(`${today}T00:00:00.000Z`);
    for (const symbol of symbols) {
      const points = pointsBySymbol.get(symbol);
      // No settled close in the queried range → no re-base base → no live point.
      if (points === undefined || points.length === 0) continue;
      const last = points[points.length - 1];
      // Stale guard: only extend a current series (see the constant's comment).
      const staleDays =
        (todayMs - Date.parse(`${last.date}T00:00:00.000Z`)) / 86_400_000;
      if (staleDays > LIVE_TERMINAL_MAX_STALE_DAYS) continue;

      const key = isCryptoBenchmark(symbol)
        ? cryptoAssetIdBySymbol.get(symbol)
        : symbol;
      const live = key === undefined ? undefined : liveByKey.get(key);
      if (live === undefined) continue;
      // Scale onto the total-return series (stocks; crypto has no factor → raw),
      // so the live point matches the settled closes' TR basis.
      const trFactor = trByTicker.get(symbol);
      const close = serializeDecimal(
        trFactor ? live.times(trFactor(today)) : live,
      );
      // Replace an already-landed settled today close; otherwise append.
      if (last.date === today) last.close = close;
      else points.push({ date: today, close });
    }
  }
}
