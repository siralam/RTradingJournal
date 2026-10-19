import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { RedisService } from '../../redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { LiveCryptoPriceProvider } from './live-crypto-price-provider.interface';

export interface CryptoPrice {
  ticker: string;
  price: number;
  change24h: number | null;
}

export interface CryptoAssetListEntry {
  id: string;
  symbol: string;
  name: string;
  marketCapRank: number | null;
  imageUrl: string | null;
}

interface SimplePriceResponse {
  [coinId: string]: {
    usd?: number;
    usd_24h_change?: number;
  };
}

interface CoinMarketEntry {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  last_updated: string | null;
}

const FETCH_TIMEOUT_MS = 10_000;
const BASE_URL = 'https://api.coingecko.com/api/v3';
/** `CryptoProviderMapping.provider` value for CoinGecko rows. */
export const COINGECKO_PROVIDER = 'coingecko';
const RANKED_ASSET_REDIS_KEY = 'coingecko:ranked_crypto_assets';
const MARKET_ASSET_PAGE_SIZE = 250;
const MARKET_ASSET_PAGES = 4; // 1,000 ranked assets
/** Public API can return 429 under bursty traffic; space pages and retry. */
const MARKET_FETCH_INTER_PAGE_DELAY_MS = 2500;
const MARKET_FETCH_429_MAX_ATTEMPTS = 12;
const MARKET_FETCH_429_BACKOFF_MS = 25_000;
const MARKET_FETCH_TIMEOUT_MS = 60_000;

@Injectable()
export class CoinGeckoProvider implements LiveCryptoPriceProvider {
  private readonly logger = new Logger(CoinGeckoProvider.name);
  readonly providerKey = COINGECKO_PROVIDER;
  private readonly apiKey: string | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {
    this.apiKey = this.configService.get<string>('COINGECKO_API_KEY');
  }

  get isConfigured(): boolean {
    return true;
  }

