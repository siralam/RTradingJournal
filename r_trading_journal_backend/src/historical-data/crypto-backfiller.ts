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
import { CryptoCompareProvider } from './providers/cryptocompare.provider';
import { BinanceProvider } from './providers/binance.provider';
import { DailyCryptoPoint } from './providers/crypto-history.types';
import { BENCHMARK_CRYPTO_ASSET_IDS } from '../common/benchmarks';

@Injectable()
export class CryptoBackfiller implements AssetBackfiller {
  readonly assetClass = BackfillAssetClass.CRYPTO;
  private readonly logger = new Logger(CryptoBackfiller.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoCompare: CryptoCompareProvider,
    private readonly binance: BinanceProvider,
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
    // symbol. The deterministic ids are seeded by the
    // `20260528000100_seed_benchmark_crypto_assets` migration.
    for (const id of Object.values(BENCHMARK_CRYPTO_ASSET_IDS)) {
      keys.add(id);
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
      const isBenchmark = Object.values(BENCHMARK_CRYPTO_ASSET_IDS).includes(
        key,
      );
      const hint = isBenchmark
        ? ' (benchmark id — the 20260528000100_seed_benchmark_crypto_assets migration may not have applied)'
        : '';
      this.logger.warn(
        `No CryptoCompare/Binance symbol resolvable for cryptoAsset ${key}${hint}`,
      );
      return { earliestFilled: null, latestFilled: null, exhausted: true };
    }

    let points: DailyCryptoPoint[] = [];
    if (fsym) {
      points = await this.cryptoCompare.getDailyPrices(fsym, from, today);
    }
    if (points.length === 0 && pair) {
      this.logger.debug(
        `CryptoCompare empty for ${key}; trying Binance ${pair}`,
      );
      points = await this.binance.getDailyPrices(pair, from, today);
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
