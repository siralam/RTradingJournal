import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MailService } from '../mail/mail.service';
import type {
  StalePriceAlertParams,
  StalePriceAlertRow,
} from '../mail/templates/stale-price-alert.template';
import { parseAdminEmails } from '../common/admin-emails';
import { exchangeCodeFromSymbol } from '../common/symbol';
import { isStockMarketOpen } from './market-hours';
import { usesFinnhubQuote } from './symbol-venue';
import {
  parseCachedStockPrice,
  stockListingSymbol,
  stockPriceCacheKey,
} from './stock-price-cache';
import {
  parseStockPriceHealth,
  stockPriceHealthKey,
} from './stock-price-health';
import { StockRefreshService } from './stock-refresh.service';
import type {
  StockRefreshHeartbeat,
  TrackedStockListing,
} from './stock-refresh.service';
import {
  ALERT_STATE_TTL_SECONDS,
  STALE_AFTER_MS,
  evaluateStalePrices,
  nextAlertState,
  parseStaleAlertState,
  staleAlertStateKey,
} from './stale-price-alarm';
import type {
  StalePriceCheckInput,
  StalePriceReport,
  StaleListing,
} from './stale-price-alarm';

/**
 * After a restart the cached prices can be as old as the downtime, and the
 * refresh loop needs a few minutes to catch up. Waiting one full stale limit
 * means a just-booted server never reports its own downtime as "stale" — a
 * downtime is visible elsewhere (DEPLOY.md), and a short deploy never comes
 * near 20 minutes anyway.
 */
const BOOT_GRACE_MS = STALE_AFTER_MS;

/** How many listings the WARN log line names (the email lists them all). */
const LOG_NAME_LIMIT = 10;

/**
 * Stale live stock price alarm: every 5 minutes, check that each
 * listing the refresh loop owns, whose market is open, was fetched in the last
 * 20 minutes. If not, email every `ADMIN_EMAILS` address — at most once a day
 * per listing — with what is needed to find the cause.
 *
 * Measures the real fetch time (`updatedAt`) instead of estimating a delay
 * from the number of tickers, so it needs no holiday calendar: on a holiday the
 * loop still fetches (the provider repeats the last price) and `updatedAt`
 * stays fresh.
 *
 * Out of scope: a provider that keeps serving a FROZEN price (fresh
 * `updatedAt`, old `providerAsOf`) — not a fault in this system.
 *
 * Why `updatedAt` and not `providerAsOf`: `providerAsOf` would read a holiday as
 * "1 day late" and an illiquid stock as late when we fetched it seconds ago.
 * A listing is checked only if its market is open now AND was open 20 min ago:
 * right after the open its price is still yesterday's, and the refresh queue
 * only sees a newly opened market at its next rebuild (up to ~2 cycles later).
 * Rejected: an outside dead-man ping (an uptime check belongs to the whole
 * site, not to this alarm); a global cooldown (a second outage the same day
 * would go unseen).
 *
 * Other accepted residuals: an on-demand prime's success-delete can land between
 * the loop's read and write of the failure record, so a run may be ignored a
 * little early (after being reported once). A failed Redis read skips the check
 * (`mgetOrThrow`; the lenient `mget` answers all-null, which would read as
 * "every price missing"). A missing price record with a healthy Redis counts as
 * stale, so a just-emptied Redis can send one email before the loop refills it.
 *
 * Runs on every api instance. There is one today; with several, each would
 * send its own email (accepted).
 */
