import { Injectable, Logger } from '@nestjs/common';
import { Decimal } from '../common/decimal';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import {
  HistoricalAssetClass,
  HistoricalCloseLookup,
  HistoricalPriceCache,
  historicalLookupKey,
} from '../historical-data/historical-price-cache.service';
import { isCryptoBenchmark } from '../common/benchmarks';
import { isoDay } from '../common/nearest-prior-resolver';
import { timeSpan } from '../common/request-spans';
import { cumulativeSplitRatio } from '../common/splits';
import { buildTotalReturnFactor, prevDay } from '../common/total-return';
import type { DividendLike } from '../common/total-return';

/**
 * Per-position input for `BenchmarkPriceService.fetchBenchmarkPrices`.
 *
 * `windowEndDate` is the right edge of the comparison window:
 *   - open positions   → "now" (today's date in UTC), AND `liveWindowEnd: true`.
 *   - closed positions → `lastTransactionDate`, AND `liveWindowEnd: false`.
 */
export interface BenchmarkPriceInputPosition {
  id: string;
  benchmark: string | null;
  /** ISO 8601. */
  entryDate: string;
  /** ISO 8601. */
  windowEndDate: string;
}

export interface BenchmarkPrices {
  /**
   * Entry-day close adjusted onto the window-end **total-return** basis for
   * stock benchmarks: split-adjusted (corporate splits in the window) AND
   * lowered by the cumulative dividend-reinvestment factor (ADR-47), so
   * `(atWindowEnd − atEntry) / atEntry` is a clean **total return** (price +
   * reinvested dividends) — apples-to-apples with the total-return chart
   * benchmark lines. Crypto = raw, unadjusted (no splits, no dividends).
   *
   * NOTE: this is therefore a *synthetic adjusted basis*, NOT a raw quoted
   * price — corporate-action + dividend adjustment is folded in at compute time
   * while the stored/cached close stays immutable (ADR-25). `null` when no close
   * exists on/before the entry day — never a fabricated 0.
   */
  atEntry: Decimal | null;
  atWindowEnd: Decimal | null;
}

const EMPTY: BenchmarkPrices = { atEntry: null, atWindowEnd: null };

/**
 * Resolves the `atEntry` / `atWindowEnd` benchmark prices used to render a
 * position's benchmark % return.
 *
 * Resolution rules (per position, keyed by id):
 *   - **atEntry** = nearest-prior **raw** close ≤ entry day (via the shared
 *     {@link HistoricalPriceCache}), then adjusted onto the window-end
 *     **total-return** basis at compute time (stocks only): split-adjusted, then
 *     lowered by the cumulative dividend-reinvestment factor over the window so
 *     the rendered % return is a total return (ADR-47), not price-only. The
 *     cached close stays immutable — adjustment never touches it.
 *   - **atWindowEnd (open)** = the **live** Redis price for the benchmark, so
 *     the window matches the position's own live `currentPrice`. Falls back to
 *     the nearest-prior historical close at "now" when the live price is
 *     momentarily absent (cold cache / off-hours before self-heal) — a real
 *     value, never a fabricated 0.
 *   - **atWindowEnd (closed)** = nearest-prior historical close ≤
 *     `lastTransactionDate`.
 *
 * The comparison is intentionally currency-agnostic (the frontend renders a
 * unit-less % return), so the benchmark's native currency is irrelevant.
 * Server-side FX conversion was rejected: it would add an FX hop and an
 * FX_RATES_UNAVAILABLE failure mode to a metric that has no unit. Crypto benchmarks resolve to the canonical
 * `CryptoAsset` row by symbol (ADR-23); an unresolved symbol yields null prices.
 *
 * Known limits of the position-vs-benchmark comparison (both sides are total
 * return, ADR-47):
 *  - The position's income includes `OTHERS` transactions (they sit in
 *    `realisedPnl`, so they reach the delta through `totalPnl`). `OTHERS` has no
 *    benchmark counterpart, so for a position with large `OTHERS` amounts the
 *    delta is income-vs-dividend, not strictly dividend-vs-dividend. This is
 *    consistent with the position's own P&L.
 *  - The position return is the lifetime `totalPnl / lifetimeCostBasis`. Against
 *    the benchmark's point-to-point return it is not time-weighted (scale-ins,
 *    sell-and-buy-back). The fully correct metric is a per-position
 *    money-weighted return, which is deferred.
 */
