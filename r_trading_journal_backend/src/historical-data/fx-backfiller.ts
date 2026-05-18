import { Injectable, Logger } from '@nestjs/common';
import { BackfillAssetClass, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetBackfiller,
  BackfillResult,
  BackfillWatermark,
  BACKFILL_HORIZON,
} from './asset-backfiller.interface';
import {
  FrankfurterProvider,
  DailyFxPoint,
} from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';

const UPSERT_CHUNK = 1000;
const DAY_MS = 86_400_000;
// A provider that cannot reach the horizon will start more than a few days
// later; treat that as "this is all the history that exists" (EXHAUSTED).
const HORIZON_TOLERANCE_DAYS = 7;
// When resuming from a watermark, re-fetch this many days before the last
// covered day so late provider corrections / revisions and gaps from missed
// ticks or holiday clusters are picked up. Re-upserts are idempotent and
// cheap, so a generous window is effectively free.
const RESUME_OVERLAP_DAYS = 14;

@Injectable()
export class FxBackfiller implements AssetBackfiller {
  readonly assetClass = BackfillAssetClass.FX;
  private readonly logger = new Logger(FxBackfiller.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly frankfurter: FrankfurterProvider,
    private readonly alphaVantage: AlphaVantageProvider,
  ) {}

  async discoverKeys(): Promise<string[]> {
    const [portfolios, balances, positions, cashflows, fx] = await Promise.all([
      this.prisma.portfolio.findMany({
        distinct: ['currency'],
        select: { currency: true },
      }),
      this.prisma.balance.findMany({
        distinct: ['currency'],
        select: { currency: true },
      }),
      this.prisma.position.findMany({
        where: { deletedAt: null },
        distinct: ['currency'],
        select: { currency: true },
      }),
      this.prisma.cashflow.findMany({
        where: { deletedAt: null },
        distinct: ['currency'],
        select: { currency: true },
      }),
      this.prisma.fXConversion.findMany({
        where: { deletedAt: null },
        distinct: ['fromCurrency', 'toCurrency'],
        select: { fromCurrency: true, toCurrency: true },
      }),
    ]);

    const set = new Set<string>();
    for (const r of portfolios) set.add(r.currency.toUpperCase());
    for (const r of balances) set.add(r.currency.toUpperCase());
    for (const r of positions) set.add(r.currency.toUpperCase());
    for (const r of cashflows) set.add(r.currency.toUpperCase());
    for (const r of fx) {
      set.add(r.fromCurrency.toUpperCase());
      set.add(r.toCurrency.toUpperCase());
    }
    // USD is the pivot — implicitly 1, never stored or fetched.
    set.delete('USD');
    return [...set];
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
    // Deliberate exception to the no-IEEE-754 decimal contract: ECB / Alpha
    // Vantage reference rates are emitted as float-precision JSON at source,
    // so there is no higher-precision truth to preserve and these are derived
    // reference rates, not user money. Binding the JS number into numeric is
    // correct here. (Stock/crypto price history must reassess this.)
    for (let i = 0; i < points.length; i += UPSERT_CHUNK) {
      const chunk = points.slice(i, i + UPSERT_CHUNK);
      await this.prisma.$executeRaw`
        INSERT INTO "fx_rate_history" ("quote", "date", "rate")
        VALUES ${Prisma.join(
          chunk.map((p) => Prisma.sql`(${quote}, ${p.date}::date, ${p.rate})`),
        )}
        ON CONFLICT ("quote", "date")
        DO UPDATE SET "rate" = EXCLUDED."rate"
      `;
    }
  }
}
