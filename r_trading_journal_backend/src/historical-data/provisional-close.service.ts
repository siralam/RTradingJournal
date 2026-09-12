import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  isStockMarketOpen,
  liveTradingDayUtc,
} from '../market-data/market-hours';
import {
  parseCachedStockPrice,
  stockPriceCacheKey,
} from '../market-data/stock-price-cache';
import { getStockBenchmarks } from '../common/benchmarks';
import { CLOSE_INGESTED_EVENT } from './events';
import type { CloseIngestedEvent } from './events';

/**
 * How long a provisional row may go unreconciled before it is worth a WARN.
 * Three days clears an ordinary weekend plus one holiday, so anything above it
 * means the provider is not going to publish that bar on its own.
 */
const PROVISIONAL_STALE_DAYS = 3;

/** Cap on rows NAMED in the alarm; the exact total is reported alongside. */
const STALE_ROWS_LOGGED = 10;

/**
 * The alarm's headline case — a provider that returns `close: null` for a day
 * indefinitely — is permanent by definition, so re-stating it on the sweep's
 * own 5-minute cadence would be 288 identical lines a day. At this interval it
 * stays visible without becoming the noise that makes real alarms unread
 * (`DEPLOY.md` §6c log retention).
 */
const STALE_ALARM_INTERVAL_MS = 60 * 60 * 1000;

/**
 * How stale a quote vintage may be and still be worth writing.
 *
 * `parseQuoteVintage` deliberately admits anything up to ten years, because its
 * question is "is this a timestamp at all" and it leaves freshness to "the
 * consumer, which knows the session calendar". This is that consumer, and this
 * is that check. Five days covers a long weekend plus a holiday; beyond it the
 * provider has not printed recently, and writing an isolated bar for a session
 * that old fills no usable gap (its neighbours stay empty) while dragging every
 * holder's `computedThrough` back to that date for a multi-year NAV recompute.
 *
 * Note the relationship to `SETTLE_DAYS` (4) in `historical-price-cache.ts`:
 * this being LARGER leaves a one-day window where a provisional can land on a
 * day whose nearest-prior answer was already cached under the 30-day
 * immutable-fact TTL (that cache has no ingest-time invalidation — a
 * pre-existing, documented caveat). Narrow and self-correcting within the
 * month; recorded because the two constants live in different files and their
 * ordering is what makes it reachable.
 */
const MAX_VINTAGE_AGE_DAYS = 5;

/**
 * Minimum gap between repeats of the SAME warning.
 *
 * Every condition this service warns about is persistent by construction — an
 * ambiguous pair is two rows in `Position`, a malformed cache record survives
 * its 7-day TTL, an unreconciled bar is one the provider will not publish. On a
 * 5-minute cron each would otherwise be 288 identical lines a day, which is the
 * volume at which a real alarm stops being read (`DEPLOY.md` §6c).
 */
const WARN_REPEAT_INTERVAL_MS = 60 * 60 * 1000;

/**
 * How long a sweep may be in flight before a later one overrides the latch.
 *
 * `finally` protects against a THROW, not against a promise that never settles
 * — a half-open Redis socket, or a Prisma call parked behind the eviction's
 * advisory lock. Without a deadline the feature then stops producing bars with
 * no log line at all (the "still running" path is `debug`, which is off in
 * production) and the only symptom is the unrelated ADR-29 alarm. Three missed
 * ticks is long enough that a merely slow sweep is never overridden.
 */
const STALE_LATCH_MS = 15 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One instrument the sweep may write a provisional close for. */
interface SweepEntry {
  /** Live-cache key — always `Position.ticker`. */
  ticker: string;
  /** `stock_price_history` key — `canonicalSymbol ?? ticker`. */
  historyKey: string;
  /** As stored. Nullable on legacy rows; passed to the refresh-parity gate. */
  canonicalSymbol: string | null;
  /** The position's own quote currency. Only a FALLBACK — see `writeOne`. */
  positionCurrency: string;
  /** True when holders disagree about that fallback, so it may not be used. */
  currencyDisputed?: boolean;
}

/** An entry that passed every gate and is ready to write. */
interface Candidate {
  entry: SweepEntry;
  day: string;
  close: string;
}