@Injectable()
export class BenchmarkPriceService {
  private readonly logger = new Logger(BenchmarkPriceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly historicalPrices: HistoricalPriceCache,
    private readonly marketData: MarketDataService,
  ) {}

  async fetchBenchmarkPrices(
    positions: readonly BenchmarkPriceInputPosition[],
    opts: { liveWindowEnd: boolean },
  ): Promise<Map<string, BenchmarkPrices>> {
    const result = new Map<string, BenchmarkPrices>();

    const stockSymbols = new Set<string>();
    const cryptoSymbols = new Set<string>();
    for (const p of positions) {
      if (!p.benchmark) continue;
      if (isCryptoBenchmark(p.benchmark)) cryptoSymbols.add(p.benchmark);
      else stockSymbols.add(p.benchmark);
    }

    if (stockSymbols.size === 0 && cryptoSymbols.size === 0) {
      for (const p of positions) result.set(p.id, EMPTY);
      return result;
    }

    // Crypto benchmark symbol → canonical CryptoAsset id (ADR-23). Unresolved
    // (no row synced yet) → null prices for that benchmark's positions.
    const cryptoAssetIdBySymbol = new Map<string, string>();
    if (cryptoSymbols.size > 0) {
      const assets = await this.prisma.cryptoAsset.findMany({
        where: { symbol: { in: [...cryptoSymbols] } },
        select: { id: true, symbol: true },
      });
      for (const a of assets) cryptoAssetIdBySymbol.set(a.symbol, a.id);
    }

    const assetClassOf = (benchmark: string): HistoricalAssetClass =>
      isCryptoBenchmark(benchmark) ? 'CRYPTO' : 'STOCK';
    // Resolved history/live key: stock → symbol (= ticker), crypto → assetId.
    const resolvedKey = (benchmark: string): string | undefined =>
      isCryptoBenchmark(benchmark)
        ? cryptoAssetIdBySymbol.get(benchmark)
        : benchmark;

    const todayIso = isoDay(new Date());
    const endDayOf = (p: BenchmarkPriceInputPosition): string =>
      opts.liveWindowEnd ? todayIso : isoDay(new Date(p.windowEndDate));

    // Latest stock window-end day across the input — bounds the splits +
    // dividends loads (over-fetching a few extra rows is harmless; the
    // per-position window filter below is exact).
    let maxStockDay = todayIso;
    for (const p of positions) {
      if (!p.benchmark || isCryptoBenchmark(p.benchmark)) continue;
      const end = endDayOf(p);
      if (end > maxStockDay) maxStockDay = end;
    }

    // Splits (basis) + dividends (total return, ADR-47) for the stock
    // benchmarks, both batched into one query each.
    // Concurrent siblings: these two spans overlap and do not sum.
    const [splitsByTicker, dividendsByTicker] = await Promise.all([
      timeSpan('bench.splits', () =>
        this.loadSplits(stockSymbols, maxStockDay),
      ),
      timeSpan('bench.dividends', () =>
        this.loadDividends(stockSymbols, maxStockDay),
      ),
    ]);

    // Per-position in-window dividends `(entryDay, endDay]`, computed once and
    // reused for the prior-close lookups here AND the TR factor at compute time.
    const windowDivsByPos = new Map<string, DividendLike[]>();

    // Historical lookups: atEntry + window-end per position, PLUS each in-window
    // dividend's prior close (`prevDay` of the ex-date). Batching them into ONE
    // getCloses call keeps this to a single round-trip per asset class.
    // NOTE: getCloses now costs one index seek PER PAIR, so each extra
    // dividend day is real work, not a free rider on a wider range query. It is
    // small (de-duplicated across positions sharing a benchmark, and measured at
    // ~0.05ms/pair), but it is no longer zero — worth knowing before adding
    // another per-position lookup here.
    const lookups: HistoricalCloseLookup[] = [];
    for (const p of positions) {
      if (!p.benchmark) continue;
      const key = resolvedKey(p.benchmark);
      if (key === undefined) continue;
      const assetClass = assetClassOf(p.benchmark);
      const entryDay = isoDay(new Date(p.entryDate));
      const endDay = endDayOf(p);
      lookups.push({ assetClass, key, day: entryDay });
      lookups.push({ assetClass, key, day: endDay });
      if (assetClass === 'STOCK') {
        // Half-open `(entryDay, endDay]`: a dividend ON the entry day is part of
        // the entry baseline (mirrors a split on the entry day), excluded.
        const windowDivs = (dividendsByTicker.get(p.benchmark) ?? []).filter(
          (d) => d.exDay > entryDay && d.exDay <= endDay,
        );
        if (windowDivs.length > 0) {
          windowDivsByPos.set(p.id, windowDivs);
          for (const d of windowDivs) {
            lookups.push({ assetClass, key, day: prevDay(d.exDay) });
          }
        }
      }
    }
    const closes = await timeSpan('bench.closes', () =>
      this.historicalPrices.getCloses(lookups),
    );

    const liveByKey = opts.liveWindowEnd
      ? await timeSpan('bench.live', () =>
          this.marketData.getLiveBenchmarkPricesByKey(
            stockSymbols,
            cryptoAssetIdBySymbol,
          ),
        )
      : new Map<string, Decimal>();

    /**
     * Read one already-registered lookup out of the batch.
     *
     * `getCloses` answers EVERY lookup it was given, so an ABSENT key means
     * this method and the lookup list it built above have drifted apart —
     * a different fault from a resolved `null`, which is a genuine market gap.
     * Both render the same on this endpoint (no benchmark data, ADR-61
     * structural nulls), and failing the whole positions list over a benchmark
     * column would be the wrong trade — so absence degrades to `null` but is
     * LOGGED, because two faults that look identical in the response are
     * exactly how a drift like that survives unnoticed.
     */
    const closeAt = (
      assetClass: HistoricalAssetClass,
      key: string,
      day: string,
    ): Decimal | null => {
      const mapKey = historicalLookupKey({ assetClass, key, day });
      const value = closes.get(mapKey);
      if (value === undefined) {
        this.logger.error(
          `Benchmark close lookup ${mapKey} was never requested from getCloses — ` +
            'the lookup list and the read below have drifted apart',
        );
        return null;
      }
      return value;
    };

    let skippedDividends = 0;
    for (const p of positions) {
      if (!p.benchmark) {
        result.set(p.id, EMPTY);
        continue;
      }
      const key = resolvedKey(p.benchmark);
      if (key === undefined) {
        result.set(p.id, EMPTY);
        continue;
      }
      const assetClass = assetClassOf(p.benchmark);
      const entryDay = isoDay(new Date(p.entryDate));
      const endDay = endDayOf(p);

      const rawAtEntry = closeAt(assetClass, key, entryDay);
      const histAtWindowEnd = closeAt(assetClass, key, endDay);

      const atWindowEnd = opts.liveWindowEnd
        ? (liveByKey.get(key) ?? histAtWindowEnd)
        : histAtWindowEnd;

      // Adjust the raw entry close onto the window-end total-return basis (stocks
      // only; crypto has neither splits nor dividends). The cached/stored close
      // stays immutable — both adjustments are folded into `atEntry` here.
      let atEntry = rawAtEntry;
      if (atEntry !== null && assetClass === 'STOCK') {
        // 1) Split basis.
        const ratio = cumulativeSplitRatio(
          splitsByTicker.get(p.benchmark) ?? [],
          entryDay,
          endDay,
        );
        if (!ratio.isZero() && !ratio.equals(1)) {
          atEntry = atEntry.div(ratio);
        }

        // 2) Dividend reinvestment (ADR-47): lower the entry basis by the
        // cumulative TR factor so the frontend's `(end − entry)/entry` reads as a
        // total return. Prior closes resolve from the same batched getCloses
        // result; a dividend with no resolvable prior close is skipped (convention 14),
        // never fabricated.
        //
        // Accepted approximation (rare, self-healing): the dividend factor is
        // bounded by CALENDAR days (entryDay, endDay], but the entry/window-end
        // PRICES are nearest-prior closes whose real dates can fall outside that
        // span, so the two can momentarily disagree by one dividend:
        //  - window-end side (over-count): when `atWindowEnd` is a CARRY-FORWARD
        //    close earlier than endDay (open path with the live price momentarily
        //    missing, or the unwired closed path on a weekend/holiday), a dividend
        //    ex in that gap is reinvested while the still-cum-dividend price hasn't
        //    dropped.
        //  - entry side (under-count, rarer): when `atEntry` resolves to a close
        //    BEFORE entryDay (a multi-day price gap) and a dividend goes ex in
        //    (resolvedEntryClose, entryDay], the half-open `> entryDay` filter
        //    drops it though the cum-dividend entry close hasn't dropped either.
        // Both mirror the ADR-47 live-terminal stance; a precise fix needs the
        // resolved close's DATE (getCloses returns only the value).
        const windowDivs = windowDivsByPos.get(p.id);
        if (windowDivs) {
          const { factorAt, skipped } = buildTotalReturnFactor(
            windowDivs,
            (day) => closeAt(assetClass, key, day),
            entryDay,
          );
          skippedDividends += skipped;
          const trFactor = factorAt(endDay);
          if (!trFactor.equals(1)) {
            atEntry = atEntry.div(trFactor);
          }
        }
      }

      result.set(p.id, { atEntry, atWindowEnd });
    }

    if (skippedDividends > 0) {
      // Defensive only (convention 14: never a fabricated yield). Unlike the chart —
      // where a bounded pre-window buffer can legitimately fall short — this path
      // requests each prior close UNBOUNDED via getCloses, and a non-null
      // `atEntry` already guarantees a close ≤ entryDay (hence ≤ every in-window
      // ex-date). So this branch only fires on a transient stale-gap cache race,
      // not a real data shortfall; logged for visibility, not as a routine signal.
      this.logger.warn(
        `Per-position benchmark total-return: skipped ${skippedDividends} dividend(s) with no resolvable prior close — TR slightly understated`,
      );
    }

    return result;
  }

