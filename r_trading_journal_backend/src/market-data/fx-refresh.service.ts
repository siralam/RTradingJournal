import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from './market-data.service';

/**
 * Refresh cadence. Deliberately well inside `FX_RATES_TTL` (15 min) rather
 * than close to it: at 5 minutes, TWO consecutive tick failures still leave a
 * valid key, so a brief provider wobble never becomes a user-visible cliff.
 * Matching the TTL instead would mean any single failed tick hands the next
 * dashboard load a cold cache — exactly the latency this service exists to
 * remove.
 */
export const FX_REFRESH_INTERVAL_MS = 5 * 60_000;

/**
 * The interval must stay comfortably inside the cache TTL — that margin is the
 * whole mechanism, not a tuning preference. Asserted by a test rather than
 * described in a comment, because the two constants live in different files
 * and nothing else would fail if someone "simplified" the interval up to the
 * TTL (which would silently restore the latency cliff).
 */
export const FX_TTL_SAFETY_FACTOR = 2;

/**
 * Deferred first run: let the app finish booting (bind the port) before the
 * initial refresh — same pattern as the other refresh services. Shorter than
 * theirs because FX sits on the dashboard's critical path, and Redis usually
 * still holds a warm key across a restart anyway (it is a separate container),
 * so this is a top-up rather than a cold start.
 */
const FIRST_RUN_DELAY_MS = 10_000;

/**
 * Keeps the `fx_rates:*` Redis keys warm so a **user request is never the
 * thing that discovers the cache expired**.
 *
 * Before this existed, `fx_rates:<base>` was filled lazily on a cache miss,
 * which meant that every 15 minutes one unlucky dashboard refresh paid a
 * synchronous round-trip to the FX provider (up to a 10s timeout) inside its
 * own request. That is a periodic multi-second latency cliff landing on a real
 * user, and it is invisible in averages because it hits one request in many.
 *
 * Scope is the base currencies actually in use (`Portfolio.currency`), not all
 * of `SUPPORTED_CURRENCIES`: warming nine when one is held would be eight
 * pointless provider calls per tick. A currency starts being warmed as soon as
 * some portfolio uses it, and stops when none does.
 */
@Injectable()
export class FxRefreshService implements OnModuleInit {
  private readonly logger = new Logger(FxRefreshService.name);
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
  ) {}

  onModuleInit() {
    // Fire-and-forget: never block bootstrap on a third-party provider. A
    // failure here is self-healing — the interval retries, and the read path
    // still falls back to its own on-demand fetch.
    setTimeout(() => {
      void this.tick();
    }, FIRST_RUN_DELAY_MS);
  }

  @Interval(FX_REFRESH_INTERVAL_MS)
  async handleInterval(): Promise<void> {
    await this.tick();
  }

  async tick(): Promise<void> {
    // A slow provider must not let ticks pile up on each other.
    if (this.isProcessing) {
      this.logger.debug('Previous FX refresh still running — skipping');
      return;
    }
    this.isProcessing = true;
    try {
      // Redis unavailable → every write below is silently swallowed and no key
      // is warmed. Say so, rather than reporting a successful refresh.
      if (!this.marketData.isPriceCacheAvailable) {
        this.logger.warn(
          'FX pre-warm skipped: the Redis cache is unavailable, so nothing can be warmed.',
        );
        return;
      }

      const bases = await this.baseCurrenciesInUse();
      if (bases.length === 0) return;

      // Sequential, not Promise.all: this is a background top-up with no
      // deadline, and the currency count is tiny. Serialising keeps the
      // provider request rate flat instead of bursting.
      let refreshed = 0;
      for (const base of bases) {
        try {
          await this.marketData.refreshFXRates(base);
          refreshed++;
        } catch (err) {
          // One bad currency must not abort the rest of the tick. Warn, not
          // error: the read path still has its own on-demand fetch, and the
          // existing key stays valid until its TTL.
          this.logger.warn(
            `FX pre-warm failed for ${base}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      this.logger.debug(
        `FX pre-warm refreshed ${refreshed}/${bases.length} base currencies`,
      );
    } catch (err) {
      this.logger.error('FX pre-warm tick failed', err);
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Distinct `Portfolio.currency` values — the bases anything actually needs.
   *
   * Raw SQL on purpose. Prisma Client applies `distinct` **in memory**, so
   * `findMany({ distinct: ['currency'] })` ships every portfolio row into Node
   * every 5 minutes to compute a set of at most nine strings. Doing the
   * `DISTINCT` in Postgres removes that transfer and materialisation.
   *
   * Honest limit: this is still a sequential scan — `Portfolio` has no index on
   * `currency`, and Postgres cannot skip-scan — so the *scan* cost still grows
   * with the user count even though the answer does not. Acceptable at the
   * ~100k target (CLAUDE.md rule 11) for a 5-minute background tick; if it ever
   * matters, the fix is an index, not another round of client-side filtering.
   */
  private async baseCurrenciesInUse(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ currency: string }[]>`
      SELECT DISTINCT currency FROM "Portfolio"
    `;
    return rows.map((r) => r.currency);
  }
}
