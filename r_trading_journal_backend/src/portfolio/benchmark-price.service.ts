import { Injectable } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';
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
   * Entry-day close, **split-adjusted onto the window-end price basis** for
   * stock benchmarks (raw, unadjusted, for crypto — no splits). So
   * `(atWindowEnd − atEntry) / atEntry` is a clean price return across any
   * corporate split in the window. `null` when no close exists on/before the
   * entry day — never a fabricated 0.
   */
  atEntry: Decimal | null;
  atWindowEnd: Decimal | null;
}

const EMPTY: BenchmarkPrices = { atEntry: null, atWindowEnd: null };

/**
 * Multiplicative split ratio over `(afterDay, throughDay]`. Forward splits have
 * `ratio > 1`, reverse splits `ratio < 1`. A pre-split raw close is divided by
 * this to land on the post-split basis effective at `throughDay`.
 */
function cumulativeSplitRatio(
  splits: ReadonlyArray<{ exDay: string; ratio: Decimal }>,
  afterDay: string,
  throughDay: string,
): Decimal {
  let ratio = new Decimal(1);
  for (const s of splits) {
    if (s.exDay > afterDay && s.exDay <= throughDay) ratio = ratio.mul(s.ratio);
  }
  return ratio;
}

/**
 * Resolves the `atEntry` / `atWindowEnd` benchmark prices used to render a
 * position's benchmark % return.
 *
 * Resolution rules (per position, keyed by id):
 *   - **atEntry** = nearest-prior **raw** close ≤ entry day (via the shared
 *     {@link HistoricalPriceCache}), then split-adjusted onto the window-end
 *     basis at compute time (stocks only). The cached close stays immutable —
 *     corporate-action adjustment never touches it.
 *   - **atWindowEnd (open)** = the **live** Redis price for the benchmark, so
 *     the window matches the position's own live `currentPrice`. Falls back to
 *     the nearest-prior historical close at "now" when the live price is
 *     momentarily absent (cold cache / off-hours before self-heal) — a real
 *     value, never a fabricated 0.
 *   - **atWindowEnd (closed)** = nearest-prior historical close ≤
 *     `lastTransactionDate`.
 *
 * The comparison is intentionally currency-agnostic (the frontend renders a
 * unit-less % return), so the benchmark's native currency is irrelevant
 * (DECISIONS.md ADR-22). Crypto benchmarks resolve to the canonical
 * `CryptoAsset` row by symbol (ADR-23); an unresolved symbol yields null prices.
 */
@Injectable()
export class BenchmarkPriceService {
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

    // Historical lookups: atEntry for every position; window-end for the closed
    // path, and as the live-miss fallback for the open path.
    const lookups: HistoricalCloseLookup[] = [];
    for (const p of positions) {
      if (!p.benchmark) continue;
      const key = resolvedKey(p.benchmark);
      if (key === undefined) continue;
      const assetClass = assetClassOf(p.benchmark);
      lookups.push({
        assetClass,
        key,
        day: isoDay(new Date(p.entryDate)),
      });
      lookups.push({ assetClass, key, day: endDayOf(p) });
    }
    const closes = await this.historicalPrices.getCloses(lookups);

    const liveByKey = opts.liveWindowEnd
      ? await this.fetchLivePrices(stockSymbols, cryptoAssetIdBySymbol)
      : new Map<string, Decimal>();

    const splitsByTicker = await this.loadSplits(
      stockSymbols,
      positions,
      todayIso,
    );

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

      const rawAtEntry =
        closes.get(historicalLookupKey({ assetClass, key, day: entryDay })) ??
        null;
      const histAtWindowEnd =
        closes.get(historicalLookupKey({ assetClass, key, day: endDay })) ??
        null;

      const atWindowEnd = opts.liveWindowEnd
        ? (liveByKey.get(key) ?? histAtWindowEnd)
        : histAtWindowEnd;

      // Split-adjust the raw entry close onto the window-end basis (stocks only;
      // crypto has no splits). The cached/stored close stays immutable.
      let atEntry = rawAtEntry;
      if (atEntry !== null && assetClass === 'STOCK') {
        const ratio = cumulativeSplitRatio(
          splitsByTicker.get(p.benchmark) ?? [],
          entryDay,
          endDay,
        );
        if (!ratio.isZero() && !ratio.equals(1)) {
          atEntry = atEntry.div(ratio);
        }
      }

      result.set(p.id, { atEntry, atWindowEnd });
    }

    return result;
  }

  /**
   * Live Redis prices for the benchmark set, keyed by the resolved history key
   * (stock → symbol, crypto → cryptoAssetId). `timeoutMs = 0` so a momentarily
   * missing benchmark is simply absent (graceful null) rather than a 503 — a
   * reference indicator must never break the whole positions list.
   */
  private async fetchLivePrices(
    stockSymbols: Set<string>,
    cryptoAssetIdBySymbol: Map<string, string>,
  ): Promise<Map<string, Decimal>> {
    const live = new Map<string, Decimal>();
    const entries: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }> = [];
    for (const s of stockSymbols) {
      entries.push({ assetType: 'STOCK', ticker: s, canonicalSymbol: s });
    }
    for (const [symbol, assetId] of cryptoAssetIdBySymbol) {
      entries.push({
        assetType: 'CRYPTO',
        ticker: symbol,
        cryptoAssetId: assetId,
      });
    }
    if (entries.length === 0) return live;

    const details = await this.marketData.getBatchPriceDetails(entries);
    // getBatchPriceDetails keys results by ticker (STOCK) / cryptoAssetId
    // (CRYPTO) — the same resolved key the historical lookups use.
    for (const s of stockSymbols) {
      const d = details[s];
      if (d != null) live.set(s, new Decimal(d.price));
    }
    for (const assetId of cryptoAssetIdBySymbol.values()) {
      const d = details[assetId];
      if (d != null) live.set(assetId, new Decimal(d.price));
    }
    return live;
  }

  /**
   * Batch-load SPLIT corporate actions for the stock benchmarks, grouped by
   * ticker. Bounded by the latest window-end day across the input (over-fetching
   * a few extra rows is harmless — the per-position window filter is exact).
   */
  private async loadSplits(
    stockSymbols: Set<string>,
    positions: readonly BenchmarkPriceInputPosition[],
    todayIso: string,
  ): Promise<Map<string, Array<{ exDay: string; ratio: Decimal }>>> {
    const byTicker = new Map<
      string,
      Array<{ exDay: string; ratio: Decimal }>
    >();
    if (stockSymbols.size === 0) return byTicker;

    let maxDay = todayIso;
    for (const p of positions) {
      if (!p.benchmark || isCryptoBenchmark(p.benchmark)) continue;
      const end = isoDay(new Date(p.windowEndDate));
      if (end > maxDay) maxDay = end;
    }

    const rows = await this.prisma.corporateAction.findMany({
      where: {
        ticker: { in: [...stockSymbols] },
        type: 'SPLIT',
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
}