  /**
   * Batch-load split history for the stock benchmarks, grouped by ticker.
   * `maxDay` (the latest window-end day across the input) bounds the query —
   * over-fetching a few extra rows is harmless; the per-position window filter is
   * exact.
   */
  private async loadSplits(
    stockSymbols: Set<string>,
    maxDay: string,
  ): Promise<Map<string, Array<{ exDay: string; ratio: Decimal }>>> {
    const byTicker = new Map<
      string,
      Array<{ exDay: string; ratio: Decimal }>
    >();
    if (stockSymbols.size === 0) return byTicker;

    const rows = await this.prisma.stockSplitHistory.findMany({
      where: {
        ticker: { in: [...stockSymbols] },
        exDate: { lte: new Date(`${maxDay}T23:59:59.999Z`) },
      },
      select: { ticker: true, exDate: true, ratio: true },
    });
    for (const r of rows) {
      const list = byTicker.get(r.ticker) ?? [];
      list.push({ exDay: isoDay(r.exDate), ratio: r.ratio });
      byTicker.set(r.ticker, list);
    }
    return byTicker;
  }

  /**
   * Batch-load benchmark dividend history for the stock benchmarks, grouped by
   * ticker (total-return calc, ADR-47). Mirrors {@link loadSplits} one-for-one:
   * same `maxDay` bound, same one-query shape. Crypto benchmarks have no
   * dividend history, so only stock symbols are queried.
   */
  private async loadDividends(
    stockSymbols: Set<string>,
    maxDay: string,
  ): Promise<Map<string, DividendLike[]>> {
    const byTicker = new Map<string, DividendLike[]>();
    if (stockSymbols.size === 0) return byTicker;

    const rows = await this.prisma.dividendHistory.findMany({
      where: {
        ticker: { in: [...stockSymbols] },
        exDate: { lte: new Date(`${maxDay}T23:59:59.999Z`) },
      },
      select: { ticker: true, exDate: true, amount: true },
    });
    for (const r of rows) {
      const list = byTicker.get(r.ticker) ?? [];
      list.push({ exDay: isoDay(r.exDate), amount: r.amount });
      byTicker.set(r.ticker, list);
    }
    return byTicker;
  }
}
