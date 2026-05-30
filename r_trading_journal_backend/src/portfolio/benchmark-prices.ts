import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../prisma/prisma.service';
import { isCryptoBenchmark } from '../common/benchmarks';
import {
  buildNearestPriorResolver,
  isoDay,
} from '../common/nearest-prior-resolver';

/**
 * Per-position input for `fetchBenchmarkPrices`.
 *
 * `windowEndDate` is the right edge of the comparison window:
 *   - open positions   → "now" (today's date in UTC).
 *   - closed positions → `lastTransactionDate` (the day the position closed).
 *
 * Both prices use nearest-prior-close semantics, so a weekend / pre-history
 * date resolves to the most recent available close (or `null` when the
 * benchmark series starts after the target date). See `DECISIONS.md`
 * ADR-06 / ADR-20 — the comparison is intentionally currency-agnostic (the
 * frontend renders unit-less % returns), so the benchmark's native currency
 * is irrelevant.
 *
 * Benchmark live-price freshness: the window-end price is read from
 * `stock_price_history` / `crypto_price_history`, populated by the daily
 * UTC 00:02 backfill cron. The "now" benchmark price therefore lags by up
 * to one trading day vs the user's own live position price — acceptable for
 * a reference indicator. If "intra-day benchmark" becomes a requirement
 * later, wire `MarketDataService.getBatchPriceDetailsRaw` as a preferred source and
 * fall back to this resolver on Redis miss.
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
  atEntry: Decimal | null;
  atWindowEnd: Decimal | null;
}

const EMPTY: BenchmarkPrices = { atEntry: null, atWindowEnd: null };

/**
 * Batched nearest-prior-close lookup for the entry-date and window-end-date
 * benchmark prices, keyed by position id. One DB hit per asset class
 * (stocks via `stock_price_history`, crypto via `crypto_price_history`).
 *
 * Positions with `benchmark === null` get `{ atEntry: null, atWindowEnd: null }`
 * — the resolver still runs zero queries for the empty set, so this is safe
 * to call unconditionally on the full open / closed list.
 */
export async function fetchBenchmarkPrices(
  prisma: PrismaService,
  positions: readonly BenchmarkPriceInputPosition[],
): Promise<Map<string, BenchmarkPrices>> {
  const result = new Map<string, BenchmarkPrices>();

  const stockSymbols = new Set<string>();
  const cryptoSymbols = new Set<string>();
  let maxDay: string | null = null;
  for (const p of positions) {
    if (!p.benchmark) continue;
    if (isCryptoBenchmark(p.benchmark)) {
      cryptoSymbols.add(p.benchmark);
    } else {
      stockSymbols.add(p.benchmark);
    }
    const eDay = isoDay(new Date(p.entryDate));
    const wDay = isoDay(new Date(p.windowEndDate));
    if (maxDay === null || eDay > maxDay) maxDay = eDay;
    if (maxDay === null || wDay > maxDay) maxDay = wDay;
  }

  if (stockSymbols.size === 0 && cryptoSymbols.size === 0) {
    for (const p of positions) result.set(p.id, EMPTY);
    return result;
  }

  // Resolve crypto benchmark symbols → canonical CryptoAsset id (symbol-identity
  // model, DECISIONS.md ADR-23). A symbol with no CryptoAsset row yet (CoinGecko
  // ranked sync hasn't populated it on a fresh DB) resolves to null, and its
  // positions get null benchmark prices — never a fabricated value (ADR-06).
  // crypto_price_history is keyed by this id.
  const cryptoAssetIdBySymbol = new Map<string, string>();
  if (cryptoSymbols.size > 0) {
    const assets = await prisma.cryptoAsset.findMany({
      where: { symbol: { in: [...cryptoSymbols] } },
      select: { id: true, symbol: true },
    });
    for (const a of assets) cryptoAssetIdBySymbol.set(a.symbol, a.id);
  }
  const cryptoIds = new Set(cryptoAssetIdBySymbol.values());

  // Pull rows ≤ the latest target day across the entire input set, then let
  // the in-memory resolver do per-position nearest-prior lookups. This is
  // wider than strictly needed when one position pushes `maxDay` far past
  // others' targets (e.g. an open position widens the cap for a closed
  // batch), but row count is bounded by the per-symbol history and indexes;
  // the alternative — one query per (symbol, target-date) pair — would
  // explode the round-trip count without saving meaningful rows.
  const toBound = new Date(`${maxDay!}T23:59:59.999Z`);

  const [stockRows, cryptoRows] = await Promise.all([
    stockSymbols.size > 0
      ? prisma.stockPriceHistory.findMany({
          where: { ticker: { in: [...stockSymbols] }, date: { lte: toBound } },
          select: { ticker: true, date: true, close: true },
        })
      : Promise.resolve(
          [] as Array<{ ticker: string; date: Date; close: Prisma.Decimal }>,
        ),
    cryptoIds.size > 0
      ? prisma.cryptoPriceHistory.findMany({
          where: {
            cryptoAssetId: { in: [...cryptoIds] },
            date: { lte: toBound },
          },
          select: { cryptoAssetId: true, date: true, priceUsd: true },
        })
      : Promise.resolve(
          [] as Array<{
            cryptoAssetId: string;
            date: Date;
            priceUsd: Prisma.Decimal;
          }>,
        ),
  ]);

  const resolve = buildNearestPriorResolver([
    ...stockRows.map((r) => ({
      key: r.ticker,
      day: isoDay(r.date),
      value: r.close,
    })),
    ...cryptoRows.map((r) => ({
      key: r.cryptoAssetId,
      day: isoDay(r.date),
      value: r.priceUsd,
    })),
  ]);

  for (const p of positions) {
    if (!p.benchmark) {
      result.set(p.id, EMPTY);
      continue;
    }
    const key = isCryptoBenchmark(p.benchmark)
      ? cryptoAssetIdBySymbol.get(p.benchmark)
      : p.benchmark;
    if (key === undefined) {
      // Crypto benchmark symbol with no CryptoAsset row yet → no prices.
      result.set(p.id, EMPTY);
      continue;
    }
    result.set(p.id, {
      atEntry: resolve(key, isoDay(new Date(p.entryDate))),
      atWindowEnd: resolve(key, isoDay(new Date(p.windowEndDate))),
    });
  }

  return result;
}