/**
 * Writes a **provisional** daily close from our own live price once a venue's
 * session has ended, so a trading day has a close in `stock_price_history`
 * before 00:00 UTC turns that day into a historical chart node (ADR-76).
 *
 * Why this exists at all: the provider is not reliably the fastest source of
 * its own settled bar, and sometimes not a source at all. Yahoo withholds the
 * just-closed session's daily bar for hours, and for some listings returns
 * `close: null` for a day indefinitely — verified for `2800.HK` / `2828.HK` on
 * 2026-09-11, while our live cache held the correct close the whole time. The
 * backfill remains the authority; this only fills the window where the
 * authority has nothing to say, and yields to it the moment it does.
 *
 * ### The rules that keep this safe
 *
 * **Dated by the PROVIDER's print time, never our fetch time.** `providerAsOf`
 * is what makes the whole design work: a price can never be filed under a
 * session later than the one it was printed in. That single property turns four
 * separate wrong-close failures — a frozen provider, a pre-open fetch, a market
 * holiday, and the padding-wrap attribution for Tokyo/Korea — into writes that
 * land on a day whose row already exists, and so do nothing at all.
 *
 * **Written only when the venue has closed.** Quote-time attribution prevents
 * dating a price too LATE; it cannot prevent writing an in-progress price under
 * the correct (current) day. The gate is `isStockMarketOpen` — padded close
 * plus a 2h grace — which is deliberately the SAME predicate
 * `StockRefreshService.rebuildQueue` uses to decide what to refresh. That
 * alignment is load-bearing, not a coincidence: the instant this gate opens is
 * the instant the refresh loop stopped touching the ticker, so the cached value
 * is by construction the last one captured during the grace window, i.e. the
 * settled close. Changing either side without the other reintroduces the
 * intraday-price-as-close bug.
 *
 * **`ON CONFLICT DO NOTHING`.** A provisional row can therefore never overwrite
 * a settled one, and the sweep is idempotent, which is what lets it run every
 * few minutes as its own retry.
 *
 * **A gap, never a guess.** A missing record, an unparseable one, a missing or
 * unusable vintage, a non-positive price, an ambiguous instrument — each writes
 * nothing (convention 14 / ADR-06).
 *
 * ### Cadence
 *
 * Every 5 minutes rather than on a per-venue "just closed" edge. The US window
 * — the tightest — opens the gate at 23:30 UTC against a 00:00 deadline, so a
 * once-per-venue firing that failed (a deploy, a restart, a transient Redis
 * error) would have no retry at all. At 5 minutes it gets six.
 */