@Injectable()
export class StalePriceAlarmService {
  private readonly logger = new Logger(StalePriceAlarmService.name);
  private readonly bootedAt = Date.now();
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly refresh: StockRefreshService,
  ) {}

  @Cron('*/5 * * * *', { timeZone: 'UTC' })
  async handleCron(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.check(new Date());
    } catch (error) {
      this.logger.error(
        `Stale-price check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** One check. Public for tests; production runs it from the cron. */
  async check(now: Date): Promise<void> {
    if (now.getTime() - this.bootedAt < BOOT_GRACE_MS) return;
    const recipients = parseAdminEmails(
      this.config.get<string>('ADMIN_EMAILS'),
    );
    if (recipients.length === 0) return;
    // Without Redis we can neither read prices nor remember what we sent, so
    // a check would only produce an email every 5 minutes.
    if (!this.redis.isAvailable) return;

    const heartbeat = this.refresh.getHeartbeat();
    const openSince = new Date(now.getTime() - STALE_AFTER_MS);
    let skippedNoFinnhubKey = 0;
    const watched: Array<{
      entry: TrackedStockListing;
      listing: string;
      usesFinnhub: boolean;
    }> = [];
    for (const entry of await this.refresh.collectTrackedListings()) {
      // "Open long enough": open now AND 20 minutes ago. Right after a market
      // opens, its price is still the previous session's, and the loop only
      // picks a newly opened market up at its next queue rebuild.
      if (
        !isStockMarketOpen(entry.canonicalSymbol, entry.currency, now) ||
        !isStockMarketOpen(entry.canonicalSymbol, entry.currency, openSince)
      ) {
        continue;
      }
      const usesFinnhub = usesFinnhubQuote(
        entry.canonicalSymbol,
        entry.exchangeCode,
      );
      // The loop never fetches US listings without a Finnhub key; that is a
      // configuration fact, reported as a count, not a daily alarm per listing.
      if (usesFinnhub && !heartbeat.finnhubConfigured) {
        skippedNoFinnhubKey += 1;
        continue;
      }
      watched.push({ entry, listing: stockListingSymbol(entry), usesFinnhub });
    }
    if (watched.length === 0) return;

    const listings = watched.map((w) => w.listing);
    // The strict read: a failed read must stop the check, never look like
    // "every price is missing" (an email per listing) or "nothing was ever
    // reported" (an email every 5 minutes).
    let prices: (string | null)[];
    let healths: (string | null)[];
    let alertStates: (string | null)[];
    try {
      [prices, healths, alertStates] = await Promise.all([
        this.redis.mgetOrThrow(listings.map(stockPriceCacheKey)),
        this.redis.mgetOrThrow(listings.map(stockPriceHealthKey)),
        this.redis.mgetOrThrow(listings.map(staleAlertStateKey)),
      ]);
    } catch (error) {
      this.logger.warn(
        `Stale-price check skipped: Redis read failed (${error instanceof Error ? error.message : String(error)})`,
      );
      return;
    }

    const inputs: StalePriceCheckInput[] = watched.map((w, i) => ({
      listing: w.listing,
      exchange:
        w.entry.exchangeCode ??
        (w.usesFinnhub ? 'US' : exchangeCodeFromSymbol(w.listing)),
      provider: w.usesFinnhub ? 'FINNHUB' : 'YAHOO',
      price: prices[i] === null ? null : parseCachedStockPrice(prices[i]),
      health: parseStockPriceHealth(healths[i]),
      alertState: parseStaleAlertState(alertStates[i]),
    }));
    const report = evaluateStalePrices(inputs, now);
    await this.keepIgnoredListingsIgnored(report);
    if (!report.shouldSend) {
      if (report.stale.length > 0) {
        this.logger.debug(
          `${report.stale.length} stale live price(s), all already reported or ignored`,
        );
      }
      return;
    }

    const openPositions = await this.countOpenPositions(
      report.stale.map((s) => s.listing),
    );
    this.logger.warn(this.logLine(report));
    const params = this.toEmail(report, now, openPositions, {
      heartbeat,
      skippedNoFinnhubKey,
    });
    const results = await Promise.all(
      recipients.map((to) => this.mail.sendStalePriceAlert(to, params)),
    );
    const sent = results.filter(Boolean).length;
    if (sent === 0) {
      // Remember nothing: the next check tries again instead of staying
      // silent for a day about an email nobody received.
      this.logger.error(
        `Stale-price alert email failed for all ${recipients.length} recipient(s); will retry on the next check`,
      );
      return;
    }

    const reported = report.stale.filter((s) => s.status === 'ALERT');
    await this.redis.setMany(
      reported.map((s) => ({
        key: staleAlertStateKey(s.listing),
        value: JSON.stringify(nextAlertState(s, now)),
        ttlSeconds: ALERT_STATE_TTL_SECONDS,
      })),
    );
    this.logger.log(
      `Stale-price alert sent to ${sent} of ${recipients.length} recipient(s); ${reported.length} listing(s) reported`,
    );
  }

  /**
   * Renew the alarm's memory of every listing it is ignoring. The failure
   * record never expires while the loop keeps failing (each failure renews
   * its TTL), but the alert state is only written when an email goes out —
   * without this, a dead listing would come back as NEW every 7 days.
   */
  private async keepIgnoredListingsIgnored(
    report: StalePriceReport,
  ): Promise<void> {
    const ignored = report.stale.filter(
      (s) => s.status === 'LONG_FAILING' && s.alertState !== null,
    );
    if (ignored.length === 0) return;
    await this.redis.setMany(
      ignored.map((s) => ({
        key: staleAlertStateKey(s.listing),
        value: JSON.stringify(s.alertState),
        ttlSeconds: ALERT_STATE_TTL_SECONDS,
      })),
    );
  }

  /**
   * Open positions (non-zero quantity) per listing, across all users — a
   * count only, to show how much a stale price matters. `null` per listing
   * when the query fails: the email still goes out.
   */
  private async countOpenPositions(
    listings: string[],
  ): Promise<Map<string, number> | null> {
    try {
      const rows = await this.prisma.position.findMany({
        where: {
          assetType: 'STOCK',
          deletedAt: null,
          NOT: { currentQuantity: 0 },
          OR: [
            { canonicalSymbol: { in: listings } },
            { canonicalSymbol: null, ticker: { in: listings } },
          ],
        },
        select: { ticker: true, canonicalSymbol: true },
      });
      const counts = new Map<string, number>(listings.map((l) => [l, 0]));
      for (const row of rows) {
        const listing = stockListingSymbol(row);
        if (counts.has(listing)) counts.set(listing, counts.get(listing)! + 1);
      }
      return counts;
    } catch (error) {
      this.logger.warn(
        `Could not count open positions for the stale-price alert: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private logLine(report: StalePriceReport): string {
    const count = (status: StaleListing['status']) =>
      report.stale.filter((s) => s.status === status).length;
    const providers = report.providers
      .map((p) => `${p.provider} ${p.stale}/${p.checked} stale`)
      .join(', ');
    const named = report.stale
      .filter((s) => s.status === 'ALERT')
      .slice(0, LOG_NAME_LIMIT)
      .map(
        (s) =>
          `${s.listing}(${s.provider}, ${s.ageMs === null ? 'no price' : `${Math.floor(s.ageMs / 60_000)}m`}, ${s.health === null ? 'never attempted' : `failing x${s.health.failCount}: ${s.health.lastError}`})`,
      )
      .join(' ');
    return `Stale live prices: ${count('ALERT')} new, ${count('COOLDOWN')} already reported, ${count('LONG_FAILING')} ignored as long-failing — ${providers} — ${named}`;
  }

  private toEmail(
    report: StalePriceReport,
    now: Date,
    openPositions: Map<string, number> | null,
    extra: {
      heartbeat: StockRefreshHeartbeat;
      skippedNoFinnhubKey: number;
    },
  ): StalePriceAlertParams {
    const rows: StalePriceAlertRow[] = report.stale.map((s) => ({
      listing: s.listing,
      exchange: s.exchange,
      provider: s.provider,
      status: s.status,
      fetchedAt: s.price?.updatedAt ?? null,
      ageMinutes: s.ageMs === null ? null : Math.floor(s.ageMs / 60_000),
      providerAsOf: s.price?.providerAsOf ?? null,
      failure:
        s.health === null
          ? null
          : {
              firstFailedAt: s.health.firstFailedAt,
              lastFailedAt: s.health.lastFailedAt,
              failCount: s.health.failCount,
              lastError: s.health.lastError,
            },
      openPositions: openPositions?.get(s.listing) ?? null,
    }));
    const hb = extra.heartbeat;
    return {
      checkedAt: now.toISOString(),
      staleAfterMinutes: STALE_AFTER_MS / 60_000,
      rows,
      providers: report.providers,
      refreshLoop: {
        lastCycleCompletedAt: hb.lastCycleCompletedAt?.toISOString() ?? null,
        tickStartedAt: hb.tickStartedAt?.toISOString() ?? null,
        queueLength: hb.queueLength,
        cycleSize: hb.cycleSize,
        finnhubConfigured: hb.finnhubConfigured,
      },
      skippedNoFinnhubKey: extra.skippedNoFinnhubKey,
    };
  }
}
