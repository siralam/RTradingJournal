import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AssetType,
  CashflowType,
  Position,
  Prisma,
  Transaction,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  MarketDataService,
  PriceDetail,
  priceResultKey,
} from '../market-data/market-data.service';
import { Decimal, HUNDRED, ZERO } from '../common/decimal';
import { percentToFraction } from '../common/decimal';
import { derivePnl, emptyAccumulator } from './calculators/pnl-calculator';
import {
  computePositionSizeInR,
  computeRiskInR,
  computeRValue,
} from './calculators/r-calculator';
import { CalcPosition, PortfolioMetrics } from './calculators/types';
import { calculateXirr, XirrCashflow } from './calculators/xirr-calculator';
import { calculateTwrr, TwrrFlow } from './calculators/twrr-calculator';
import { NavHistoryService, prevIsoDay } from './nav-history.service';
import { isoDay } from '../common/nearest-prior-resolver';
import { resolveAssetNameMatches } from '../common/asset-name-search';
import { DEFAULT_PORTFOLIO_NAME } from './constants';
import { BenchmarkPriceService } from './benchmark-price.service';
import { timeSpan, timeSpanSync } from '../common/request-spans';

const DEFAULT_PORTFOLIO_CACHE_MAX = 10_000;
const DEFAULT_PORTFOLIO_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * How long the shared portfolio-state loader lets `getBatchPriceDetails` poll
 * Redis for prices missing on the first read. The batch call fires the
 * read-side self-heal primes (stock + crypto) before polling, and those
 * typically land within ~1-2s, so a cold cache (Redis restart, brand-new
 * ticker) resolves to CORRECT data after a short wait instead of instantly
 * serving a fabricated-0 NAV or failing. 3s caps the added tail latency on
 * the dashboard / open-positions requests; a price still missing after it is
 * treated as a genuine gap (metrics → 503, list → structural nulls).
 */
const PRICE_POLL_TIMEOUT_MS = 3_000;

/**
 * Resolve `currency`'s FX rate against `baseCurrency` from the provider map.
 *
 * Strict per-currency: when `currency` is non-base AND missing from `rates`,
 * we throw `FX_RATES_UNAVAILABLE` rather than silently treating it as 1.0.
 * A partially-incomplete provider response (e.g. base USD, response missing
 * JPY) would otherwise misreport JPY-denominated NAV / P&L as if 1 JPY = 1
 * USD. The frontend already handles this error code (banner + `--`
 * placeholders) so failing loud is the correct behaviour.
 *
 * A rate of **0 counts as missing**, not as a rate. `getFXRates` encodes a
 * provider-omitted currency in-band as `0` (it stores `1/rate` and cannot
 * invert zero), so without this check that currency's holdings would be valued
 * at exactly 0 and folded silently into NAV — a fabricated zero in the
 * headline number, which is the convention 14 failure this function
 * exists to prevent. `convertAmount` already defends against the same
 * encoding; the two consumers must not disagree. No real FX rate is 0.
 */
const requireFxRate = (
  rates: Record<string, number>,
  currency: string,
  baseCurrency: string,
): Decimal => {
  if (currency === baseCurrency) return new Decimal(1);
  const rate = rates[currency];
  if (rate === undefined || rate === 0) {
    throw new ServiceUnavailableException({
      errorCode: 'FX_RATES_UNAVAILABLE',
      message: `FX rate for ${currency} (against base ${baseCurrency}) is unavailable. Portfolio metrics cannot be computed accurately. Please retry shortly.`,
    });
  }
  return new Decimal(rate);
};

/**
 * PortfolioService — read-path orchestration for the Portfolio + Balance
 * redesign.
 *
 *   - `getDefaultPortfolioId(userId)` resolves the JWT user's default
 *     portfolio (cached) so controllers don't have to thread it.
 *   - `getOpenPositions(portfolioId)` returns the enriched live view of
 *     currently-open positions. Single-pass NAV: marketValueInBase per
 *     position is computed once, summed for marketExposure, then NAV
 *     drives percentOfNav and sizeR in the same call.
 *   - `getClosedPositions(...)` is a Postgres query with no Redis / calc layer;
 *     uses a FxRate JOIN when sorting by realisedPnl (base-currency ranking).
 *   - `getPortfolioMetrics(portfolioId)` returns NAV / cashBalance /
 *     marketExposure / totalPnl / XIRR. Sources Σ Balance × FX (no
 *     transaction walk) for cashBalance, the same per-position pass for
 *     marketExposure, Σ Position.realisedPnl × FX (DIVIDEND/OTHERS already
 *     baked in by the pnl-calculator) plus PROFIT/COST cashflows × FX for
 *     totalPnl.
 */
