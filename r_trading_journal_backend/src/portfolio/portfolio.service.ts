import {
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { CalcPosition, PortfolioMetrics } from './calculators/types';
import { DEFAULT_PORTFOLIO_NAME } from './constants';

export interface PortfolioAggregate {
  positions: CalcPosition[];
  metrics: PortfolioMetrics;
}

const DEFAULT_PORTFOLIO_CACHE_MAX = 10_000;

/**
 * PortfolioService — orchestrator for cross-entity aggregation.
 *
 * Step B scope: only `getDefaultPortfolioId` is live. The legacy
 * `aggregate()` is stubbed pending Step C, which replaces it with the
 * three small read-path methods (`getOpenPositions`, `getClosedPositions`,
 * `getPortfolioMetrics`) defined in the spec.
 */
@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    // MarketDataService kept in DI for Step C (FX + price reads). Unused in Step B.

    private readonly marketData: MarketDataService,
  ) {}

  /**
   * Resolves the user's default portfolio. Every user gets one auto-seeded
   * at signup (see `UsersService.create`). Multi-portfolio support is
   * schema-only for now; controllers call this once per request.
   *
   * Cached because (userId → defaultPortfolioId) is effectively immutable
   * for the user's lifetime: the row is created at signup, never renamed,
   * and currently has no API path to delete it. A simple Map gives O(1) hit;
   * eviction kicks in past `DEFAULT_PORTFOLIO_CACHE_MAX` entries (FIFO via
   * Map insertion order, refreshed on hit so it behaves as LRU). Sized for
   * the 100k-user target — at ~80 bytes per entry, 10k caps memory at
   * ~800 KB even when fully populated.
   *
   * If/when a "delete portfolio" API path is added, it must call
   * `invalidateDefaultPortfolioCache(userId)` before completing.
   */
  async getDefaultPortfolioId(userId: string): Promise<string> {
    const cached = this.defaultPortfolioCache.get(userId);
    if (cached !== undefined) {
      // Refresh insertion order so this entry survives the next eviction.
      this.defaultPortfolioCache.delete(userId);
      this.defaultPortfolioCache.set(userId, cached);
      return cached;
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

    this.defaultPortfolioCache.set(userId, portfolio.id);
    if (this.defaultPortfolioCache.size > DEFAULT_PORTFOLIO_CACHE_MAX) {
      const iterator = this.defaultPortfolioCache.keys().next();
      if (!iterator.done) {
        this.defaultPortfolioCache.delete(iterator.value);
      }
    }
    return portfolio.id;
  }

  invalidateDefaultPortfolioCache(userId: string): void {
    this.defaultPortfolioCache.delete(userId);
  }

  private readonly defaultPortfolioCache = new Map<string, string>();

  /**
   * STUB — replaced in Step C of the portfolio + balance redesign.
   *
   * The old transaction-walk approach is incompatible with the new schema
   * (position/transaction now key off portfolioId, and NAV is derived from
   * Σ Balance × FX + Σ open marketValueInBase, not by replaying every txn).
   * Step C rewrites this method into three small ones:
   *   - getOpenPositions(portfolioId)
   *   - getClosedPositions(portfolioId, sortBy, sortDir, page, pageSize)
   *   - getPortfolioMetrics(portfolioId)
   *
   * Until then, /portfolio/nav fails loud rather than returning silently
   * wrong numbers.
   */
  // eslint-disable-next-line @typescript-eslint/require-await
  async aggregate(userId: string): Promise<PortfolioAggregate> {
    void userId;
    throw new NotImplementedException({
      errorCode: 'PORTFOLIO_AGGREGATE_NOT_IMPLEMENTED',
      message:
        'Portfolio aggregation is being rewritten (Step C of portfolio + balance redesign). Use /portfolio/nav after Step C lands.',
    });
  }
}
