import { Injectable, Logger } from '@nestjs/common';
import { BackfillAssetClass, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetBackfiller,
  BackfillResult,
  BackfillWatermark,
  BACKFILL_HORIZON,
  DAY_MS,
  UPSERT_CHUNK,
  HORIZON_TOLERANCE_DAYS,
  RESUME_OVERLAP_DAYS,
} from './asset-backfiller.interface';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  FrankfurterProvider,
  DailyFxPoint,
} from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';
import { SUPPORTED_CURRENCIES } from '../portfolio/constants';
import { FX_INGESTED_EVENT, FxIngestedEvent } from './events';

@Injectable()
export class FxBackfiller implements AssetBackfiller {
  readonly assetClass = BackfillAssetClass.FX;
  private readonly logger = new Logger(FxBackfiller.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly frankfurter: FrankfurterProvider,
    private readonly alphaVantage: AlphaVantageProvider,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Preemptive FX coverage (decision 2026-05-22): return the full
   * `SUPPORTED_CURRENCIES` set (minus USD, which is the pivot — implicitly
   * 1, never stored or fetched) regardless of whether any portfolio
   * currently holds a position/balance/cashflow/FX-conversion in that
   * currency.
   *
   * Rationale: an earlier demand-driven design queried distinct currencies
   * across the live tables. That worked for established users but left a
   * "first cashflow in a never-used currency waits up to 6h before the
   * dashboard un-gaps" UX hole — and required prime-on-create hooks on
   * every cashflow / FX-conversion path to close it. Because the
   * `SUPPORTED_CURRENCIES` list is small (9 majors, all ECB-published →
   * all Frankfurter-supported, no rate-limited Alpha Vantage fallback
   * needed), preemptively keeping every non-USD pair populated is cheaper
   * than maintaining demand-driven priming everywhere. Storage cost is
   * trivial (~30 KB per currency per 25 yr in TimescaleDB-compressed
   * hypertable; ~200 KB total).
   *
   * Consequence: a brand-new portfolio gets the full FX history populated
   * after the first BackfillService tick (one-time bounded fetch). No
   * cashflow-introduced "new currency" gap ever exists.
   */
  discoverKeys(): Promise<string[]> {
    // SUPPORTED_CURRENCIES is already canonical uppercase (const tuple); no
    // further normalisation needed.
    return Promise.resolve(SUPPORTED_CURRENCIES.filter((c) => c !== 'USD'));
  }

  async backfillKey(
    key: string,
    watermark: BackfillWatermark,
  ): Promise<BackfillResult> {
    const quote = key.toUpperCase();
    const today = new Date();

    // Resume from the watermark: only the still-missing recent slice (plus a
    // small re-overlap for late corrections) once we already have coverage.
    const from = watermark.latestFilled
      ? new Date(
          Math.max(
            BACKFILL_HORIZON.getTime(),
            watermark.latestFilled.getTime() - RESUME_OVERLAP_DAYS * DAY_MS,
          ),
        )
      : BACKFILL_HORIZON;

    const points = await this.fetchPoints(quote, from, today);
    if (points.length === 0) {
      // Nothing new to write. If we already have coverage this is a clean
      // no-op resume, not an exhausted/empty key.
      if (watermark.latestFilled) {
        return {
          earliestFilled: watermark.earliestFilled,
          latestFilled: watermark.latestFilled,
          exhausted:
            (watermark.earliestFilled?.getTime() ?? 0) >
            BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS,
        };
      }
      this.logger.warn(`No FX history available for USD/${quote}`);
      return { earliestFilled: null, latestFilled: null, exhausted: true };
    }

    await this.upsertPoints(quote, points);

    const dates = points.map((p) => p.date).sort();

    // Announce the ingested rates so portfolio can evict NAV snapshots from
    // the earliest written day (a late-filled / corrected historical rate
    // re-values every later day for portfolios involving this currency).
    // historical-data stays a pure fact store — decoupled via domain event.
    this.events.emit(FX_INGESTED_EVENT, {
      quote,
      earliestDay: dates[0],
    } satisfies FxIngestedEvent);

    const runEarliest = new Date(`${dates[0]}T00:00:00.000Z`);
    const runLatest = new Date(`${dates[dates.length - 1]}T00:00:00.000Z`);

    // exhausted reflects the *overall* earliest coverage (watermark merged
    // with this run), not just a recent resume slice's earliest.
    const overallEarliest = watermark.earliestFilled
      ? new Date(
          Math.min(watermark.earliestFilled.getTime(), runEarliest.getTime()),
        )
      : runEarliest;
    const exhausted =
      overallEarliest.getTime() >
      BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS;

    this.logger.log(
      `FX backfill USD/${quote}: ${points.length} days ${dates[0]}..${dates[dates.length - 1]}` +
        (exhausted ? ' (provider horizon reached)' : ''),
    );
    return {
      earliestFilled: runEarliest,
      latestFilled: runLatest,
      exhausted,
    };
  }

  private async fetchPoints(
    quote: string,
    from: Date,
    today: Date,
  ): Promise<DailyFxPoint[]> {
    let supported: Set<string>;
    try {
      supported = await this.frankfurter.getSupportedCurrencies();
    } catch (err) {
      this.logger.warn(
        `Frankfurter currency list unavailable, will try Alpha Vantage for ${quote}: ${err instanceof Error ? err.message : String(err)}`,
      );
      supported = new Set();
    }

    if (supported.has(quote)) {
      try {
        const points = await this.frankfurter.getDailyRates(quote, from, today);
        if (points.length > 0) return points;
      } catch (err) {
        this.logger.warn(
          `Frankfurter range failed for ${quote}, falling back: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (!this.alphaVantage.isConfigured) {
      this.logger.warn(
        `USD/${quote} not covered by Frankfurter and Alpha Vantage is not configured — skipping (graceful degrade)`,
      );
      return [];
    }
    // Alpha Vantage FX_DAILY only serves the full series; filter to the
    // requested resume window client-side.
    const fromStr = from.toISOString().split('T')[0];
    const all = await this.alphaVantage.getDailyRates(quote);
    return all.filter((p) => p.date >= fromStr);
  }

  private async upsertPoints(
    quote: string,
    points: DailyFxPoint[],
  ): Promise<void> {
    // Decimal contract: `p.rate` is already a plain decimal string from the
    // provider layer (string providers verbatim, number providers normalised
    // via Prisma.Decimal) — bound as a string and explicitly cast `::numeric`
    // into numeric(65,30), never an IEEE-754 number. The cast is required: a
    // bound string is a `text` parameter and Postgres will not implicitly
    // coerce text → numeric in this INSERT context.
    for (let i = 0; i < points.length; i += UPSERT_CHUNK) {
      const chunk = points.slice(i, i + UPSERT_CHUNK);
      await this.prisma.$executeRaw`
        INSERT INTO "fx_rate_history" ("quote", "date", "rate")
        VALUES ${Prisma.join(
          chunk.map(
            (p) => Prisma.sql`(${quote}, ${p.date}::date, ${p.rate}::numeric)`,
          ),
        )}
        ON CONFLICT ("quote", "date")
        DO UPDATE SET "rate" = EXCLUDED."rate"
      `;
    }
  }
}
