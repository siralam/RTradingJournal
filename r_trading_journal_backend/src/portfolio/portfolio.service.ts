import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AssetType, Position, Prisma, Transaction } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { Decimal, HUNDRED, ZERO } from './calculators/decimal';
import { derivePnl } from './calculators/pnl-calculator';
import {
  computePositionSizeInR,
  computeRiskInR,
  computeRValue,
} from './calculators/r-calculator';
import { CalcPosition, PortfolioMetrics } from './calculators/types';
import { calculateXirr, XirrCashflow } from './calculators/xirr-calculator';
import { NavHistoryService } from './nav-history.service';
import { DEFAULT_PORTFOLIO_NAME } from './constants';

const DEFAULT_PORTFOLIO_CACHE_MAX = 10_000;
const DEFAULT_PORTFOLIO_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Resolve `currency`'s FX rate against `baseCurrency` from the provider map.
 *
 * Strict per-currency: when `currency` is non-base AND missing from `rates`,
 * we throw `FX_RATES_UNAVAILABLE` rather than silently treating it as 1.0.
 * A partially-incomplete provider response (e.g. base USD, response missing
 * JPY) would otherwise misreport JPY-denominated NAV / P&L as if 1 JPY = 1
 * USD. The frontend already handles this error code (banner + `--`
 * placeholders) so failing loud is the correct behaviour.
 */