  /**
   * Fetch prices for coins by their mapped CoinGecko IDs (unambiguous lookup).
   * Uses `?ids=bitcoin,ethereum` — response is always keyed by coin ID.
   * Returns prices keyed by internal crypto asset ID.
   */
  async getBatchPrices(
    coins: Array<{
      cryptoAssetId: string;
      providerAssetId: string;
    }>,
  ): Promise<Record<string, { price: number; change24h: number | null }>> {
    if (coins.length === 0) return {};

    const providerIdToAssetId = new Map(
      coins.map((c) => [c.providerAssetId, c.cryptoAssetId]),
    );
    const ids = coins.map((c) => c.providerAssetId).join(',');
    const url = `${BASE_URL}/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko API error: ${response.status}`);
    }

    const data = (await response.json()) as SimplePriceResponse;
    const prices: Record<string, { price: number; change24h: number | null }> =
      {};

    for (const [coinId, priceData] of Object.entries(data)) {
      const cryptoAssetId = providerIdToAssetId.get(coinId);
      if (cryptoAssetId && priceData.usd != null) {
        prices[cryptoAssetId] = {
          price: priceData.usd,
          change24h: priceData.usd_24h_change ?? null,
        };
      } else if (!cryptoAssetId) {
        this.logger.debug(`Unmatched CoinGecko response entry: ${coinId}`);
      }
    }

    return prices;
  }

  /**
   * Single-ticker price lookup for on-demand fallback.
   * Uses the `symbols` parameter — CoinGecko picks the top-ranked coin by
   * market cap for the given symbol, so no manual ID resolution is needed.
   */
  async getPrice(ticker: string): Promise<CryptoPrice> {
    const symbol = ticker.toLowerCase();
    const url = `${BASE_URL}/simple/price?symbols=${symbol}&vs_currencies=usd&include_24hr_change=true`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko API error: ${response.status}`);
    }

    const data = (await response.json()) as SimplePriceResponse;
    const entries = Object.entries(data);

    if (entries.length === 0) {
      throw new Error(`No price data returned for ${ticker}`);
    }

    const [, priceData] = entries[0];

    if (priceData?.usd == null) {
      throw new Error(`No USD price returned for ${ticker}`);
    }

    return {
      ticker,
      price: priceData.usd,
      change24h: priceData.usd_24h_change ?? null,
    };
  }

  /**
   * Returns ranked crypto assets for serving to the frontend.
   * This method never calls CoinGecko: the scheduled market-list refresh owns
   * upstream traffic. Reads Redis first, then falls back to Postgres and warms Redis.
   */
  async getCryptoAssetList(): Promise<CryptoAssetListEntry[]> {
    const cached = await this.redis.get(RANKED_ASSET_REDIS_KEY);
    if (cached) {
      return JSON.parse(cached) as CryptoAssetListEntry[];
    }

    const assets = await this.getRankedCryptoAssetsFromDatabase();
    await this.cacheRankedCryptoAssets(assets);
    return assets;
  }

  /**
   * Refreshes the selectable crypto registry from CoinGecko's market-cap sorted
   * endpoint. Existing ranked assets remain in Postgres so the selectable list
   * can grow beyond today's top 1,000 over time.
   */
  async refreshRankedCryptoAssetList(): Promise<number> {
    const marketEntries = await this.fetchTopMarketEntries();
    const syncedAt = new Date();

    await this.upsertMarketEntries(marketEntries, syncedAt);

    const assets = await this.getRankedCryptoAssetsFromDatabase();
    await this.cacheRankedCryptoAssets(assets);

    return marketEntries.length;
  }

  private async fetchTopMarketEntries(): Promise<CoinMarketEntry[]> {
    const allEntries: CoinMarketEntry[] = [];

    for (let page = 1; page <= MARKET_ASSET_PAGES; page++) {
      if (page > 1) {
        await this.sleep(MARKET_FETCH_INTER_PAGE_DELAY_MS);
      }

      const params = new URLSearchParams({
        vs_currency: 'usd',
        order: 'market_cap_desc',
        per_page: String(MARKET_ASSET_PAGE_SIZE),
        page: String(page),
        sparkline: 'false',
      });
      const url = `${BASE_URL}/coins/markets?${params.toString()}`;

      let entries: CoinMarketEntry[] | null = null;
      for (
        let attempt = 1;
        attempt <= MARKET_FETCH_429_MAX_ATTEMPTS;
        attempt++
      ) {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(MARKET_FETCH_TIMEOUT_MS),
          headers: this.buildHeaders(),
        });

        if (response.ok) {
          entries = (await response.json()) as CoinMarketEntry[];
          break;
        }

        if (
          response.status === 429 &&
          attempt < MARKET_FETCH_429_MAX_ATTEMPTS
        ) {
          this.logger.warn(
            `CoinGecko /coins/markets page ${page} rate-limited (429) — retry ${attempt}/${MARKET_FETCH_429_MAX_ATTEMPTS} after ${MARKET_FETCH_429_BACKOFF_MS}ms`,
          );
          await this.sleep(MARKET_FETCH_429_BACKOFF_MS);
          continue;
        }

        throw new Error(`CoinGecko /coins/markets error: ${response.status}`);
      }

      if (!entries) {
        throw new Error(
          `CoinGecko /coins/markets gave no data after retries (page ${page})`,
        );
      }

      allEntries.push(...entries);

      if (entries.length < MARKET_ASSET_PAGE_SIZE) break;
    }

    return allEntries;
  }

  private async upsertMarketEntries(
    entries: CoinMarketEntry[],
    syncedAt: Date,
  ): Promise<void> {
    if (entries.length === 0) return;

    // CryptoAsset identity is the symbol (DECISIONS.md ADR-23): exactly one row
    // per symbol = the highest market-cap-rank asset for that symbol. CoinGecko's
    // ranked feed can carry several coins sharing a symbol, so dedupe the whole
    // batch keeping the best (lowest) rank. This guarantees a chunk never hits
    // ON CONFLICT ("symbol") twice for one key, and ensures a lower-rank impostor
    // is never even attempted as a write.
    const bestBySymbol = new Map<string, CoinMarketEntry>();
    for (const entry of entries) {
      const symbol = entry.symbol.toUpperCase();
      const existing = bestBySymbol.get(symbol);
      if (
        existing === undefined ||
        rankIsBetter(entry.market_cap_rank, existing.market_cap_rank)
      ) {
        bestBySymbol.set(symbol, entry);
      }
    }
    const deduped = [...bestBySymbol.values()];

    for (let i = 0; i < deduped.length; i += 250) {
      const chunk = deduped.slice(i, i + 250);
      const assetRows = Prisma.join(
        chunk.map((entry) => {
          const updatedAt =
            entry.last_updated != null ? new Date(entry.last_updated) : null;

          return Prisma.sql`(
            ${randomUUID()},
            ${entry.symbol.toUpperCase()},
            ${entry.name},
            ${entry.market_cap_rank},
            ${entry.market_cap},
            ${entry.total_volume},
            ${entry.image},
            ${updatedAt},
            ${syncedAt},
            ${syncedAt},
            ${syncedAt}
          )`;
        }),
      );

      // Rank guard: overwrite an existing symbol row only when the stored rank is
      // NULL, or the incoming rank is non-null and at least as good (`<=`).
      //
      // **Do NOT change `<=` to `<`.** `<=` is required so the SAME canonical
      // coin can refresh its name / logo / market data on a steady-state re-sync
      // where its rank is unchanged; `<` would freeze the canonical row's data
      // forever after the first write. The apparent risk of `<=` — "a *different*
      // coin sharing the stored rank value silently flips identity" — cannot
      // happen here: (a) `bestBySymbol` above already collapses the batch to one
      // coin per symbol before this INSERT, and (b) CoinGecko's `market_cap_rank`
      // is globally unique within a single feed, so two distinct coins never
      // arrive with the same rank in one sync. A distinct coin only reaches an
      // equal-or-better rank when a genuine reshuffle has occurred, in which case
      // it *should* take over the symbol — the accepted rank-flip edge case
      // (ADR-23). RETURNING yields the inserted + actually-updated rows
      // (guard-skipped rows are NOT returned), giving the canonical asset id per
      // symbol for the mapping writes below.
      const upserted = await this.prisma.$queryRaw<
        { id: string; symbol: string }[]
      >`
        INSERT INTO "crypto_assets" (
          "id",
          "symbol",
          "name",
          "marketCapRank",
          "marketCap",
          "totalVolume",
          "imageUrl",
          "marketDataUpdatedAt",
          "marketDataSyncedAt",
          "createdAt",
          "updatedAt"
        )
        VALUES ${assetRows}
        ON CONFLICT ("symbol") DO UPDATE SET
          "name" = EXCLUDED."name",
          "marketCapRank" = EXCLUDED."marketCapRank",
          "marketCap" = EXCLUDED."marketCap",
          "totalVolume" = EXCLUDED."totalVolume",
          "imageUrl" = EXCLUDED."imageUrl",
          "marketDataUpdatedAt" = EXCLUDED."marketDataUpdatedAt",
          "marketDataSyncedAt" = EXCLUDED."marketDataSyncedAt",
          "updatedAt" = EXCLUDED."updatedAt"
        WHERE "crypto_assets"."marketCapRank" IS NULL
           OR (EXCLUDED."marketCapRank" IS NOT NULL
               AND EXCLUDED."marketCapRank" <= "crypto_assets"."marketCapRank")
        RETURNING "id", "symbol"
      `;

      const assetIdBySymbol = new Map(upserted.map((r) => [r.symbol, r.id]));

      // Only write mappings for symbols whose canonical asset row we just
      // inserted/updated. A guard-skipped impostor must NOT get its CoinGecko id
      // mapped onto the canonical asset (that would let live-price refresh pull
      // the wrong coin's price).
      const mappableEntries = chunk.filter((e) =>
        assetIdBySymbol.has(e.symbol.toUpperCase()),
      );
      if (mappableEntries.length === 0) continue;

      const mappingRows = Prisma.join(
        mappableEntries.map((entry) => {
          const assetId = assetIdBySymbol.get(entry.symbol.toUpperCase())!;
          return Prisma.sql`(
            ${randomUUID()},
            ${assetId},
            ${COINGECKO_PROVIDER},
            ${entry.id},
            ${entry.symbol.toUpperCase()},
            ${syncedAt},
            ${syncedAt}
          )`;
        }),
      );

      await this.prisma.$executeRaw`
        INSERT INTO "crypto_provider_mappings" (
          "id",
          "cryptoAssetId",
          "provider",
          "providerAssetId",
          "providerSymbol",
          "createdAt",
          "updatedAt"
        )
        VALUES ${mappingRows}
        ON CONFLICT ("provider", "providerAssetId") DO UPDATE SET
          "cryptoAssetId" = EXCLUDED."cryptoAssetId",
          "providerSymbol" = EXCLUDED."providerSymbol",
          "updatedAt" = EXCLUDED."updatedAt"
      `;

      // Keep exactly one CoinGecko mapping per canonical asset. After a rank-flip
      // (a different coin took over a symbol) the previous coin's mapping would
      // otherwise linger pointing at the same asset, making live-price lookup
      // ambiguous. Delete any CoinGecko mapping for these assets whose
      // providerAssetId isn't the canonical coin. No-op in the normal case.
      const keepPairs = Prisma.join(
        mappableEntries.map(
          (entry) =>
            Prisma.sql`(${assetIdBySymbol.get(entry.symbol.toUpperCase())!}, ${entry.id})`,
        ),
      );
      await this.prisma.$executeRaw`
        DELETE FROM "crypto_provider_mappings" pm
        USING (VALUES ${keepPairs}) AS keep("cryptoAssetId", "providerAssetId")
        WHERE pm."provider" = ${COINGECKO_PROVIDER}
          AND pm."cryptoAssetId" = keep."cryptoAssetId"
          AND pm."providerAssetId" <> keep."providerAssetId"
      `;
    }
  }

  private async getRankedCryptoAssetsFromDatabase(): Promise<
    CryptoAssetListEntry[]
  > {
    const rows = await this.prisma.cryptoAsset.findMany({
      where: { marketCapRank: { not: null } },
      orderBy: [
        { marketDataSyncedAt: 'desc' },
        { marketCapRank: 'asc' },
        { symbol: 'asc' },
        { name: 'asc' },
      ],
      take: 5000,
      select: {
        id: true,
        symbol: true,
        name: true,
        marketCapRank: true,
        imageUrl: true,
      },
    });

    return rows.map((asset) => ({
      id: asset.id,
      symbol: asset.symbol.toUpperCase(),
      name: asset.name,
      marketCapRank: asset.marketCapRank,
      imageUrl: asset.imageUrl,
    }));
  }

  private async cacheRankedCryptoAssets(
    assets: CryptoAssetListEntry[],
  ): Promise<void> {
    await this.redis.set(RANKED_ASSET_REDIS_KEY, JSON.stringify(assets));
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['x-cg-demo-api-key'] = this.apiKey;
    }
    return headers;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * True when `a` is a strictly better (lower, non-null) market-cap rank than `b`.
 * Unranked (null) never beats anything; any rank beats unranked.
 */
function rankIsBetter(a: number | null, b: number | null): boolean {
  if (a === null) return false;
  if (b === null) return true;
  return a < b;
}
