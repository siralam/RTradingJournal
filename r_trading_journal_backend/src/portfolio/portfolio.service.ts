import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { Decimal, ZERO } from './calculators/decimal';
import { buildPositions } from './calculators/position-builder';
import { calculatePortfolioMetrics } from './calculators/portfolio-metrics';
import {
  CalcPosition,
  CalcPositionMetadata,
  PortfolioMetrics,
} from './calculators/types';
import {
  collectTickerEntries,
  toCalcCashflow,
  toCalcPositionMetadata,
  toCalcTransaction,
} from './adapters/prisma-to-calc';

export interface PortfolioAggregate {
  positions: CalcPosition[];
  metrics: PortfolioMetrics;
}

const DEFAULT_R_PERCENTAGE = new Decimal('1.0');

/**
 * PortfolioService — orchestrator for cross-entity aggregation.
 *
 * Loads transactions, cashflows, position records, user settings, market
 * prices, and FX rates for a user, then runs the two-pass position build:
 *   1. First pass uses NAV=0 to derive market exposure → portfolio metrics.
 *   2. Second pass re-runs the build with the real NAV so each position's
 *      %NAV and positionSizeInR are accurate.
 *
 * The positions module consumes `aggregate()` for the read path; the
 * portfolio controller consumes it for `GET /portfolio/nav`.
 */
@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
  ) {}

  async aggregate(userId: string): Promise<PortfolioAggregate> {
    const [settings, positions, transactions, cashflows] = await Promise.all([
      this.prisma.userSettings.findUnique({ where: { userId } }),
      this.prisma.position.findMany({ where: { userId } }),
      this.prisma.transaction.findMany({
        where: { userId },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.cashflow.findMany({ where: { userId } }),
    ]);

    const baseCurrency = settings?.currency ?? 'USD';
    const rPercentage = settings?.rPercentage ?? DEFAULT_R_PERCENTAGE;

    // Shape Prisma rows into calculator-layer types.
    const calcTransactions = transactions.map(toCalcTransaction);
    const calcCashflows = cashflows.map(toCalcCashflow);
    const positionTags: Record<string, string[]> = {};
    const positionMetadata: Record<string, CalcPositionMetadata> = {};
    const tickerCurrencies: Record<string, string> = {};
    for (const p of positions) {
      positionTags[p.ticker] = p.tags;
      positionMetadata[p.ticker] = toCalcPositionMetadata(p);
      tickerCurrencies[p.ticker] = p.currency || 'USD';
    }

    const tickerEntries = collectTickerEntries(positions, transactions);

    // Fetch market data + FX in parallel. FX failure is fatal — we'd otherwise
    // serve incorrect cross-currency aggregations silently.
    const [currentPrices, fxRatesResponse] = await Promise.all([
      tickerEntries.length > 0
        ? this.marketData.getBatchPrices(tickerEntries)
        : Promise.resolve({} as Record<string, number>),
      this.fetchFXRates(baseCurrency),
    ]);
    const fxRates = fxRatesResponse.rates;

    // First pass: NAV unknown.
    const firstPassPositions = buildPositions({
      transactions: calcTransactions,
      currentPrices,
      positionTags,
      positionMetadata,
      rPercentage,
      nav: ZERO,
      fxRates,
    });

    const metrics = calculatePortfolioMetrics(
      calcTransactions,
      calcCashflows,
      firstPassPositions,
      fxRates,
      tickerCurrencies,
    );

    // Second pass with real NAV → accurate percentOfNav and positionSizeInR.
    const finalPositions = buildPositions({
      transactions: calcTransactions,
      currentPrices,
      positionTags,
      positionMetadata,
      rPercentage,
      nav: metrics.nav,
      fxRates,
    });

    return { positions: finalPositions, metrics };
  }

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