@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
    private readonly navHistory: NavHistoryService,
    private readonly benchmarkPriceService: BenchmarkPriceService,
  ) {}

  // ─── default portfolio resolver (cached) ────────────────────────────────────

  /**
   * Resolves the user's default portfolio. See spec §read-path: every user
   * gets one auto-seeded at signup; multi-portfolio is schema-only for now.
   *
   * Cached as FIFO+refresh-on-hit (LRU semantics via Map insertion order).
   * Cap at `DEFAULT_PORTFOLIO_CACHE_MAX` keeps memory bounded at 100k-user
   * scale. Entries expire after `DEFAULT_PORTFOLIO_CACHE_TTL_MS` so
   * out-of-band changes (manual SQL, future bulk-portfolio-rename) are
   * eventually picked up without an explicit invalidate call.
   * `invalidateDefaultPortfolioCache(userId)` is exposed for the future
   * portfolio-delete API path.
   */
  async getDefaultPortfolioId(userId: string): Promise<string> {
    const cached = this.defaultPortfolioCache.get(userId);
    if (cached !== undefined) {
      if (Date.now() - cached.cachedAt < DEFAULT_PORTFOLIO_CACHE_TTL_MS) {
        this.defaultPortfolioCache.delete(userId);
        this.defaultPortfolioCache.set(userId, cached);
        return cached.portfolioId;
      }
      this.defaultPortfolioCache.delete(userId);
    }

    const portfolio = await this.prisma.portfolio.findFirst({
      where: { userId, name: DEFAULT_PORTFOLIO_NAME },
      select: { id: true },
    });
    if (!portfolio) {
      throw new NotFoundException(
        `Default portfolio not found for user ${userId}`,
      );
    }

    this.defaultPortfolioCache.set(userId, {
      portfolioId: portfolio.id,
      cachedAt: Date.now(),
    });
    if (this.defaultPortfolioCache.size > DEFAULT_PORTFOLIO_CACHE_MAX) {
      const iterator = this.defaultPortfolioCache.keys().next();
      if (!iterator.done) this.defaultPortfolioCache.delete(iterator.value);
    }
    return portfolio.id;
  }

  invalidateDefaultPortfolioCache(userId: string): void {
    this.defaultPortfolioCache.delete(userId);
  }

  private readonly defaultPortfolioCache = new Map<
    string,
    { portfolioId: string; cachedAt: number }
  >();

  // ─── open positions ──────────────────────────────────────────────────────────

  async getOpenPositions(portfolioId: string): Promise<CalcPosition[]> {
    const state = await this.loadPortfolioState(portfolioId);
    // Benchmark window end for open positions = "now", read from the live
    // Redis price so the benchmark window matches the position's own live
    // `currentPrice` (with a historical nearest-prior-close fallback on a
    // momentary live miss). See `benchmark-price.service.ts`.
    const nowIso = new Date().toISOString();
    // These two run concurrently, so like `market.wait` their spans overlap
    // and must not be read additively.
    const [benchmarkPrices, assetNames] = await Promise.all([
      timeSpan('benchmark', () =>
        this.benchmarkPriceService.fetchBenchmarkPrices(
          state.openPositions.map((p) => ({
            id: p.id,
            benchmark: p.benchmark,
            entryDate: p.entryDate,
            windowEndDate: nowIso,
          })),
          { liveWindowEnd: true },
        ),
      ),
      timeSpan('assetNames', () => this.resolveAssetNames(state.openPositions)),
    ]);
    const enriched: CalcPosition[] = state.openPositions.map((p) => {
      const prices = benchmarkPrices.get(p.id);
      return {
        ...p,
        assetName: assetNames.get(p.id) ?? null,
        benchmarkPriceAtEntry: prices?.atEntry ?? null,
        benchmarkPriceAtWindowEnd: prices?.atWindowEnd ?? null,
      };
    });
    // Default ordering for the open-positions list: most recently transacted
    // first. The list is loaded fully into memory and is O(few dozen) per
    // user, so an in-process sort is trivial vs adding query-level ORDER BY
    // (which would also conflict with the entry-date ordering used by the
    // upstream loader for other internal callers). Nulls last so positions
    // with no transactions don't shadow recently active ones.
    return enriched.sort(byLastTransactionDateDesc);
  }

  /**
   * Batch-resolve the display name for a set of positions from the asset
   * masters: STOCK → `StockAsset` by `canonicalSymbol` (ticker fallback),
   * CRYPTO → `CryptoAsset` by id. Two indexed `IN` queries, no per-row lookup.
   * Returns a map keyed by position id; the value is `null` when the asset row
   * is missing or its name has not been fetched yet (gap policy — never
   * fabricated). Shared by the open (`getOpenPositions`) and closed
   * (`getClosedPositions`) read paths; deliberately NOT on the NAV-only metrics
   * path, which doesn't need names.
   *
   * `seed` is an optional READ-THROUGH cache of names the caller already has in
   * hand (the closed-tab search-by-name lookup fetches the matching symbols'
   * names) — keys present in it are used directly and NOT re-queried, so a
   * search-by-name page often needs no master lookup at all. The seed is read,
   * never copied or retained: this method holds only request-scoped locals, so
   * nothing outlives the call.
   */
  /**
   * Public entry point for callers outside this service (e.g. the transactions
   * list) that already hold the position rows and need their display names.
   * Thin pass-through to {@link resolveAssetNames}; same batched two-query cost
   * and gap-policy null semantics.
   */
  async resolveAssetNamesByPosition(
    positions: Array<{
      id: string;
      assetType: string;
      canonicalSymbol: string | null;
      ticker: string;
      cryptoAssetId: string | null;
      customName: string | null;
    }>,
  ): Promise<Map<string, string | null>> {
    return this.resolveAssetNames(positions);
  }

  private async resolveAssetNames(
    positions: Array<{
      id: string;
      assetType: string;
      canonicalSymbol: string | null;
      ticker: string;
      cryptoAssetId: string | null;
      // CUSTOM positions carry their name on the row itself (no asset master).
      customName: string | null;
    }>,
    seed?: {
      stockNames?: ReadonlyMap<string, string | null>;
      cryptoNames?: ReadonlyMap<string, string | null>;
    },
  ): Promise<Map<string, string | null>> {
    const names = new Map<string, string | null>();
    if (positions.length === 0) return names;

    const seedStock = seed?.stockNames;
    const seedCrypto = seed?.cryptoNames;
    const stockKeys = new Set<string>();
    const cryptoIds = new Set<string>();
    for (const p of positions) {
      if (p.assetType === 'CRYPTO') {
        // Only query keys the seed doesn't already cover.
        if (p.cryptoAssetId && !seedCrypto?.has(p.cryptoAssetId)) {
          cryptoIds.add(p.cryptoAssetId);
        }
      } else if (p.assetType !== 'CUSTOM') {
        // CUSTOM never contributes a master lookup key: its free-text ticker
        // could collide with a real StockAsset symbol and pick up a foreign name.
        const key = p.canonicalSymbol ?? p.ticker;
        if (key && !seedStock?.has(key)) stockKeys.add(key);
      }
    }

    const [stockAssets, cryptoAssets] = await Promise.all([
      stockKeys.size > 0
        ? this.prisma.stockAsset.findMany({
            where: { canonicalSymbol: { in: [...stockKeys] } },
            select: { canonicalSymbol: true, name: true },
          })
        : Promise.resolve(
            [] as { canonicalSymbol: string; name: string | null }[],
          ),
      cryptoIds.size > 0
        ? this.prisma.cryptoAsset.findMany({
            where: { id: { in: [...cryptoIds] } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const stockResidual = new Map(
      stockAssets.map((s) => [s.canonicalSymbol, s.name]),
    );
    const cryptoResidual = new Map(cryptoAssets.map((c) => [c.id, c.name]));

    // Look up the seed first (request-scoped, read-only), then the residual
    // query result. `has` (not `??`) so a seeded null — a real "no name yet" —
    // is honoured and not re-resolved.
    const stockNameFor = (key: string): string | null =>
      seedStock?.has(key)
        ? (seedStock.get(key) ?? null)
        : (stockResidual.get(key) ?? null);
    const cryptoNameFor = (id: string): string | null =>
      seedCrypto?.has(id)
        ? (seedCrypto.get(id) ?? null)
        : (cryptoResidual.get(id) ?? null);

    for (const p of positions) {
      if (p.assetType === 'CRYPTO') {
        names.set(
          p.id,
          p.cryptoAssetId ? cryptoNameFor(p.cryptoAssetId) : null,
        );
      } else if (p.assetType === 'CUSTOM') {
        names.set(p.id, p.customName);
      } else {
        const key = p.canonicalSymbol ?? p.ticker;
        names.set(p.id, key ? stockNameFor(key) : null);
      }
    }
    return names;
  }

  // ─── closed positions ───────────────────────────────────────────────────────

  /**
   * Server-sorted, server-paginated closed positions. No Redis, no calc layer.
   * For `entryDate` / `lastTransactionDate` sorts: pure indexed Postgres query.
   * For `realisedPnl` sort: two-phase query — raw SQL JOIN with `FxRate` table
   * orders by base-currency P&L, then `findMany` fetches full Prisma objects
   * for the page. Each non-FX sortBy value is backed by a partial index
   * (`idx_position_closed_by_*`).
   *
   * Filters `lastTransactionDate IS NOT NULL` so positions created without
   * any transaction (a corner case allowed by the schema; today's UI always
   * creates an initial txn) don't pollute the closed list.
   *
   * Reopened-position note: a position that closes (currentQuantity → 0),
   * reopens (currentQuantity → ≠ 0), and then closes again is shown here.
   * A position that is currently OPEN is NOT shown — even if it has prior
   * closed cycles whose `realisedPnl` lives on the row. The closed list is
   * "currently flat" by design, not "ever closed".
   */
  async getClosedPositions(
    portfolioId: string,
    sortBy: 'entryDate' | 'lastTransactionDate' | 'realisedPnl' | undefined,
    sortDir: 'asc' | 'desc' | undefined,
    page: number,
    pageSize: number,
    search?: string,
    filter?: 'all' | 'wins' | 'losses',
    dateFrom?: string,
    dateTo?: string,
    tagIds?: string[],
  ): Promise<{
    positions: Position[];
    // Display name per position id, resolved from the asset master. Null when
    // the asset row is missing or its name has not been fetched yet.
    assetNames: Map<string, string | null>;
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    };
  }> {
    const trimmedSearch = search?.trim();
    // Search also matches the asset NAME (e.g. "Apple" → AAPL), which lives in
    // the StockAsset / CryptoAsset master, NOT on Position. Resolve the matching
    // keys/ids once here and fold them into BOTH query paths below. A position's
    // StockAsset key is `canonicalSymbol ?? ticker`, so the match is precise:
    // canonicalSymbol IN (...) plus the null-canonicalSymbol→ticker fallback.
    // The lookup is capped + truncation-logged (see resolveAssetNameMatches)
    // so a broad term can't fan thousands of symbols into the IN clauses below.
    let nameStockSymbols: string[] = [];
    let nameCryptoIds: string[] = [];
    // Request-scoped name cache: the lookup already fetches the matching
    // symbols' names, so we seed `resolveAssetNames` with them (it reads through
    // — never copies/retains) to skip re-querying the page rows that matched by
    // name. Local to this call → GC'd when the request returns; no leak.
    let seededStockNames = new Map<string, string | null>();
    let seededCryptoNames = new Map<string, string | null>();
    // Search also matches TAG names (e.g. "swing"), like the open tab does.
    // A position stores only tag IDS, so look up the portfolio owner's live
    // tags whose name matches, then match positions carrying any of them.
    let nameTagIds: string[] = [];
    if (trimmedSearch) {
      // The two lookups do not depend on each other, so run them together.
      const [nameMatches, matchingTags] = await Promise.all([
        resolveAssetNameMatches(this.prisma, trimmedSearch),
        this.prisma.tag.findMany({
          where: {
            deletedAt: null,
            name: { contains: trimmedSearch, mode: 'insensitive' },
            user: { portfolios: { some: { id: portfolioId } } },
          },
          select: { id: true },
        }),
      ]);
      nameStockSymbols = nameMatches.stockSymbols;
      nameCryptoIds = nameMatches.cryptoIds;
      seededStockNames = nameMatches.stockNames;
      seededCryptoNames = nameMatches.cryptoNames;
      nameTagIds = matchingTags.map((tag) => tag.id);
    }
    const nameSeed = {
      stockNames: seededStockNames,
      cryptoNames: seededCryptoNames,
    };
    const matchingAssetTypes = trimmedSearch
      ? Object.values(AssetType).filter((assetType) =>
          assetType.toLowerCase().includes(trimmedSearch.toLowerCase()),
        )
      : [];
    const assetTypeOr: Prisma.PositionWhereInput[] =
      matchingAssetTypes.length > 0
        ? [{ assetType: { in: matchingAssetTypes } }]
        : [];
    const nameMatchOr: Prisma.PositionWhereInput[] = [];
    if (nameStockSymbols.length > 0) {
      nameMatchOr.push({ canonicalSymbol: { in: nameStockSymbols } });
      // Legacy null-canonicalSymbol fallback is STOCK-only: without the guard a
      // CRYPTO position (canonicalSymbol null, ticker e.g. "ETH") could match a
      // STOCK whose canonicalSymbol equals that ticker (e.g. "Ether Capital" / ETH).
      nameMatchOr.push({
        canonicalSymbol: null,
        ticker: { in: nameStockSymbols },
        assetType: AssetType.STOCK,
      });
    }
    if (nameCryptoIds.length > 0) {
      nameMatchOr.push({ cryptoAssetId: { in: nameCryptoIds } });
    }
    if (nameTagIds.length > 0) {
      nameMatchOr.push({ tags: { hasSome: nameTagIds } });
    }
    const searchFilter: Prisma.PositionWhereInput = trimmedSearch
      ? {
          OR: [
            {
              ticker: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
            ...assetTypeOr,
            {
              remarks: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
            // CUSTOM positions' display name lives on the row (no asset
            // master), so name search matches it directly here.
            {
              customName: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
            ...nameMatchOr,
          ],
        }
      : {};

    // Realised-P&L outcome filter (wins/losses); breakeven (== 0) is in neither.
    const winLossFilter: Prisma.PositionWhereInput =
      filter === 'wins'
        ? { realisedPnl: { gt: 0 } }
        : filter === 'losses'
          ? { realisedPnl: { lt: 0 } }
          : {};

    // Tag filter, AND rule: a position must carry EVERY chosen tag (the same
    // rule as the open tab's tag chips). No tags chosen → no filter.
    const activeTagIds = tagIds ?? [];
    const tagFilter: Prisma.PositionWhereInput =
      activeTagIds.length > 0 ? { tags: { hasEvery: activeTagIds } } : {};

    // Close-date range on lastTransactionDate. The frontend sends UTC instants
    // already anchored to the user's JOURNAL timezone (ADR-30) as a half-open
    // range [dateFrom, dateTo): dateFrom = start of the from-day, dateTo = start
    // of the day AFTER the to-day, both in the journal tz. We compare instants
    // directly — no UTC-calendar-day re-derivation here. The `not: null` guard
    // is folded in.
    const dateFromStart = dateFrom ? new Date(dateFrom) : undefined;
    const dateToExclusive = dateTo ? new Date(dateTo) : undefined;
    const lastTransactionDate: Prisma.DateTimeNullableFilter = { not: null };
    if (dateFromStart) lastTransactionDate.gte = dateFromStart;
    if (dateToExclusive) lastTransactionDate.lt = dateToExclusive;

    const where: Prisma.PositionWhereInput = {
      portfolioId,
      deletedAt: null,
      currentQuantity: 0,
      lastTransactionDate,
      ...winLossFilter,
      ...tagFilter,
      ...searchFilter,
    };
    const skip = (page - 1) * pageSize;

    // Sorting by realisedPnl requires a JOIN with FxRate so the ORDER BY
    // expression uses base-currency amounts, preventing large-unit currencies
    // (e.g. JPY) from always ranking first. All other sort fields stay on the
    // fast Prisma path (pure DB index, no join).
    if (sortBy === 'realisedPnl') {
      const portfolio = await this.prisma.portfolio.findUniqueOrThrow({
        where: { id: portfolioId },
        select: { currency: true },
      });
      const baseCurrency = portfolio.currency.toUpperCase();

      // Asset-name match (parameterized — no injection): same clauses the Prisma
      // path builds, only added when the name search resolved any keys/ids.
      const nameClauses: Prisma.Sql[] = [];
      if (nameStockSymbols.length > 0) {
        nameClauses.push(
          Prisma.sql`p."canonicalSymbol" IN (${Prisma.join(nameStockSymbols)})`,
        );
        nameClauses.push(
          Prisma.sql`(p."canonicalSymbol" IS NULL AND p."assetType"::text = 'STOCK' AND p.ticker IN (${Prisma.join(nameStockSymbols)}))`,
        );
      }
      if (nameCryptoIds.length > 0) {
        nameClauses.push(
          Prisma.sql`p."cryptoAssetId" IN (${Prisma.join(nameCryptoIds)})`,
        );
      }
      if (nameTagIds.length > 0) {
        // `&&` = the two arrays share at least one item (Prisma `hasSome`).
        nameClauses.push(Prisma.sql`p.tags && ${nameTagIds}::text[]`);
      }
      const nameMatchSql =
        nameClauses.length > 0
          ? Prisma.sql` OR ${Prisma.join(nameClauses, ' OR ')}`
          : Prisma.sql``;
      const searchSql = trimmedSearch
        ? Prisma.sql`AND (
            p.ticker ILIKE ${'%' + trimmedSearch + '%'}
            OR p."assetType"::text ILIKE ${'%' + trimmedSearch + '%'}
            OR p.remarks ILIKE ${'%' + trimmedSearch + '%'}
            OR p."customName" ILIKE ${'%' + trimmedSearch + '%'}
            ${nameMatchSql}
          )`
        : Prisma.sql``;
      const winLossSql =
        filter === 'wins'
          ? Prisma.sql`AND p."realisedPnl" > 0`
          : filter === 'losses'
            ? Prisma.sql`AND p."realisedPnl" < 0`
            : Prisma.sql``;
      // `@>` = the row's tags contain every chosen tag (Prisma `hasEvery`).
      const tagSql =
        activeTagIds.length > 0
          ? Prisma.sql`AND p.tags @> ${activeTagIds}::text[]`
          : Prisma.sql``;
      const dateFromSql = dateFromStart
        ? Prisma.sql`AND p."lastTransactionDate" >= ${dateFromStart}`
        : Prisma.sql``;
      const dateToSql = dateToExclusive
        ? Prisma.sql`AND p."lastTransactionDate" < ${dateToExclusive}`
        : Prisma.sql``;

      const dir = Prisma.raw(sortDir === 'asc' ? 'ASC' : 'DESC');

      const rows = await this.prisma.$queryRaw<
        { id: string; total_count: bigint }[]
      >`
        SELECT p.id, COUNT(*) OVER () AS total_count
        FROM "Position" p
        LEFT JOIN "FxRate" fx
          ON fx.base = ${baseCurrency} AND fx.currency = p.currency
        WHERE p."portfolioId" = ${portfolioId}
          AND p."deletedAt" IS NULL
          AND p."currentQuantity" = 0
          AND p."lastTransactionDate" IS NOT NULL
          ${searchSql}
          ${winLossSql}
          ${tagSql}
          ${dateFromSql}
          ${dateToSql}
        ORDER BY p."realisedPnl" * COALESCE(fx.rate, 1) ${dir},
                 p."createdAt" DESC
        LIMIT ${pageSize} OFFSET ${skip}
      `;

      const totalItems = rows.length > 0 ? Number(rows[0].total_count) : 0;
      const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
      const pageIds = rows.map((r) => r.id);

      if (pageIds.length === 0) {
        return {
          positions: [],
          assetNames: new Map(),
          pagination: { page, pageSize, totalItems, totalPages },
        };
      }

      // Fetch full typed Prisma objects for just this page, then restore sort order.
      const pagePositions = await this.prisma.position.findMany({
        where: { id: { in: pageIds } },
      });
      const byId = new Map(pagePositions.map((p) => [p.id, p]));
      const positions = pageIds
        .map((id) => byId.get(id))
        .filter((p): p is Position => p !== undefined);

      return {
        positions,
        assetNames: await this.resolveAssetNames(positions, nameSeed),
        pagination: { page, pageSize, totalItems, totalPages },
      };
    }

    const totalItems = await this.prisma.position.count({ where });
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

    const orderBy: Prisma.PositionOrderByWithRelationInput[] = sortBy
      ? [{ [sortBy]: sortDir ?? 'desc' }, { createdAt: 'desc' }]
      : [{ entryDate: 'desc' }, { createdAt: 'desc' }];

    const positions = await this.prisma.position.findMany({
      where,
      orderBy,
      skip,
      take: pageSize,
    });

    return {
      positions,
      assetNames: await this.resolveAssetNames(positions, nameSeed),
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  // ─── portfolio metrics (NAV / cash / exposure / totalPnl / XIRR) ────────────

  async getPortfolioMetrics(portfolioId: string): Promise<PortfolioMetrics> {
    const state = await this.loadPortfolioState(portfolioId);

    // FX-parity fail-loud: a held position with no current price makes NAV /
    // exposure / every derived metric unknowable — refuse to serve a
    // partial-NAV headline (convention 14), exactly like a missing FX rate.
    // The loader already gave the self-heal primes a poll window, so this
    // fires only on a genuine gap; the frontend shows the price-unavailable
    // banner + `--` placeholders. The open-positions list deliberately does
    // NOT take this path — it is the surface where the user fixes the dead
    // ticker (set a manual price / close the position), so it must stay up.
    if (state.missingPriceTickers.length > 0) {
      throw new ServiceUnavailableException({
        errorCode: 'PRICE_DATA_UNAVAILABLE',
        tickers: state.missingPriceTickers,
        message:
          'Live price data is unavailable for one or more held positions. Please retry shortly.',
      });
    }

    let { fxRates, fxRatesAsOf, fxRatesStale } = state;
    const { baseCurrency, cashBalance, marketExposure, nav } = state;

    // DEPOSIT/WITHDRAWAL feed the live `xirr` / `projectedAnnualReturn` series
    // (those remain *annualised* XIRR — API-only, no card). PROFIT/COST do not
    // enter the XIRR series (they're internal NAV adjustments, not external
    // capital). For the dashboard `totalPnl` / `ytdPnl` / `pnlSinceInception`
    // metrics we no longer accumulate per-event P&L at today's FX — those are
    // now NAV-identity (NAV − contributions at date-FX), so they correctly
    // include FX-revaluation P&L on foreign cash balances and on the cost
    // basis of foreign positions held across time. The pure per-event form
    // structurally missed those effects in multi-currency portfolios.
    // Load the cashflows alongside a cheap existence probe for ANY
    // non-deleted transaction in this portfolio — drives the dashboard
    // first-run takeover (`hasTransactions`). `Transaction.portfolioId` is a
    // direct indexed column, so `findFirst` short-circuits on the first row (no
    // join, no full scan); parallelising it adds no extra latency.
    const [cashflows, firstTransaction] = await timeSpan('db.flows', () =>
      Promise.all([
        this.prisma.cashflow.findMany({
          where: {
            portfolioId,
            deletedAt: null,
            type: { in: ['DEPOSIT', 'WITHDRAWAL'] },
          },
          select: { type: true, currency: true, amount: true, date: true },
        }),
        this.prisma.transaction.findFirst({
          where: { portfolioId, deletedAt: null },
          select: { id: true },
        }),
      ]),
    );
    const hasTransactions = firstTransaction !== null;

    // The loader's FX scope only covered open positions + balances. Cashflow
    // currencies may add new entries for the live `xirrFlows` series below.
    // If any are non-base AND missing from `fxRates`, refetch with the wider
    // scope. Cheap (provider's own short-TTL cache absorbs the double-call).
    //
    // NOTE the "wider scope" framing is aspirational: `getFXRates` takes no
    // scope argument and the provider returns every currency regardless, so on
    // a cache hit this returns byte-identical rates and `requireFxRate` still
    // throws below. It only does real work in the narrow window where the
    // Redis key expires between the two calls. Kept (harmless, and it is the
    // one path that would benefit if the provider ever became scope-aware),
    // but do not read it as a working fallback for a missing currency.
    const widerMissing = cashflows.filter(
      (c) => c.currency !== baseCurrency && fxRates[c.currency] === undefined,
    );
    if (widerMissing.length > 0) {
      // The re-fetch replaces the rates, so it must also replace their
      // provenance — otherwise the response could report a fresh `asOf` for
      // rates that actually came from the last-known-good store (or vice versa).
      const wider = await this.fetchFXRates(baseCurrency);
      fxRates = wider.rates;
      fxRatesAsOf = wider.asOf;
      fxRatesStale = wider.stale;
    }

    const now = new Date();
    const year = now.getUTCFullYear();
    const jan1 = new Date(Date.UTC(year, 0, 1));

    // External cashflows for live XIRR (annualised, today's FX — drives the
    // API-only `xirr` and `projectedAnnualReturn`).
    const xirrFlows: XirrCashflow[] = [];
    for (const cf of cashflows) {
      const inBase = cf.amount.times(
        requireFxRate(fxRates, cf.currency, baseCurrency),
      );
      if (cf.type === 'DEPOSIT')
        xirrFlows.push({ amount: inBase.negated(), date: cf.date });
      else if (cf.type === 'WITHDRAWAL')
        xirrFlows.push({ amount: inBase, date: cf.date });
    }

    // Resolve the same undefined / total-loss fallbacks the XIRR series can
    // hit, so `xirr` and `projectedAnnualReturn` always tell a consistent
    // story regardless of which terminal date is used.
    const resolveXirr = (flows: XirrCashflow[]): Decimal => {
      const rate = timeSpanSync('calc.xirr', () => calculateXirr(flows));
      if (rate) return rate.times(HUNDRED);
      // Total-loss special case: NAV is zero/negative AND every external flow
      // is a deposit (no withdrawals returned any capital). Mathematically
      // XIRR = -100% (the rate where the discounted deposits sum to zero is
      // r → -1). The solver can't reach that asymptote, so surface it
      // explicitly rather than the misleading "0" fallback.
      if (
        nav.lte(0) &&
        flows.length > 0 &&
        flows.every((f) => f.amount.lt(0))
      ) {
        return new Decimal(-100);
      }
      return ZERO;
    };

    // Method A — de-annualised XIRR: solve the *annualised* IRR `r` for an
    // arbitrary XIRR series, then return the absolute fraction earned over
    // the actual period via `(1 + r)^(periodYears) − 1` (×100 for percent).
    // This is the form the user prefers for the absolute-portfolio-return
    // metrics: money-weighted (XIRR uses each flow's own date), NON-annualised
    // (the *actual* period gain instead of an extrapolated yearly rate), and
    // naturally non-diluting (a flow near the terminal date discounts by a
    // factor ≈ 1, so it contributes essentially nothing to the implied rate).
    // Fallbacks mirror `resolveXirr`: solver-null + total-loss conditions →
    // −100; otherwise "0". Extra guard: if `1 + r ≤ 0` (annualised ≤ −100%,
    // possible solver overshoot on severe losses), surface −100 directly
    // because `pow` of a non-positive base on a non-integer exponent is NaN.
    const deannualise = (
      flows: XirrCashflow[],
      periodMs: number,
      terminalNav: Decimal,
    ): Decimal => {
      const annualised = timeSpanSync('calc.xirr', () => calculateXirr(flows));
      if (annualised !== null) {
        const onePlusR = new Decimal(1).plus(annualised);
        if (onePlusR.lte(0)) return new Decimal(-100);
        const periodYears = new Decimal(periodMs).div(86_400_000).div(365);
        return onePlusR.pow(periodYears).minus(1).times(HUNDRED);
      }
      if (
        terminalNav.lte(0) &&
        flows.length > 0 &&
        flows.every((f) => f.amount.lt(0))
      ) {
        return new Decimal(-100);
      }
      return ZERO;
    };

    // Standard XIRR: current NAV treated as if liquidated today (positive sign
    // matches WITHDRAWAL convention). Skip when NAV is zero — a zero terminal
    // flow doesn't change the root.
    const flowsToNow = nav.gt(0)
      ? [...xirrFlows, { amount: nav, date: now }]
      : xirrFlows;
    const xirr = resolveXirr(flowsToNow);

    // Projected annual return for the current calendar year: the same XIRR,
    // but the current NAV is dated at this year's 31 Dec instead of today.
    // Anchoring the terminal flow at year-end stretches the horizon to ~1 year
    // (first deposit → 31 Dec), so a few months of gains read as a realistic
    // "annual return on track for this year" rather than an inflated
    // short-horizon annualisation. Mirrors the user's spreadsheet
    // =XIRR(deposits ; NAV @ DATE(year,12,31)). The anchor always follows the
    // current year, so it resets each 1 Jan.
    const yearEnd = new Date(Date.UTC(now.getUTCFullYear(), 11, 31));
    const flowsToYearEnd = nav.gt(0)
      ? [...xirrFlows, { amount: nav, date: yearEnd }]
      : xirrFlows;
    const projectedAnnualReturn = resolveXirr(flowsToYearEnd);

    // External flows by scope. Lifetime feeds the since-inception XIRR;
    // the YTD slice (date ≥ 1 Jan) feeds the YTD XIRR + ytdPnl. Each is
    // converted to base at OWN-DATE FX (fx_rate_history) by NavHistoryService
    // — consistent with the date-FX opening NAV. A missing historical FX in
    // either scope gaps that scope only (the other can still be honest).
    // Defensive filter (the query above already restricts to DEPOSIT /
    // WITHDRAWAL — this also keeps the map type-safe).
    const lifetimeExternalFlows = cashflows
      .filter((cf) => cf.type === 'DEPOSIT' || cf.type === 'WITHDRAWAL')
      .map((cf) => ({
        currency: cf.currency,
        amount: cf.amount,
        date: cf.date,
        type: cf.type as 'DEPOSIT' | 'WITHDRAWAL',
      }));
    const ytdExternalFlows = lifetimeExternalFlows.filter(
      (f) => f.date >= jan1,
    );

    // `inceptionDate` (the earliest transaction / cashflow / FX event day)
    // rides along with the flow valuations: it feeds the API field and anchors
    // the TWRR sweep below. Deliberately the *first-activity* day — broader
    // than the since-inception return's own measurement window (earliest
    // external flow for XIRR, first NAV>0 day for TWRR) — see the DTO note.
    const [lifetimeFlows, ytdFlows, inceptionDate] = await Promise.all([
      this.navHistory.externalFlowsInBaseAtDateFx(
        portfolioId,
        lifetimeExternalFlows,
      ),
      this.navHistory.externalFlowsInBaseAtDateFx(
        portfolioId,
        ytdExternalFlows,
      ),
      this.navHistory.earliestEventDay(portfolioId),
    ]);

    // ── True calendar-YTD: P&L value + non-annualised money-weighted return ──
    //
    // Windowed-return baseline invariant (design §6.4): a return over a window
    // baselines on the close of the day *before* the window opens — never a
    // day inside it (a getNavOnDate(D) sweep folds every event with day ≤ D,
    // so the window's own first day would double-count that day's flows).
    // YTD's window is the calendar year ⇒ opening = the *prior* year's 31 Dec
    // close (pure pre-year capital, zero current-year events).
    const priorYearEnd = new Date(Date.UTC(year - 1, 11, 31));
    // Midnight-UTC construction → the ISO date-slice is exact/timezone-stable.
    const openingIso = priorYearEnd.toISOString().slice(0, 10);
    const openingNav = await this.navHistory.getNavOnDate(
      portfolioId,
      openingIso,
    );

    // Translate a signed-base flow (DEPOSIT +, WITHDRAWAL −) into XIRR's
    // investor-POV convention (DEPOSIT = capital out of investor's pocket =
    // negative; WITHDRAWAL = capital back = positive).
    const toXirr = (it: { signedBase: Decimal; date: Date }): XirrCashflow => ({
      amount: it.signedBase.negated(),
      date: it.date,
    });

    let ytdReturn: Decimal | null;
    let ytdPnl: Decimal;
    if (openingNav === null || ytdFlows === null) {
      // Prior-year-end NAV is a §6.3 gap, or a YTD flow's own-date FX is not
      // backfilled yet — the YTD figures cannot be computed honestly. The
      // return *rate* surfaces `null` (never a fabricated "0", which would read
      // as a real flat-year result); it self-heals once the backfill fact
      // arrives and the version/cache shifts. (`ytdPnl`, a value not a rate,
      // keeps its "0" gap behaviour for now — out of this change's scope.)
      ytdReturn = null;
      ytdPnl = ZERO;
    } else {
      // YTD P&L value (base ccy): live-NAV growth over the year, net of the
      // external capital moved in/out this year (DEPOSIT/WITHDRAWAL are the
      // contribution baseline, never P&L). The − net YTD flows term removes
      // them from the NAV delta; openingNav is the prior-year-end close.
      ytdPnl = nav.minus(openingNav).minus(ytdFlows.total);

      // Method A — de-annualised XIRR over [1 Jan, now]. Series: opening NAV
      // at jan1 as a capital-in inflow (negative, mirroring DEPOSIT), each
      // YTD flow at its own date in XIRR convention, terminal NAV at now
      // when positive. Opening 0 (sub-1-year account) is omitted; the
      // remaining series still has a sign change as long as nav > 0.
      const ytdSeries: XirrCashflow[] = [];
      if (openingNav.gt(0)) {
        ytdSeries.push({ amount: openingNav.negated(), date: jan1 });
      }
      for (const it of ytdFlows.items) ytdSeries.push(toXirr(it));
      const ytdSeriesWithTerminal = nav.gt(0)
        ? [...ytdSeries, { amount: nav, date: now }]
        : ytdSeries;
      ytdReturn = deannualise(
        ytdSeriesWithTerminal,
        now.getTime() - jan1.getTime(),
        nav,
      );
    }

    // P&L since inception — Method A lifetime: de-annualised XIRR over
    // [earliest external flow, now]. Series: every lifetime DEPOSIT/WITHDRAWAL
    // in XIRR convention (date-FX values from `externalFlowsInBaseAtDateFx`)
    // + terminal NAV at now when positive. **Late cash flows do not dilute
    // the return**: a flow near `now` discounts by ≈ 1, contributing
    // essentially nothing to the implied rate. Fallback → `null` (never a
    // fabricated "0"): no lifetime flows, or any lifetime flow with a missing
    // historical FX. (The standard solver/total-loss conditions inside
    // `deannualise` still resolve to a real number or −100.)
    let pnlSinceInceptionReturn: Decimal | null;
    if (lifetimeFlows === null || lifetimeFlows.items.length === 0) {
      pnlSinceInceptionReturn = null;
    } else {
      const earliest = lifetimeFlows.items.reduce(
        (m, it) => (it.date < m ? it.date : m),
        lifetimeFlows.items[0].date,
      );
      const inceptionSeries: XirrCashflow[] = lifetimeFlows.items.map(toXirr);
      const inceptionSeriesWithTerminal = nav.gt(0)
        ? [...inceptionSeries, { amount: nav, date: now }]
        : inceptionSeries;
      pnlSinceInceptionReturn = deannualise(
        inceptionSeriesWithTerminal,
        now.getTime() - earliest.getTime(),
        nav,
      );
    }
    // Total P&L since inception (base ccy) — NAV-identity form: live NAV
    // minus the signed sum of lifetime DEPOSIT/WITHDRAWAL valued at each
    // flow's **own-date** FX (same machinery and date-FX basis as `ytdPnl`).
    //
    // This intentionally replaces the older per-event accumulation
    // (`Σ position.totalPnl × FX_today + Σ (PROFIT − COST) × FX_today`) which
    // was structurally incomplete in multi-currency portfolios: it ignored
    // FX-revaluation P&L on foreign cash balances and on the cost basis of
    // foreign positions held across time. The NAV-identity form captures all
    // of those because NAV is the actual base-currency mark-to-market of every
    // holding. In single-currency portfolios the two formulas are identical.
    //
    // PROFIT/COST cashflows are absorbed automatically through NAV (the cash
    // hooks already credited/debited Balance for them), so they do not need
    // an explicit term here.
    //
    // FX is therefore always included in this P&L, and there is no "include FX"
    // setting (an old `includeFXInPerformance` toggle was removed because it
    // could not work). A market-rate FX conversion does not change NAV, except
    // for its transaction cost. If FX attribution is wanted later, add an extra
    // breakdown (+X investments / +Y currency), never a toggle that changes the
    // headline number. A true local-currency return needs a per-currency
    // cost-basis ledger on Balance; that is a larger design and is deferred.
    //
    // Fallback: `lifetimeFlows === null` means at least one lifetime flow's
    // own-date historical FX is a §6.3 gap. Surface "0" rather than fabricate
    // a number from today's FX (per the "never display incorrect data" rule).
    const totalPnl =
      lifetimeFlows === null ? ZERO : nav.minus(lifetimeFlows.total);

    // Market exposure as a percent of NAV (the headline figure; the exposure
    // and cash values are supplementary). NAV ≤ 0 → "0".
    const exposurePercent = nav.gt(0)
      ? marketExposure.div(nav).times(HUNDRED)
      : ZERO;

    // Time-weighted returns (TWRR) for the same two windows — the method-twin of
    // `ytdReturn` / `pnlSinceInceptionReturn`. Reuses the already-computed live
    // `nav`, the prior-year-end anchor (`openingNav`), and the own-date-FX
    // external flows; adds one inception-spanning daily NAV sweep. See `computeTwrReturns`.
    //
    // The inception-spanning daily NAV series is fetched HERE (not inside
    // `computeTwrReturns`) because the day P&L below needs the same rows —
    // one sweep, three metrics. Skipped entirely for a portfolio with no
    // activity, which is also what `computeTwrReturns` short-circuits on.
    const todayIso = isoDay(now);
    const navSeries =
      inceptionDate === null
        ? []
        : (
            await this.navHistory.getNavHistory(
              portfolioId,
              inceptionDate,
              todayIso,
            )
          ).map((pt) => ({ day: pt.date, nav: new Decimal(pt.nav) }));

    const { ytd: ytdReturnTwr, inception: pnlSinceInceptionReturnTwr } =
      this.computeTwrReturns(
        nav,
        todayIso,
        openingIso,
        openingNav,
        ytdFlows,
        lifetimeFlows,
        inceptionDate,
        navSeries,
      );

    const { dayPnl, dayPnlReturn } = this.computeDayPnl(
      nav,
      baseCurrency,
      fxRates,
      todayIso,
      inceptionDate,
      navSeries,
      cashflows,
    );

    return {
      nav,
      totalPnl,
      xirr,
      projectedAnnualReturn,
      ytdReturn,
      ytdReturnTwr,
      ytdPnl,
      pnlSinceInceptionReturn,
      pnlSinceInceptionReturnTwr,
      dayPnl,
      dayPnlReturn,
      inceptionDate,
      marketExposure,
      exposurePercent,
      cashBalance,
      hasTransactions,
      fxRatesAsOf,
      fxRatesStale,
    };
  }

  /**
   * Time-weighted returns (TWRR) for the YTD and since-inception windows, in
   * base currency, as non-annualised percents (or `null` on a gap). The
   * money-weighted twins live inline in `getPortfolioMetrics`; this is split out
   * because TWRR needs a *daily* NAV chain (not just two anchors) — one
   * inception-spanning sweep serves both windows (and, since the day-P&L card, the day
   * P&L too; the caller now owns the fetch and passes `series` in).
   *
   * Gap policy: **lenient** on NAV price/FX gaps — the sweep carries a
   * known close forward and omits a day only when it has no prior fact at all
   * (or the contribution baseline broke), so `calculateTwrr` links the
   * neighbours across whatever hole is left.
   * **Strict** on flow-FX — a window whose external flows could not be valued at
   * own-date FX (`*Flows === null`) returns `null` for that window (we must not
   * fabricate a flow's base value, which is a bigger lie than chaining over a
   * missing price). YTD additionally needs a known opening
   * anchor (`openingNav !== null`).
   */
  private computeTwrReturns(
    nav: Decimal,
    todayIso: string,
    openingIso: string,
    openingNav: Decimal | null,
    ytdFlows: { items: { signedBase: Decimal; date: Date }[] } | null,
    lifetimeFlows: { items: { signedBase: Decimal; date: Date }[] } | null,
    // The caller's already-fetched `earliestEventDay` (also the API's
    // `inceptionDate`) — passed in so the day is read once per request.
    earliest: string | null,
    // The caller's already-fetched inception-spanning daily NAV series (gap
    // days already omitted). Fetched by `getPortfolioMetrics` rather than here
    // because the day P&L needs the same rows — one sweep serves both.
    series: readonly { day: string; nav: Decimal }[],
  ): { ytd: Decimal | null; inception: Decimal | null } {
    if (earliest === null) return { ytd: null, inception: null };

    const histBeforeToday = series.filter((pt) => pt.day < todayIso);
    const terminal = { day: todayIso, nav };

    const toFlow = (it: { signedBase: Decimal; date: Date }): TwrrFlow => ({
      day: isoDay(it.date),
      base: it.signedBase,
    });

    // Inception: anchor is found by the calculator (first NAV>0).
    const inception =
      lifetimeFlows === null
        ? null
        : timeSpanSync('calc.twrr', () =>
            calculateTwrr({
              points: [...histBeforeToday, terminal],
              flows: lifetimeFlows.items.map(toFlow),
            }),
          );

    // YTD: anchor explicitly at the prior-year-end close (windowed-return
    // baseline rule), then the intra-year daily points, then the live terminal.
    const ytd =
      ytdFlows === null || openingNav === null
        ? null
        : timeSpanSync('calc.twrr', () =>
            calculateTwrr({
              points: [
                { day: openingIso, nav: openingNav },
                ...histBeforeToday.filter((pt) => pt.day > openingIso),
                terminal,
              ],
              flows: ytdFlows.items.map(toFlow),
            }),
          );

    return { ytd, inception };
  }

  /**
   * P&L since the previous day's close, in base currency, plus the same figure
   * as a percent of that close. Feeds the dashboard's "P&L · 1D" card.
   *
   *   dayPnl       = liveNav − navPrevClose − netFlowsDatedTodayOrLater
   *   dayPnlReturn = dayPnl ÷ navPrevClose × 100
   *
   * Subtracting the flows is what stops a deposit from reading as profit —
   * the same NAV-identity shape as `ytdPnl`, over a one-day window.
   *
   * Three details that are easy to get wrong. The reasoning behind each, and
   * the accepted residuals, are in `API_CONTRACTS.md` (GET /portfolio/nav, `dayPnl`).
   *
   * 1. **Today's flows are valued at the LIVE FX rate** — the same rates `nav`
   *    was marked with. (Literally the same object: a DEPOSIT always leaves a
   *    `Balance` row, so every cashflow currency is already in the loader's
   *    fetch, `widerMissing` is empty and the refetch that would replace
   *    `fxRates` never runs.) NOT own-date historical
   *    FX like every other flow
   *    term in this file. The capital being removed is sitting inside `nav` at
   *    the live rate, so subtracting it at any other rate leaves a residue of
   *    `amount × (liveRate − otherRate)` that would read as real one-day P&L.
   *    Over a year that residue is noise; over one day it can be the whole
   *    number. Using the live rate makes the subtraction cancel exactly.
   * 2. **`date >= todayStart`, not `date === today`.** The cash write hooks
   *    credit `Balance` at write time regardless of the record's date, so a
   *    FUTURE-dated deposit is already inside `nav` while the previous-day
   *    snapshot excludes it. Midnight UTC, never the journal timezone
   *    (convention 12 / ADR-20).
   * 3. **DEPOSIT / WITHDRAWAL only.** PROFIT / COST are realised P&L already
   *    absorbed through NAV by the cash hooks, and FX conversions / BUY / SELL
   *    are internal cash movement — including any of them would double-count.
   *
   * Gaps (never a fabricated "0", unlike the older `ytdPnl` / `totalPnl`): no
   * activity at all, or a previous-day row missing INSIDE the portfolio's
   * lifetime, give `null`. A previous day BEFORE inception is NOT a gap — the
   * sweep deliberately stores no pre-inception rows because that NAV is
   * provably 0 — so the money is real and only the return (base 0) is `null`.
   * Note a missing PRICE does not reach the gap branch: the sweep carries the
   * last known close forward, so it still produces a row (see `API_CONTRACTS.md`, `dayPnl`). What
   * DOES reach it is a day the sweep could not value at all — no prior close
   * anywhere, or a broken historical flow-FX baseline.
   */
  private computeDayPnl(
    nav: Decimal,
    baseCurrency: string,
    fxRates: Record<string, number>,
    todayIso: string,
    inceptionDate: string | null,
    series: readonly { day: string; nav: Decimal }[],
    // The caller's already-loaded cashflow rows. Typed to the Prisma enum (not
    // a loose `string`) so a mistyped literal in the filter below cannot
    // compile. The query already restricts these to DEPOSIT / WITHDRAWAL; the
    // guard below is the second line of defence if that ever widens.
    cashflows: readonly {
      type: CashflowType;
      currency: string;
      amount: Decimal;
      date: Date;
    }[],
  ): { dayPnl: Decimal | null; dayPnlReturn: Decimal | null } {
    const none = { dayPnl: null, dayPnlReturn: null };
    if (inceptionDate === null) return none;

    // Shared with the sweep's own day stepping so the two cannot drift.
    const prevIso = prevIsoDay(todayIso);

    let prevNav: Decimal;
    const prevPoint = series.find((pt) => pt.day === prevIso);
    if (prevPoint !== undefined) {
      prevNav = prevPoint.nav;
    } else if (prevIso < inceptionDate) {
      // Pre-inception: a real 0, not an unknown (see `nav-history.service.ts`
      // — those days are provably empty and deliberately never stored).
      prevNav = ZERO;
    } else {
      // A missing row inside the portfolio's own lifetime IS a data gap.
      return none;
    }

    const todayStart = new Date(`${todayIso}T00:00:00.000Z`);
    let flowsInBase = ZERO;
    for (const cf of cashflows) {
      if (cf.date < todayStart) continue;
      if (cf.type !== 'DEPOSIT' && cf.type !== 'WITHDRAWAL') continue;
      // `requireFxRate` cannot throw here, but only because the live XIRR loop
      // above calls it for EVERY row of this same array — outside its
      // DEPOSIT/WITHDRAWAL branch — so a missing rate has already 503'd the
      // whole request before we get here. Keep that call where it is.
      const inBase = cf.amount.times(
        requireFxRate(fxRates, cf.currency, baseCurrency),
      );
      flowsInBase =
        cf.type === 'DEPOSIT'
          ? flowsInBase.plus(inBase)
          : flowsInBase.minus(inBase);
    }

    const dayPnl = nav.minus(prevNav).minus(flowsInBase);
    // A non-positive opening NAV gives the percent no measurable base; the
    // money value is still a real fact and stays.
    const dayPnlReturn = prevNav.gt(0)
      ? dayPnl.div(prevNav).times(HUNDRED)
      : null;
    return { dayPnl, dayPnlReturn };
  }

  // ─── shared loader ──────────────────────────────────────────────────────────

  /**
   * Single load used by both `getOpenPositions` and `getPortfolioMetrics` so
   * a request that needs both endpoints can call once. (Today each endpoint
   * runs the loader independently — fine, but a controller-level cache
   * could collapse the duplicate at hot-path scale.)
   *
   * Order of operations:
   *   1. Load Portfolio (currency, rPercentage), open positions, balances.
   *   2. Batch-load each open position's first BUY/SELL txn (for initialEntry).
   *   3. Fetch live prices + FX in parallel.
   *   4. Compute marketValueInBase per position → sum for marketExposure.
   *   5. cashBalance from Σ Balance × FX. NAV = cash + exposure.
   *   6. Derive percentOfNav, sizeR (NAV-dependent) per position.
   */
  private async loadPortfolioState(portfolioId: string): Promise<{
    baseCurrency: string;
    openPositions: CalcPosition[];
    fxRates: Record<string, number>;
    cashBalance: Decimal;
    /**
     * `marketExposure` / `nav` are PARTIAL (priced rows only) whenever
     * `missingPriceTickers` is non-empty — callers must check it before
     * serving either value. `getPortfolioMetrics` fails loud (503
     * PRICE_DATA_UNAVAILABLE, FX-parity); `getOpenPositions` never exposes
     * them (its NAV-derived per-position fields are already nulled row-wise).
     */
    marketExposure: Decimal;
    nav: Decimal;
    missingPriceTickers: string[];
    /** When the FX rates used were observed; null = none needed / unknown. */
    fxRatesAsOf: string | null;
    /** True = served from last-known-good because the live provider was down. */
    fxRatesStale: boolean;
  }> {
    // `Balance` is intentionally NOT soft-deletable (eager-seeded at signup;
    // never user-deletable; rows are mutated in place by the write hooks).
    // No `deletedAt: null` filter needed here. If a future migration adds
    // soft-delete to Balance, this query needs the filter — flag the
    // omission explicitly so the next reader doesn't assume it's a bug.
    const [portfolio, positions, balances] = await timeSpan(
      'db.portfolio',
      () =>
        Promise.all([
          this.prisma.portfolio.findUnique({ where: { id: portfolioId } }),
          this.prisma.position.findMany({
            where: {
              portfolioId,
              deletedAt: null,
              currentQuantity: { not: 0 },
            },
            orderBy: { entryDate: 'desc' },
          }),
          this.prisma.balance.findMany({ where: { portfolioId } }),
        ]),
    );

    // Defence-in-depth: even though `getDefaultPortfolioId` upstream throws
    // NotFound on a missing portfolio, the cached id could go stale once the
    // portfolio-delete API lands. Surface 404 instead of letting a Prisma
    // P2025 propagate as 500 (Convention #5).
    if (!portfolio) {
      throw new NotFoundException(`Portfolio ${portfolioId} not found`);
    }

    // Batch-load each open position's BUY/SELL trades so we can derive, in ONE
    // query: initialEntry = first trade price, and the last priced trade below.
    // Income rows (DIVIDEND/OTHERS) are not needed here — they are already
    // inside `realisedPnl`.
    const firstTradeByPositionId = new Map<string, Transaction>();
    // Last BUY/SELL per position — the CUSTOM-asset price fallback: when no
    // manual price has been set yet, the most recent trade price is the last
    // real observation (never a fabricated 0). Iteration is date-asc, so a
    // plain overwrite keeps the latest.
    const lastTradeByPositionId = new Map<string, Transaction>();
    if (positions.length > 0) {
      const trades = await timeSpan('db.trades', () =>
        this.prisma.transaction.findMany({
          where: {
            positionId: { in: positions.map((p) => p.id) },
            type: { in: ['BUY', 'SELL'] },
            deletedAt: null,
          },
          orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        }),
      );
      for (const t of trades) {
        if (t.type === 'BUY' || t.type === 'SELL') {
          if (!firstTradeByPositionId.has(t.positionId)) {
            firstTradeByPositionId.set(t.positionId, t);
          }
          // Only a priced-and-quantified trade is a price OBSERVATION — the
          // SAME predicate the historical series builder applies to its
          // anchors (`buildCustomPriceResolvers`), so the live terminal and
          // the stored today row can never pick different trades.
          if (t.quantity && t.price) {
            lastTradeByPositionId.set(t.positionId, t);
          }
        }
      }
    }

    // FX is only needed when at least one currency in play differs from the
    // portfolio's base currency. A USD-base portfolio holding only USD
    // positions and USD balances doesn't need to hit the FX provider — and
    // shouldn't 503 just because the provider is down.
    const baseCurrency = portfolio.currency;
    const currenciesInUse = new Set<string>([baseCurrency]);
    for (const p of positions) currenciesInUse.add(p.currency);
    for (const b of balances) currenciesInUse.add(b.currency);
    const needsFx =
      currenciesInUse.size > 1 || !currenciesInUse.has(baseCurrency);

    // CUSTOM positions never reach the market-data layer — no Redis key, no
    // provider, no self-heal. Their price resolves locally below.
    const tickerEntries = positions
      .filter(
        (p): p is typeof p & { assetType: 'STOCK' | 'CRYPTO' } =>
          p.assetType !== 'CUSTOM',
      )
      .map((p) => ({
        ticker: p.ticker,
        assetType: p.assetType,
        canonicalSymbol: p.canonicalSymbol,
        ...(p.cryptoAssetId ? { cryptoAssetId: p.cryptoAssetId } : {}),
      }));
    // Poll-with-omit: give the self-heal primes a short window to close a cold
    // cache, then take whatever resolved. Missing prices are surfaced
    // structurally below (never a fabricated 0) — the metrics caller fails
    // loud on them, the open-positions caller serves nulls.
    // `market.wait` is the PARENT of the prices/FX phases below. They are
    // sibling branches of this one `Promise.all`, so their spans OVERLAP:
    // reading them additively would invent work (a 2.1s request can honestly
    // log `prices.wait=2000ms fx.fetch=1900ms`). The parent carries the real
    // wall-clock contribution; the children say which branch dominated it.
    const [currentPrices, fxResponse] = await timeSpan('market.wait', () =>
      Promise.all([
        tickerEntries.length > 0
          ? this.marketData.getBatchPriceDetails(
              tickerEntries,
              PRICE_POLL_TIMEOUT_MS,
              'omit',
            )
          : Promise.resolve({} as Record<string, PriceDetail>),
        needsFx
          ? this.fetchFXRates(baseCurrency)
          : // Single-currency portfolio: no provider call, so nothing can be
            // stale and there is no observation time to report.
            Promise.resolve({
              base: baseCurrency,
              rates: { [baseCurrency]: 1 },
              asOf: null,
              stale: false,
            }),
      ]),
    );
    const fxRates = fxResponse.rates;

    // First pass: marketValueInBase per position → marketExposure → NAV.
    // Also carry each position's live change figures (absolute + fraction
    // percent) for the open-positions DTO. `change` is null for crypto and
    // whenever the provider gave no figure — never fabricated as 0.
    type PositionPartial = {
      position: Position;
      currentPrice: Decimal | null;
      priceChange: Decimal | null;
      priceChangePercent: Decimal | null;
      fxRate: Decimal;
      // Null when currentPrice is null — mark-to-market is unknowable without
      // a price; a fabricated 0 would silently understate NAV (convention 14).
      marketValue: Decimal | null;
      marketValueInBase: Decimal | null;
    };
    const partials: PositionPartial[] = positions.map((position) => {
      const fxRate = requireFxRate(fxRates, position.currency, baseCurrency);
      let currentPrice: Decimal | null;
      let priceChange: Decimal | null = null;
      let priceChangePercent: Decimal | null = null;
      if (position.assetType === 'CUSTOM') {
        // The LATEST-day real observation wins: the manual price, unless a
        // BUY/SELL trade is dated on a LATER UTC day (a trade logged after
        // the last manual re-price is newer information); the manual price
        // wins a same-day tie. This is exactly the historical series' final
        // anchor (flat carry-forward), so live NAV and the stored today
        // snapshot row agree. Never a fabricated 0 — null only when the
        // position has neither observation. change / changePercent stay
        // null: there is no daily-close concept for a manually-priced asset.
        const lastTrade = lastTradeByPositionId.get(position.id);
        const lastTradePrice = lastTrade?.price ?? null;
        if (
          position.manualPrice !== null &&
          position.manualPriceUpdatedAt !== null
        ) {
          currentPrice =
            lastTrade !== undefined &&
            lastTradePrice !== null &&
            isoDay(lastTrade.date) > isoDay(position.manualPriceUpdatedAt)
              ? lastTradePrice
              : position.manualPrice;
        } else {
          currentPrice = lastTradePrice;
        }
      } else {
        const detail =
          currentPrices[
            priceResultKey({
              assetType: position.assetType,
              ticker: position.ticker,
              canonicalSymbol: position.canonicalSymbol,
              ...(position.cryptoAssetId
                ? { cryptoAssetId: position.cryptoAssetId }
                : {}),
            })
          ];
        currentPrice = detail !== undefined ? new Decimal(detail.price) : null;
        priceChange =
          detail?.change != null ? new Decimal(detail.change) : null;
        // changePercent crosses the wire as a fraction (0.0095 = 0.95%).
        priceChangePercent =
          detail?.changePercent != null
            ? percentToFraction(new Decimal(detail.changePercent))
            : null;
      }
      const marketValue =
        currentPrice !== null
          ? position.currentQuantity.times(currentPrice)
          : null;
      return {
        position,
        currentPrice,
        priceChange,
        priceChangePercent,
        fxRate,
        marketValue,
        marketValueInBase:
          marketValue !== null ? marketValue.times(fxRate) : null,
      };
    });

    // Positions whose current price is unknown (live Redis miss the poll
    // window didn't heal, or a CUSTOM position with no observation yet).
    // While this is non-empty, marketExposure / NAV — and everything derived
    // from them — cannot be computed honestly: the metrics caller fails loud
    // (503 PRICE_DATA_UNAVAILABLE), and the per-position NAV-derived fields
    // below are null on every row.
    // De-duped: two open positions on the same symbol report the ticker once.
    const missingPriceTickers = [
      ...new Set(
        partials
          .filter((x) => x.currentPrice === null)
          .map((x) => x.position.ticker),
      ),
    ];
    const pricesComplete = missingPriceTickers.length === 0;

    const cashBalance = balances.reduce(
      (sum, b) =>
        sum.plus(
          b.amount.times(requireFxRate(fxRates, b.currency, baseCurrency)),
        ),
      ZERO,
    );
    // NOTE: when `missingPriceTickers` is non-empty this sum — and the nav /
    // rValue derived from it — is PARTIAL (priced rows only). It is never
    // served: the metrics caller throws before using it, and every
    // NAV-derived per-position field below is gated to null. Summed here
    // anyway so the complete case stays a single pass.
    const marketExposure = partials.reduce(
      (sum, x) =>
        x.marketValueInBase !== null ? sum.plus(x.marketValueInBase) : sum,
      ZERO,
    );
    const nav = cashBalance.plus(marketExposure);
    const rValue = computeRValue(nav, portfolio.rPercentage);

    // Second pass: derive NAV-dependent fields per position.
    const openPositions: CalcPosition[] = partials.map(
      ({
        position,
        currentPrice,
        priceChange,
        priceChangePercent,
        fxRate,
        marketValue,
        marketValueInBase,
      }) => {
        // Reconstruct accumulator state from denormalized columns so the
        // shared `derivePnl` math owns the unrealisedPnl / totalPnl rules.
        // totalCost is signed (positive for longs, negative for shorts);
        // averageEntryPrice on Position is unsigned, quantity carries the
        // sign — multiplying gives the correct signed totalCost.
        const totalCost = position.currentQuantity.times(
          position.averageEntryPrice,
        );
        // Only quantity/totalCost/realisedPnl drive derivePnl; the lifetime
        // aggregate fields aren't reconstructable from denormalized columns and
        // derivePnl never reads them, so the empty-accumulator zeros stand in.
        const pnl = derivePnl(
          {
            ...emptyAccumulator(position.ticker, position.assetType),
            quantity: position.currentQuantity,
            totalCost,
            realisedPnl: position.realisedPnl,
          },
          currentPrice,
        );

        const firstTrade = firstTradeByPositionId.get(position.id);
        const initialEntry: Decimal | null = firstTrade?.price ?? null;
        const initialStopLoss: Decimal | null = position.initialStopLoss;
        // For risk-in-R, fall back to initialStopLoss when the user has not
        // yet set a current stop. The DTO field `currentStopLoss` (below)
        // still emits the raw column so the UI can show "no stop set".
        const stopForRisk: Decimal | null =
          position.currentStopLoss ?? position.initialStopLoss;

        // NAV-derived fields are null on EVERY row while any position's price
        // is missing: rValue / the NAV denominator are unknowable, and a
        // partial-NAV figure would be a wrong number, not an approximation.
        const riskInR = pricesComplete
          ? computeRiskInR(
              currentPrice,
              stopForRisk,
              position.currentQuantity,
              fxRate,
              rValue,
            )
          : null;
        const positionSizeInR = pricesComplete
          ? computePositionSizeInR(
              initialEntry,
              initialStopLoss,
              position.currentQuantity,
              fxRate,
              rValue,
            )
          : null;

        const percentOfNav =
          !pricesComplete || marketValueInBase === null
            ? null
            : nav.gt(0)
              ? marketValueInBase.div(nav).times(HUNDRED)
              : ZERO;

        return {
          id: position.id,
          ticker: position.ticker,
          assetType: position.assetType,
          exchange: position.exchange,
          currency: position.currency,
          entryDate: position.entryDate.toISOString(),
          exitDate: position.exitDate?.toISOString() ?? null,
          initialStopLoss,
          currentStopLoss: position.currentStopLoss,
          remarks: position.remarks,
          cryptoAssetId: position.cryptoAssetId,
          exchangeId: position.exchangeId,
          canonicalSymbol: position.canonicalSymbol,
          customName: position.customName,
          manualPrice: position.manualPrice,
          manualPriceUpdatedAt:
            position.manualPriceUpdatedAt?.toISOString() ?? null,
          // Resolved from the asset master by `getOpenPositions` (the only caller
          // that returns these to the API) — kept null on the NAV-only metrics
          // path so it doesn't pay for the lookup. Same pattern as benchmarks.
          assetName: null,
          benchmark: position.benchmark,
          targetNavPercent: position.targetNavPercent,
          createdAt: position.createdAt.toISOString(),
          tags: position.tags,
          lastTransactionDate:
            position.lastTransactionDate?.toISOString() ?? null,

          quantity: position.currentQuantity,
          initialEntry,
          avgEntry: pnl.avgEntry,
          currentPrice,
          priceChange,
          priceChangePercent,
          marketValue,
          marketValueInBase,
          totalPnl: pnl.totalPnl,
          unrealisedPnl: pnl.unrealisedPnl,
          realisedPnl: position.realisedPnl,
          // Lifetime invested cost basis (the lifetime-return denominator,
          // lifetime return) — null until the opening-leg aggregates exist.
          lifetimeCostBasis:
            position.lifetimeAvgEntryPrice !== null &&
            position.openedQuantity !== null
              ? position.lifetimeAvgEntryPrice.times(
                  position.openedQuantity.abs(),
                )
              : null,
          percentOfNav,
          riskInR,
          positionSizeInR,
          isOpen: pnl.isOpen,
          // Filled by `getOpenPositions` (the only caller that returns
          // CalcPositions to the API). Stays null when CalcPositions are
          // consumed internally (e.g. NAV-only metrics path).
          benchmarkPriceAtEntry: null,
          benchmarkPriceAtWindowEnd: null,
        };
      },
    );

    return {
      baseCurrency,
      openPositions,
      fxRates,
      fxRatesAsOf: fxResponse.asOf,
      fxRatesStale: fxResponse.stale,
      cashBalance,
      marketExposure,
      nav,
      missingPriceTickers,
    };
  }

  // ─── FX rate fetch (fail loud on full failure; `requireFxRate` above also
  //     fails loud per-currency when a non-base currency is missing from the
  //     provider response). ─────────────────────────────────────────────────

  private async fetchFXRates(baseCurrency: string) {
    try {
      // `allowStale` is an explicit LANE, not an inferred proxy: these are the
      // READ paths (dashboard metrics, open-positions list), where a
      // last-known-good rate during a sustained provider outage beats blanking
      // every base-currency figure — and the response carries `stale`/`asOf`
      // so the UI can say so. The WRITE paths deliberately do NOT opt in:
      // `convertAmount` (recurring FX generation) and the `/market/fx-rates`
      // proxy would bake a stale rate into a persistent record, so they keep
      // failing loud / deferring.
      return await this.marketData.getFXRates(baseCurrency, {
        allowStale: true,
      });
    } catch {
      throw new ServiceUnavailableException({
        errorCode: 'FX_RATES_UNAVAILABLE',
        message:
          'FX rates are temporarily unavailable. Portfolio metrics cannot be computed accurately. Please retry shortly.',
      });
    }
  }

  /**
   * Convert `amount` from one currency to another at the LATEST FX rate, or
   * return `null` when the rate is unavailable. Unlike the metrics path
   * (`requireFxRate`, which fails loud), this returns null so a non-interactive
   * caller — the recurring-FX generator — can DEFER rather than fabricate a
   * value (convention 14 / gap-never-fabricate). `getFXRates(to)` returns rates
   * as "value of 1 unit of `currency` in `to`", so `rates[from]` is exactly the
   * to-per-from factor. Same-currency is a no-op (rate 1).
   */
  async convertAmount(
    amount: Decimal,
    fromCurrency: string,
    toCurrency: string,
  ): Promise<Decimal | null> {
    if (fromCurrency === toCurrency) return amount;
    try {
      const { rates } = await this.marketData.getFXRates(toCurrency);
      const rate = rates[fromCurrency];
      // `getFXRates` encodes a provider-missing rate as 0 (it stores
      // `rate === 0 ? 0 : 1/rate`), and a real FX rate is never 0 — so treat
      // 0 / undefined / null all as "unavailable" and return null rather than
      // minting a fabricated `amount × 0 = 0` conversion (convention 14).
      if (rate === undefined || rate === null || rate === 0) return null;
      return amount.times(new Decimal(rate));
    } catch {
      return null;
    }
  }
}

/**
 * Open-positions default-sort comparator: most recently transacted first,
 * nulls last (positions with no live transactions trail). Tiebreaks on the
 * id so the order is deterministic across requests.
 *
 * Date comparison is lexicographic on the ISO 8601 strings produced by
 * `Date.prototype.toISOString()`. That format is fixed-width
 * (`YYYY-MM-DDTHH:mm:ss.sssZ`, always zero-padded UTC), so lexicographic
 * order equals chronological order. The `lastTransactionDate` field on
 * `CalcPosition` is populated exclusively from `Date.toISOString()` in
 * `loadPortfolioState`, so this guarantee holds end-to-end.
 */
function byLastTransactionDateDesc(a: CalcPosition, b: CalcPosition): number {
  const aDate = a.lastTransactionDate;
  const bDate = b.lastTransactionDate;
  if (aDate === bDate) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  if (aDate === null) return 1;
  if (bDate === null) return -1;
  if (aDate > bDate) return -1;
  if (aDate < bDate) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