@Injectable()
export class ProvisionalCloseService {
  private readonly logger = new Logger(ProvisionalCloseService.name);
  private isProcessing = false;
  private processingSince = 0;
  /** Last time each distinct warning was emitted — see WARN_REPEAT_INTERVAL_MS.
   * Process-local and reset by a restart, which is correct for the single-API
   * droplet this deploys to; a second replica would warn once per replica. */
  private readonly lastWarnAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('*/5 * * * *', { timeZone: 'UTC' })
  async handleScheduledSweep(): Promise<void> {
    await this.sweep().catch((err: unknown) =>
      // `sweep` handles its own failures, so this is unreachable today — but an
      // unreachable failure that is also invisible is the worst kind.
      this.logger.error(
        `Provisional close sweep rejected: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  /**
   * Emit `message` at most once per `WARN_REPEAT_INTERVAL_MS` for a given
   * `key`. The clock is passed in so the throttle follows the same injected
   * time as the rest of the sweep.
   */
  private warnThrottled(key: string, now: Date, message: string): void {
    const last = this.lastWarnAt.get(key) ?? 0;
    if (now.getTime() - last < WARN_REPEAT_INTERVAL_MS) return;
    this.lastWarnAt.set(key, now.getTime());
    this.logger.warn(message);
  }

  /**
   * `now` is injected rather than read from the clock inside, so specs can pin
   * a session boundary without faking global time — which would also replace
   * the timers Prisma's connection pool relies on.
   */
  async sweep(now: Date = new Date()): Promise<void> {
    if (this.isProcessing) {
      if (now.getTime() - this.processingSince < STALE_LATCH_MS) {
        this.logger.debug('Previous sweep still running — skipping');
        return;
      }
      // Past the deadline the previous sweep is not slow, it is stuck. Take the
      // latch anyway and say so loudly: a silently dead sweep is the failure
      // this service can least afford, given its daily 00:00 UTC deadline.
      this.warnThrottled(
        'stuck-latch',
        now,
        `Previous provisional sweep has been in flight for over ${STALE_LATCH_MS / 60000} minutes — ` +
          'overriding the latch. Something is hung on Redis or Postgres.',
      );
    }
    this.isProcessing = true;
    this.processingSince = now.getTime();
    // The outer try exists solely for this `finally`. `isProcessing` is a latch
    // with no timeout: left true, every future sweep short-circuits and the
    // feature is silently dead until the process restarts.
    try {
      try {
        await this.writeProvisionalCloses(now);
      } catch (err) {
        this.logger.error(
          `Provisional close sweep failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        await this.reportStaleProvisional(now);
      } catch (err) {
        this.warnThrottled(
          'stale-query-failed',
          now,
          `Provisional staleness report failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async writeProvisionalCloses(now: Date): Promise<void> {
    const universe = await this.resolveUniverse(now);
    if (universe.length === 0) return;

    // One MGET rather than N round trips (the batching posture of ADR-67).
    const raw = await this.redis.mget(
      universe.map((e) => stockPriceCacheKey(e.ticker)),
    );

    // Pass 1 — decide what is writable. Everything here is pure and cheap, and
    // it usually eliminates the whole universe (every venue open, or nothing
    // new since the last sweep), which is why the DB work below is deferred
    // until after it rather than run for the full universe every 5 minutes.
    const candidates: Candidate[] = [];
    for (let i = 0; i < universe.length; i++) {
      const candidate = this.toCandidate(universe[i], raw[i], now);
      if (candidate) candidates.push(candidate);
    }
    if (candidates.length === 0) return;

    // The currency each key's bars are already recorded in — see `writeOne`.
    const storedCurrency = await this.resolveStoredCurrencies(
      candidates.map((c) => c.entry.historyKey),
    );

    let written = 0;
    for (const candidate of candidates) {
      written += await this.writeOne(candidate, storedCurrency);
    }
    if (written > 0) {
      this.logger.log(`Provisional closes written: ${written}`);
    }
  }

  /**
   * Everything that decides whether this entry may be written, and under which
   * day. Returns `null` for any gap.
   *
   * Wrapped so that ONE malformed cache record cannot take the rest of the
   * sweep down with it: the universe order is stable and a bad record survives
   * its 7-day TTL, so an escaping throw would block the same suffix of the
   * universe on every sweep for a week.
   */
  private toCandidate(
    entry: SweepEntry,
    cached: string | null,
    now: Date,
  ): Candidate | null {
    try {
      if (!cached) return null;

      // THE GATE. Three conditions, because "the session is over" is the one
      // judgement that, if wrong, writes an intraday price as a settled close —
      // and the vintage rule cannot catch that, since such a price genuinely
      // belongs to the day being written.
      //
      // 1. The venue's session, plus grace, is over — judged from the SYMBOL
      //    alone. Currency is passed as `null` deliberately: `resolveWindow`
      //    falls back to it for an unmapped exchange code, which would put a
      //    user-supplied `Position.currency` in charge of when we believe a
      //    market closed (a name recorded in EUR would open the gate at 19:00
      //    UTC, mid-session for a US venue). ADR-55 already established that
      //    currency does not identify a venue; it must not be promoted to the
      //    permission to write a globally shared fact. Passing null also means
      //    an unmapped symbol resolves to no window at all and errs OPEN, so it
      //    is never written — a gap, which is LIMIT-1.
      if (isStockMarketOpen(entry.historyKey, null, now)) return null;
      // 2. The REFRESH loop has also stopped for this ticker. Its window is
      //    resolved from `canonicalSymbol` (nullable) with currency as the
      //    fallback, which is not always the same resolution as (2) — a legacy
      //    row with no canonical symbol resolves by currency there and by
      //    ticker suffix here. ADR-76 calls this alignment load-bearing, so it
      //    is asserted rather than assumed: while the refresh is still
      //    rewriting the cached price every 60s, that price is not a close.
      if (isStockMarketOpen(entry.canonicalSymbol, entry.positionCurrency, now))
        return null;

      const live = parseCachedStockPrice(cached);
      if (!live) return null;
      // No vintage → the session this price belongs to is unknowable, and the
      // fetch time is not a substitute. Leave a gap.
      if (!live.providerAsOf) return null;
      const printedAt = new Date(live.providerAsOf);
      // The cache is an older, less-trusted surface than the provider boundary
      // that produced this string: `parseCachedStockPrice` only checks that it
      // IS a string. An unparseable one reaches `toISOString()` and throws.
      if (Number.isNaN(printedAt.getTime())) return null;
      // Freshness is this consumer's job (see MAX_VINTAGE_AGE_DAYS). Without
      // it, a halted or very illiquid listing whose last print was months ago
      // would file an isolated bar for that day AND drag every holder's
      // `computedThrough` back to it.
      if (now.getTime() - printedAt.getTime() > MAX_VINTAGE_AGE_DAYS * DAY_MS)
        return null;
      if (live.price === null || live.price <= 0) return null;

      return {
        entry,
        day: liveTradingDayUtc(
          printedAt,
          entry.historyKey,
          entry.positionCurrency,
        ),
        // Decimal contract: bind a plain decimal string and cast `::numeric`,
        // never an IEEE-754 number. `Decimal` also renders small values in full
        // rather than exponent form, which Postgres would reject on the cast.
        // This is the point where the live cache's float becomes a `numeric`
        // the rest of the pipeline treats as exact — the provider's own
        // fidelity ceiling, the same one the backfill's bars carry.
        close: new Prisma.Decimal(live.price).toFixed(),
      };
    } catch (err) {
      this.warnThrottled(
        `bad-record:${entry.historyKey}`,
        now,
        `Skipping ${entry.historyKey}: unusable live record (${err instanceof Error ? err.message : String(err)})`,
      );
      return null;
    }
  }

  /** Returns 1 if a row was inserted, 0 otherwise. */
  private async writeOne(
    { entry, day, close }: Candidate,
    storedCurrency: Map<string, string>,
  ): Promise<number> {
    // `currency` labels the money in `close`, and the live price is quoted in
    // the INSTRUMENT's currency, which is not necessarily the position's.
    // Prefer whatever the provider already established for this key, matching
    // the backfill's own precedence (provider first, position as fallback), so
    // a ticker's rows stay internally consistent.
    //
    // What this does NOT fix: nothing in `src/` reads this column today —
    // `NavHistoryService` selects only `{ticker, date, close}` and converts
    // using `Position.currency`. So a genuine instrument-vs-position currency
    // mismatch produces a wrong NAV regardless of the label here. That exposure
    // is pre-existing with the backfill, not introduced by this writer.
    const stored = storedCurrency.get(entry.historyKey);
    if ((stored === undefined || stored === '') && entry.currencyDisputed) {
      // No provider-established currency AND holders disagree about the
      // fallback: the label would be a coin toss. A gap instead.
      return 0;
    }
    const currency =
      stored !== undefined && stored !== '' ? stored : entry.positionCurrency;

    const inserted = await this.prisma.$executeRaw`
      INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
      VALUES (${entry.historyKey}, ${day}::date, ${close}::numeric, ${currency}, true)
      ON CONFLICT ("ticker", "date") DO NOTHING
    `;
    if (inserted === 0) return 0;

    // Emit ONLY on a real insert: the sweep re-attempts the same no-op row
    // every 5 minutes, and an unconditional emit would run a per-portfolio
    // eviction transaction ~288 times a day per ticker, dragging
    // `computedThrough` back each time — precisely the recompute the ADR-38
    // snapshot store exists to avoid.
    //
    // AWAITED, unlike the backfill's fire-and-forget emit, for two reasons. The
    // eviction fans out one `$transaction` per holding portfolio, and letting
    // those pile up behind a loop of inserts bursts past `DB_CONNECTION_LIMIT`
    // (10) against `max_connections` (25) on a 1-vCPU droplet. And because this
    // insert is `DO NOTHING`, the event fires exactly once for a given
    // (ticker, day) — it can never be re-emitted the way the backfill's 4×/day
    // re-ingest is, so it must not be racing anything.
    //
    // Awaiting proves the handlers RAN, not that they succeeded: the framework
    // wraps every `@OnEvent` in a try/catch that swallows rejections, so an
    // eviction can fail, be logged inside the listener, and still resolve here.
    // See ADR-76's accepted residual.
    //
    // `emitAsync` is `Promise.all` over the handlers, so it REJECTS if any of
    // them does. In practice the framework's own wrapper swallows first, so
    // this is future-proofing rather than a live path — but the row
    // is already committed by this point, so a future listener that throws must
    // not take the rest of the sweep's candidates down with it — the insert it
    // would abort has nothing to do with the handler that failed.
    try {
      await this.events.emitAsync(CLOSE_INGESTED_EVENT, {
        ticker: entry.historyKey,
        currency,
        earliestDay: day,
        provisional: true,
      } satisfies CloseIngestedEvent);
    } catch (err) {
      // Loud: this is the ADR-76 residual actually happening. The row stands,
      // but a NAV snapshot for that day may now be stale, and no re-emit is
      // coming.
      this.logger.error(
        `Provisional close for ${entry.historyKey}@${day} was written but its ` +
          `ingest event failed — NAV snapshots for that day may be stale: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return 1;
  }

  /**
   * Instruments whose live price may become a provisional bar: held STOCK
   * positions plus the always-refreshed benchmark whitelist.
   *
   * Keyed on `historyKey`, NOT on `ticker`, because the WRITE key is the one
   * that must be unique. Two users entering `2828` and `2828.HK` produce two
   * different live-cache keys with independently fetched prices, and both would
   * target the same history row — whichever landed first winning
   * non-deterministically.
   *
   * Deliberately NOT shared with `StockRefreshService.rebuildQueue`, despite
   * the similar query: that one dedupes by `Position.ticker` and keeps whichever
   * `canonicalSymbol` it sees first, which is harmless for a ticker-keyed cache
   * and wrong for a write into a global, cross-user table. Same query,
   * different invariant — the "don't force a misfit caller" rule.
   */
  private async resolveUniverse(now: Date): Promise<SweepEntry[]> {
    // No Prisma `distinct` here: on 5.22 without the native-distinct preview it
    // de-duplicates in the CLIENT, so it reads as a database-side operation
    // while being none. The de-dup below is explicit anyway, because it has to
    // DETECT conflicts rather than silently pick a winner.
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK', deletedAt: null },
      select: { ticker: true, canonicalSymbol: true, currency: true },
    });

    // Benchmarks are refreshed whether or not anyone holds them, and their
    // history feeds the chart's comparison lines (ADR-47). They go through the
    // SAME collision detection as held positions rather than being merged in
    // afterwards: a position with ticker `SPY` and canonicalSymbol `SPY.MX`
    // claims the live key `price:STOCK:SPY` — which `rebuildQueue` fills with
    // the MEXICAN price, because it prefers the row that has a canonical symbol
    // — so appending a bare `SPY → SPY` entry on a `has()` check alone would
    // file that price as SPY's own close, in the row every user's benchmark
    // line reads. Appending afterwards would also silently resurrect a key the
    // ambiguity pass had just deleted.
    const raw: SweepEntry[] = positions.map((p) => ({
      ticker: p.ticker,
      historyKey: p.canonicalSymbol ?? p.ticker,
      canonicalSymbol: p.canonicalSymbol,
      positionCurrency: p.currency,
    }));
    for (const symbol of getStockBenchmarks()) {
      raw.push({
        ticker: symbol,
        historyKey: symbol,
        canonicalSymbol: symbol,
        positionCurrency: 'USD',
      });
    }

    // Two collisions matter, and they are mirror images. Guarding only one
    // leaves the other silently picking a non-deterministic winner.
    const byHistoryKey = new Map<string, SweepEntry>();
    const keyForTicker = new Map<string, string>();
    const ambiguous = new Set<string>();
    /** History keys whose entries disagree on the FALLBACK currency. */
    const currencyDisputed = new Set<string>();

    for (const entry of raw) {
      // (a) One WRITE key, two readers. `2828` and `2828.HK` both resolve here
      // but read different live-cache keys with independently fetched prices;
      // whichever inserted first would win at random.
      const existing = byHistoryKey.get(entry.historyKey);
      if (existing) {
        if (existing.ticker !== entry.ticker) {
          ambiguous.add(entry.historyKey);
        } else if (existing.positionCurrency !== entry.positionCurrency) {
          // NOT ambiguous on its own: `positionCurrency` is inert once the
          // canonical symbol resolves to a mapped venue, and `writeOne` prefers
          // the provider-established currency over it anyway. It only matters
          // for a key with no bars yet — recorded so `writeOne` can refuse
          // exactly that case instead of dropping the instrument outright.
          currencyDisputed.add(entry.historyKey);
        }
      }

      // (b) One live PRICE, two instruments. Entries sharing a ticker string
      // that resolve to different history keys would file the same quote
      // against both, and at most one of them is that instrument's price.
      const seenKey = keyForTicker.get(entry.ticker);
      if (seenKey !== undefined && seenKey !== entry.historyKey) {
        ambiguous.add(seenKey);
        ambiguous.add(entry.historyKey);
      }
      keyForTicker.set(entry.ticker, entry.historyKey);

      if (!existing) byHistoryKey.set(entry.historyKey, entry);
    }

    for (const historyKey of ambiguous) {
      byHistoryKey.delete(historyKey);
      this.warnThrottled(
        `ambiguous:${historyKey}`,
        now,
        `Ambiguous instrument ${historyKey}: positions disagree on which live ` +
          'ticker carries its price, so no provisional close can be attributed',
      );
    }

    for (const entry of byHistoryKey.values()) {
      entry.currencyDisputed = currencyDisputed.has(entry.historyKey);
    }

    return [...byHistoryKey.values()];
  }

  /**
   * The currency each key's existing bars are recorded in — one row per key,
   * one query. Empty for a key with no history yet, where the caller falls back
   * to the position's currency.
   *
   * Accepted residual: for a never-backfilled key that fallback becomes the
   * stored value on the next sweep, so our own guess reads back as though the
   * provider had established it. Harmless while nothing consumes the column
   * (see `writeOne`), and self-correcting the moment the backfill writes a real
   * bar, whose `DO UPDATE` overwrites `currency` from the provider.
   */
  private async resolveStoredCurrencies(
    keys: readonly string[],
  ): Promise<Map<string, string>> {
    if (keys.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<
      Array<{ ticker: string; currency: string }>
    >`
      SELECT DISTINCT ON ("ticker") "ticker", "currency"
      FROM "stock_price_history"
      WHERE "ticker" = ANY(${keys as string[]}::text[])
      ORDER BY "ticker", "date" DESC
    `;
    return new Map(rows.map((r) => [r.ticker, r.currency]));
  }

  /**
   * One bounded WARN for provisional rows the backfill has not reconciled.
   *
   * This is the staleness signal the ADR-29 key-level alarm cannot give: that
   * one watches whether a KEY is advancing, and a key advances happily past a
   * day the provider skipped. Here the unreconciled DAY itself is the subject.
   */
  private async reportStaleProvisional(now: Date): Promise<void> {
    // Peek, don't consume: the window is burnt by `warnThrottled` below, only
    // when something is actually reported. Consuming it here would mean a
    // silent sweep (or a failed query) suppressed the next 59 minutes of real
    // alarms — including the first sweep after every restart.
    const last = this.lastWarnAt.get('stale') ?? 0;
    if (now.getTime() - last < STALE_ALARM_INTERVAL_MS) return;

    // Bound as a `YYYY-MM-DD` string, not a Date: binding a JS Date sends a
    // `timestamptz`, and `::date` would then resolve in the SESSION time zone
    // rather than UTC — an off-by-one against convention 12's universal-UTC
    // rule if the DB session TZ is ever not UTC.
    const cutoff = new Date(now.getTime() - PROVISIONAL_STALE_DAYS * DAY_MS)
      .toISOString()
      .slice(0, 10);
    // NEWEST first, and a separate total.
    //
    // The headline case is permanent — a day the provider will never publish
    // stays unreconciled forever — so those rows are the OLDEST for good. An
    // oldest-first list would fill with them within weeks and a new, genuinely
    // fixable lag would never be named. Showing the most recent inverts that:
    // the permanent backlog collapses into the count, where it belongs, and
    // anything newly wrong is visible immediately.
    const [rows, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<{ ticker: string; date: Date }>>`
        SELECT "ticker", "date"
        FROM "stock_price_history"
        WHERE "isProvisional" = true AND "date" < ${cutoff}::date
        ORDER BY "date" DESC
        LIMIT ${STALE_ROWS_LOGGED}
      `,
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS "count"
        FROM "stock_price_history"
        WHERE "isProvisional" = true AND "date" < ${cutoff}::date
      `,
    ]);
    if (rows.length === 0) return;

    const total = Number(totals[0]?.count ?? rows.length);
    const named = rows
      .map((r) => `${r.ticker}@${r.date.toISOString().slice(0, 10)}`)
      .join(', ');
    const more = total > rows.length ? `; ${total - rows.length} older` : '';
    this.warnThrottled(
      'stale',
      now,
      `${total} provisional close(s) unreconciled for >${PROVISIONAL_STALE_DAYS}d — ` +
        `most recent: ${named}${more}. The provider has not published these bars; ` +
        'the stored value is our own post-session live quote.',
    );
  }
}