const requireFxRate = (
  rates: Record<string, number>,
  currency: string,
  baseCurrency: string,
): Decimal => {
  if (currency === baseCurrency) return new Decimal(1);
  const rate = rates[currency];
  if (rate === undefined) {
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
    return state.openPositions;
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
  ): Promise<{
    positions: Position[];
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    };
  }> {
    const trimmedSearch = search?.trim();
    const matchingAssetTypes = trimmedSearch
      ? Object.values(AssetType).filter((assetType) =>
          assetType.toLowerCase().includes(trimmedSearch.toLowerCase()),
        )
      : [];
    const assetTypeOr: Prisma.PositionWhereInput[] =
      matchingAssetTypes.length > 0
        ? [{ assetType: { in: matchingAssetTypes } }]
        : [];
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
          ],
        }
      : {};

    const where: Prisma.PositionWhereInput = {
      portfolioId,
      deletedAt: null,
      currentQuantity: 0,
      lastTransactionDate: { not: null },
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

      const searchSql = trimmedSearch
        ? Prisma.sql`AND (
            p.ticker ILIKE ${'%' + trimmedSearch + '%'}
            OR p."assetType"::text ILIKE ${'%' + trimmedSearch + '%'}
            OR p.remarks ILIKE ${'%' + trimmedSearch + '%'}
          )`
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
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  // ─── portfolio metrics (NAV / cash / exposure / totalPnl / XIRR) ────────────

  async getPortfolioMetrics(portfolioId: string): Promise<PortfolioMetrics> {
    const state = await this.loadPortfolioState(portfolioId);
    let { fxRates } = state;
    const { baseCurrency, cashBalance, marketExposure, nav, openPositions } =
      state;

    // Single SUM-by-currency over closed positions — avoids loading every
    // closed-position row just to add up realisedPnl.
    // Single Cashflow query over both bucket types (PROFIT/COST and
    // DEPOSIT/WITHDRAWAL) — half the round-trips of the original two
    // separate findManys.
    // DIVIDEND/OTHERS are NOT pulled here; they are already in
    // Position.realisedPnl via the pnl-calculator. Pulling them again would
    // double-count.
    const [closedSums, cashflows] = await Promise.all([
      this.prisma.position.groupBy({
        by: ['currency'],
        where: {
          portfolioId,
          deletedAt: null,
          currentQuantity: 0,
          lastTransactionDate: { not: null },
        },
        _sum: { realisedPnl: true },
      }),
      this.prisma.cashflow.findMany({
        where: {
          portfolioId,
          deletedAt: null,
          type: { in: ['PROFIT', 'COST', 'DEPOSIT', 'WITHDRAWAL'] },
        },
        select: { type: true, currency: true, amount: true, date: true },
      }),
    ]);

    // The loader's FX scope only covered open positions + balances. Closed
    // realisedPnl currencies and cashflow currencies may add new entries.
    // If any of them are non-base AND missing from fxRates, refetch with
    // the wider scope. Cheap (provider's own short-TTL cache absorbs a
    // double-call within one request).
    const wider = new Set<string>();
    for (const c of closedSums) wider.add(c.currency);
    for (const c of cashflows) wider.add(c.currency);
    const missing = [...wider].filter(
      (c) => c !== baseCurrency && fxRates[c] === undefined,
    );
    if (missing.length > 0) {
      fxRates = (await this.fetchFXRates(baseCurrency)).rates;
    }

    const closedPnlInBase = closedSums.reduce(
      (sum, row) =>
        sum.plus(
          (row._sum.realisedPnl ?? ZERO).times(
            requireFxRate(fxRates, row.currency, baseCurrency),
          ),
        ),
      ZERO,
    );
    const openPnlInBase = openPositions.reduce(
      (sum, p) =>
        sum.plus(
          p.totalPnl.times(requireFxRate(fxRates, p.currency, baseCurrency)),
        ),
      ZERO,
    );

    let profitCostAdjustment = ZERO;
    // External cashflows for XIRR: deposits = capital in (negative from
    // investor's POV), withdrawals = capital out (positive). PROFIT/COST are
    // internal NAV adjustments — already reflected in NAV's growth, so they
    // are NOT external XIRR flows.
    const xirrFlows: XirrCashflow[] = [];
    for (const cf of cashflows) {
      const inBase = cf.amount.times(
        requireFxRate(fxRates, cf.currency, baseCurrency),
      );
      if (cf.type === 'PROFIT')
        profitCostAdjustment = profitCostAdjustment.plus(inBase);
      else if (cf.type === 'COST')
        profitCostAdjustment = profitCostAdjustment.minus(inBase);
      else if (cf.type === 'DEPOSIT')
        xirrFlows.push({ amount: inBase.negated(), date: cf.date });
      else if (cf.type === 'WITHDRAWAL')
        xirrFlows.push({ amount: inBase, date: cf.date });
    }

    const totalPnl = openPnlInBase
      .plus(closedPnlInBase)
      .plus(profitCostAdjustment);

    // Resolve the same undefined / total-loss fallbacks the XIRR series can
    // hit, so `xirr` and `projectedAnnualReturn` always tell a consistent
    // story regardless of which terminal date is used.
    const resolveXirr = (flows: XirrCashflow[]): Decimal => {
      const rate = calculateXirr(flows);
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

    const now = new Date();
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

    // True calendar-YTD money-weighted return (design §6.4): seed the XIRR
    // series with the opening NAV @ 1 Jan as the first inflow, then this
    // year's external cashflows, then the live terminal NAV @ now. Distinct
    // from projectedAnnualReturn (which anchors the *terminal* at year-end and
    // needs no opening snapshot).
    const year = now.getUTCFullYear();
    const jan1 = new Date(Date.UTC(year, 0, 1));
    // Windowed-return baseline invariant (design §6.4): a return measured
    // *over* a window must baseline against the close of the day *before* the
    // window opens, never a day inside it. A getNavOnDate(D) sweep folds every
    // event with day ≤ D, so the window's own first day already contains that
    // day's flows — using it as the opening NAV would double-count any
    // New-Year's-Day deposit. YTD's window is the calendar year, so the
    // opening snapshot is the *prior* year's 31 Dec close (pure pre-year
    // capital, zero current-year events); every current-year flow is then a
    // clean intra-year contribution with no off-by-one.
    const priorYearEnd = new Date(Date.UTC(year - 1, 11, 31));
    // Constructed at exactly midnight UTC, so the ISO date-slice is exact and
    // timezone-stable — keep it midnight if this is ever edited.
    const openingIso = priorYearEnd.toISOString().slice(0, 10);
    const openingNav = await this.navHistory.getNavOnDate(
      portfolioId,
      openingIso,
    );
    let ytdReturn: Decimal;
    if (openingNav === null) {
      // 1 Jan NAV is a §6.3 gap (a held position lacked price/FX, so the
      // year's opening capital cannot be valued). Never fabricate a number —
      // fall back to the same "0" sentinel as xirr so the metric story stays
      // consistent.
      ytdReturn = ZERO;
    } else {
      const ytdFlows: XirrCashflow[] = [];
      // Opening NAV is the pre-year capital (prior 31 Dec close), dated at the
      // year boundary (1 Jan) as the first inflow so the XIRR horizon is
      // exactly 1 Jan → now (capital in = negative, mirroring the DEPOSIT
      // convention; terminal NAV positive). A zero opening means the account
      // is younger than this year: skip it so the series reduces to intra-year
      // flows + terminal — the honest YTD for a sub-1-year account (exactly
      // the case the projectedAnnualReturn TODO.md note flags as mislabelled).
      if (!openingNav.isZero()) {
        ytdFlows.push({ amount: openingNav.negated(), date: jan1 });
      }
      // Every current-year external flow is a clean intra-year contribution:
      // openingNav (prior-year-end) contains zero current-year events, so
      // `>= 1 Jan` is correct with no double-count.
      for (const f of xirrFlows) {
        if (f.date >= jan1) ytdFlows.push(f);
      }
      // Terminal = live NAV @ now; opening uses the historical sweep's
      // last-known close. The small live-vs-historical basis is inherent to
      // the metric and accepted (design §6.4).
      const ytdSeries = nav.gt(0)
        ? [...ytdFlows, { amount: nav, date: now }]
        : ytdFlows;
      ytdReturn = resolveXirr(ytdSeries);
    }

    return {
      nav,
      totalPnl,
      xirr,
      projectedAnnualReturn,
      ytdReturn,
      marketExposure,
      cashBalance,
    };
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
    marketExposure: Decimal;
    nav: Decimal;
  }> {
    // `Balance` is intentionally NOT soft-deletable (eager-seeded at signup;
    // never user-deletable; rows are mutated in place by the write hooks).
    // No `deletedAt: null` filter needed here. If a future migration adds
    // soft-delete to Balance, this query needs the filter — flag the
    // omission explicitly so the next reader doesn't assume it's a bug.
    const [portfolio, positions, balances] = await Promise.all([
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
    ]);

    // Defence-in-depth: even though `getDefaultPortfolioId` upstream throws
    // NotFound on a missing portfolio, the cached id could go stale once the
    // portfolio-delete API lands. Surface 404 instead of letting a Prisma
    // P2025 propagate as 500 (Convention #5).
    if (!portfolio) {
      throw new NotFoundException(`Portfolio ${portfolioId} not found`);
    }

    // Batch-load each open position's first BUY/SELL txn so initialEntry is
    // accurate. One query, N rows, grouped client-side.
    const firstTradeByPositionId = new Map<string, Transaction>();
    if (positions.length > 0) {
      const trades = await this.prisma.transaction.findMany({
        where: {
          positionId: { in: positions.map((p) => p.id) },
          type: { in: ['BUY', 'SELL'] },
          deletedAt: null,
        },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      });
      for (const t of trades) {
        if (!firstTradeByPositionId.has(t.positionId)) {
          firstTradeByPositionId.set(t.positionId, t);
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

    const tickerEntries = positions.map((p) => ({
      ticker: p.ticker,
      assetType: p.assetType,
      canonicalSymbol: p.canonicalSymbol,
      ...(p.cryptoAssetId ? { cryptoAssetId: p.cryptoAssetId } : {}),
    }));
    const [currentPrices, fxRates] = await Promise.all([
      tickerEntries.length > 0
        ? this.marketData.getBatchPrices(tickerEntries)
        : Promise.resolve({} as Record<string, number>),
      needsFx
        ? this.fetchFXRates(baseCurrency).then((r) => r.rates)
        : Promise.resolve<Record<string, number>>({ [baseCurrency]: 1 }),
    ]);

    // First pass: marketValueInBase per position → marketExposure → NAV.
    type PositionPartial = {
      position: Position;
      currentPrice: Decimal | null;
      fxRate: Decimal;
      marketValue: Decimal;
      marketValueInBase: Decimal;
    };
    const partials: PositionPartial[] = positions.map((position) => {
      const fxRate = requireFxRate(fxRates, position.currency, baseCurrency);
      const priceKey =
        position.assetType === 'CRYPTO' && position.cryptoAssetId
          ? position.cryptoAssetId
          : position.ticker;
      const rawPrice = currentPrices[priceKey];
      const currentPrice =
        rawPrice !== undefined ? new Decimal(rawPrice) : null;
      const marketValue =
        currentPrice !== null
          ? position.currentQuantity.times(currentPrice)
          : ZERO;
      return {
        position,
        currentPrice,
        fxRate,
        marketValue,
        marketValueInBase: marketValue.times(fxRate),
      };
    });

    const cashBalance = balances.reduce(
      (sum, b) =>
        sum.plus(
          b.amount.times(requireFxRate(fxRates, b.currency, baseCurrency)),
        ),
      ZERO,
    );
    const marketExposure = partials.reduce(
      (sum, x) => sum.plus(x.marketValueInBase),
      ZERO,
    );
    const nav = cashBalance.plus(marketExposure);
    const rValue = computeRValue(nav, portfolio.rPercentage);

    // Second pass: derive NAV-dependent fields per position.
    const openPositions: CalcPosition[] = partials.map(
      ({ position, currentPrice, fxRate, marketValue, marketValueInBase }) => {
        // Reconstruct accumulator state from denormalized columns so the
        // shared `derivePnl` math owns the unrealisedPnl / totalPnl rules.
        // totalCost is signed (positive for longs, negative for shorts);
        // averageEntryPrice on Position is unsigned, quantity carries the
        // sign — multiplying gives the correct signed totalCost.
        const totalCost = position.currentQuantity.times(
          position.averageEntryPrice,
        );
        const pnl = derivePnl(
          {
            ticker: position.ticker,
            assetType: position.assetType,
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

        const riskInR = computeRiskInR(
          currentPrice,
          stopForRisk,
          position.currentQuantity,
          fxRate,
          rValue,
        );
        const positionSizeInR = computePositionSizeInR(
          initialEntry,
          initialStopLoss,
          position.currentQuantity,
          fxRate,
          rValue,
        );

        const percentOfNav = nav.gt(0)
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
          createdAt: position.createdAt.toISOString(),
          tags: position.tags,

          quantity: position.currentQuantity,
          initialEntry,
          avgEntry: pnl.avgEntry,
          currentPrice,
          marketValue,
          marketValueInBase,
          totalPnl: pnl.totalPnl,
          unrealisedPnl: pnl.unrealisedPnl,
          realisedPnl: position.realisedPnl,
          percentOfNav,
          riskInR,
          positionSizeInR,
          isOpen: pnl.isOpen,
        };
      },
    );

    return {
      baseCurrency,
      openPositions,
      fxRates,
      cashBalance,
      marketExposure,
      nav,
    };
  }

  // ─── FX rate fetch (fail loud on full failure; `requireFxRate` above also
  //     fails loud per-currency when a non-base currency is missing from the
  //     provider response). ─────────────────────────────────────────────────

  private async fetchFXRates(baseCurrency: string) {
    try {
      return await this.marketData.getFXRates(baseCurrency);
    } catch {
      throw new ServiceUnavailableException({
        errorCode: 'FX_RATES_UNAVAILABLE',
        message:
          'FX rates are temporarily unavailable. Portfolio metrics cannot be computed accurately. Please retry shortly.',
      });
    }
  }
}
