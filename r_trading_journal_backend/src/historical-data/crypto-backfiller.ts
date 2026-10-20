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
import { CryptoCompareProvider } from './providers/cryptocompare.provider';
import { BinanceProvider } from './providers/binance.provider';
import { DailyCryptoPoint } from './providers/crypto-history.types';
import { getCryptoBenchmarks } from '../common/benchmarks';
import { CRYPTO_INGESTED_EVENT, CryptoIngestedEvent } from './events';

@Injectable()
export class CryptoBackfiller implements AssetBackfiller {
  readonly assetClass = BackfillAssetClass.CRYPTO;
  private readonly logger = new Logger(CryptoBackfiller.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoCompare: CryptoCompareProvider,
    private readonly binance: BinanceProvider,
    private readonly events: EventEmitter2,
  ) {}

  async discoverKeys(): Promise<string[]> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'CRYPTO', deletedAt: null },
      distinct: ['cryptoAssetId'],
      select: { cryptoAssetId: true },
    });
    const keys = new Set<string>(
      positions.map((p) => p.cryptoAssetId).filter((id): id is string => !!id),
    );
    // Always include benchmark crypto assets so the position-vs-benchmark
    // comparison has prices ready regardless of whether anyone holds the
    // symbol. Under the symbol-identity model (DECISIONS.md ADR-23) the
    // canonical CryptoAsset id is a neutral UUID, so resolve each benchmark
    // symbol to its row id at runtime. A benchmark whose CryptoAsset row does
    // not exist yet (CoinGecko ranked sync hasn't populated it on a fresh DB)
    // is simply skipped this tick — it gets picked up once the row appears.
    const benchmarkSymbols = getCryptoBenchmarks();
    if (benchmarkSymbols.length > 0) {
      const benchmarkAssets = await this.prisma.cryptoAsset.findMany({
        where: { symbol: { in: [...benchmarkSymbols] } },
        select: { id: true },
      });
      for (const asset of benchmarkAssets) keys.add(asset.id);
    }
    return [...keys];
  }

  async backfillKey(
    key: string,
    watermark: BackfillWatermark,
  ): Promise<BackfillResult> {
    const today = new Date();
    const from = watermark.latestFilled
      ? new Date(
          Math.max(
            BACKFILL_HORIZON.getTime(),
            watermark.latestFilled.getTime() - RESUME_OVERLAP_DAYS * DAY_MS,
          ),
        )
      : BACKFILL_HORIZON;

    const { fsym, pair } = await this.resolveSymbols(key);
    if (!fsym && !pair) {
      this.logger.warn(
        `No CryptoCompare/Binance symbol resolvable for cryptoAsset ${key}`,
      );
      return { earliestFilled: null, latestFilled: null, exhausted: true };
    }

    // Keep only FINISHED UTC days. Both providers also return today's daily
    // candle while it is still trading, and its "close" is just the latest
    // price. Saving it was wrong twice over:
    //  - it is not a close, yet it is stored as one; and
    //  - it moved `latestFilled` to TODAY, so on the next day's 00:02 tick the
    //    key looked up to date ("latestFilled = yesterday") and was not claimed.
    //    Yesterday's row then kept that 00:02 price — really the day BEFORE's
    //    close — for a whole day, on about every other day. Seen in production
    //    on 2026-09-13: ETH 2026-09-12 stored 2515.59, real close 2525.93.
    // Crypto trades 24/7, so the session day is simply the UTC calendar day —
    // the same attribution rule `liveTradingDayUtc` applies to stocks (ADR-20).
    const todayUtc = today.toISOString().slice(0, 10);
    const finishedDays = (all: DailyCryptoPoint[]) =>
      all.filter((p) => p.date < todayUtc);

    // "Does this provider have usable data?" is judged AFTER dropping today:
    // a CryptoCompare answer holding only today's candle is as useless as an
    // empty one, and must still fall back to Binance.
    let sawTodayOnly = false;
    let points: DailyCryptoPoint[] = [];
    if (fsym) {
      const fetched = await this.cryptoCompare.getDailyPrices(
        fsym,
        from,
        today,
      );
      points = finishedDays(fetched);
      sawTodayOnly = fetched.length > 0 && points.length === 0;
    }
    if (points.length === 0 && pair) {
      this.logger.debug(
        `CryptoCompare has no finished days for ${key}; trying Binance ${pair}`,
      );
      const fetched = await this.binance.getDailyPrices(pair, from, today);
      points = finishedDays(fetched);
      sawTodayOnly ||= fetched.length > 0 && points.length === 0;
    }

    if (points.length === 0 && sawTodayOnly && !watermark.latestFilled) {
      // The provider HAS data, but only for today (a coin first seen on its
      // listing day). Settling now would record DONE/EXHAUSTED with a null
      // `latestFilled`, which the re-claim query (`latestFilled < …`) can never
      // match in SQL — the key would be dead for good. Throwing keeps it
      // PENDING, so tomorrow's tick picks up the first finished day. Same rule
      // as the stock backfiller.
      throw new Error(
        `Only today's unfinished candle for ${key} — deferring rather than ` +
          'settling a key with no coverage, which the settled re-claim query could never match',
      );
    }

    if (points.length === 0) {
      if (watermark.latestFilled) {
        return {
          earliestFilled: watermark.earliestFilled,
          latestFilled: watermark.latestFilled,
          exhausted:
            (watermark.earliestFilled?.getTime() ?? 0) >
            BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS,
        };
      }
      this.logger.warn(`No crypto history available for ${key}`);
      return { earliestFilled: null, latestFilled: null, exhausted: true };
    }

    await this.upsertPoints(key, points);

    const dates = points.map((p) => p.date).sort();

    // Announce the ingested prices so portfolio can evict NAV snapshots from
    // the earliest written day (a late-filled / corrected historical price
    // re-values every later day for holders of this asset). historical-data
    // stays a pure fact store — decoupled via domain event.
    this.events.emit(CRYPTO_INGESTED_EVENT, {
      cryptoAssetId: key,
      earliestDay: dates[0],
    } satisfies CryptoIngestedEvent);

    const runEarliest = new Date(`${dates[0]}T00:00:00.000Z`);
    const runLatest = new Date(`${dates[dates.length - 1]}T00:00:00.000Z`);
    const overallEarliest = watermark.earliestFilled
      ? new Date(
          Math.min(watermark.earliestFilled.getTime(), runEarliest.getTime()),
        )
      : runEarliest;
    const exhausted =
      overallEarliest.getTime() >
      BACKFILL_HORIZON.getTime() + HORIZON_TOLERANCE_DAYS * DAY_MS;

    this.logger.log(
      `Crypto backfill ${key}: ${points.length} days ${dates[0]}..${dates[dates.length - 1]}` +
        (exhausted ? ' (provider horizon reached)' : ''),
    );
    return {
      earliestFilled: runEarliest,
      latestFilled: runLatest,
      exhausted,
    };
  }

  /**
   * Provider symbols come from CryptoProviderMapping rows when present
   * (override path, design §3.4), otherwise derived from CryptoAsset.symbol:
   * CryptoCompare uses the bare symbol, Binance uses `<SYMBOL>USDT`.
   */
  private async resolveSymbols(
    cryptoAssetId: string,
  ): Promise<{ fsym: string | null; pair: string | null }> {
    const [asset, mappings] = await Promise.all([
      this.prisma.cryptoAsset.findUnique({
        where: { id: cryptoAssetId },
        select: { symbol: true },
      }),
      this.prisma.cryptoProviderMapping.findMany({
        where: {
          cryptoAssetId,
          provider: { in: ['cryptocompare', 'binance'] },
        },
        select: {
          provider: true,
          providerAssetId: true,
          providerSymbol: true,
          providerPair: true,
        },
      }),
    ]);

    const base = asset?.symbol ? asset.symbol.toUpperCase() : null;
    const cc = mappings.find((m) => m.provider === 'cryptocompare');
    const bn = mappings.find((m) => m.provider === 'binance');

    // Treat a blank/whitespace mapping value as absent so it falls back to
    // the next source instead of producing a malformed provider request.
    const fsym =
      blankToNull(cc?.providerSymbol) ??
      blankToNull(cc?.providerAssetId) ??
      base;
    const pair =
      blankToNull(bn?.providerPair) ??
      blankToNull(bn?.providerSymbol) ??
      (base ? `${base}USDT` : null);

    return { fsym: fsym ?? null, pair };
  }

  private async upsertPoints(
    cryptoAssetId: string,
    points: DailyCryptoPoint[],
  ): Promise<void> {
    // Decimal contract: priceUsd is already a plain decimal string from the
    // provider layer (Binance verbatim, CryptoCompare normalised) — bound as
    // a string and explicitly cast `::numeric` into numeric(65,30), never an
    // IEEE-754 number. The cast is required: a bound string is a `text`
    // parameter and Postgres will not implicitly coerce text → numeric in
    // this INSERT context.
    for (let i = 0; i < points.length; i += UPSERT_CHUNK) {
      const chunk = points.slice(i, i + UPSERT_CHUNK);
      await this.prisma.$executeRaw`
        INSERT INTO "crypto_price_history" ("cryptoAssetId", "date", "priceUsd")
        VALUES ${Prisma.join(
          chunk.map(
            (p) =>
              Prisma.sql`(${cryptoAssetId}, ${p.date}::date, ${p.priceUsd}::numeric)`,
          ),
        )}
        ON CONFLICT ("cryptoAssetId", "date")
        DO UPDATE SET "priceUsd" = EXCLUDED."priceUsd"
      `;
    }
  }
}

function blankToNull(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}
