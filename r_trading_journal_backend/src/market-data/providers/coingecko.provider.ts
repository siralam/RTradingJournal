import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { RedisService } from '../../redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';

export interface CryptoPrice {
  ticker: string;
  price: number;
  change24h: number | null;
}

export interface CoinListEntry {
  id: string;
  symbol: string;
  name: string;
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
const COIN_DATA_REDIS_KEY = 'coingecko:coin_data';
const COIN_DATA_TTL_SEC = 60 * 60; // 1 hour
const COIN_DATA_TTL_MS = COIN_DATA_TTL_SEC * 1000;
const COINGECKO_PROVIDER = 'coingecko';
const RANKED_ASSET_REDIS_KEY = 'coingecko:ranked_crypto_assets';
const MARKET_ASSET_PAGE_SIZE = 250;
const MARKET_ASSET_PAGES = 4; // 1,000 ranked assets
/** Public API can return 429 under bursty traffic; space pages and retry. */
const MARKET_FETCH_INTER_PAGE_DELAY_MS = 2500;
const MARKET_FETCH_429_MAX_ATTEMPTS = 12;
const MARKET_FETCH_429_BACKOFF_MS = 25_000;
const MARKET_FETCH_TIMEOUT_MS = 60_000;

@Injectable()
export class CoinGeckoProvider {
  private readonly logger = new Logger(CoinGeckoProvider.name);
  private readonly apiKey: string | undefined;
  // coinId → uppercase symbol, e.g. "bitcoin" → "BTC". Unique 1:1 mapping.
  private idToSymbol = new Map<string, string>();
  // Full CoinGecko ID map for legacy symbol-based price fallbacks.
  private coinList: CoinListEntry[] = [];
  private mapLoadedAt = 0; // epoch ms; 0 = not loaded
  private dbSyncedAt = 0; // epoch ms; 0 = not synced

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
  ): Promise<Record<string, number>> {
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
    const prices: Record<string, number> = {};

    for (const [coinId, priceData] of Object.entries(data)) {
      const cryptoAssetId = providerIdToAssetId.get(coinId);
      if (cryptoAssetId && priceData.usd != null) {
        prices[cryptoAssetId] = priceData.usd;
      } else if (!cryptoAssetId) {
        this.logger.debug(`Unmatched CoinGecko response entry: ${coinId}`);
      }
    }

    return prices;
  }

  /**
   * Fetch prices for coins by symbol (legacy fallback for symbol-only lookups).
   * Uses `?symbols=btc,eth` — CoinGecko picks the highest-market-cap coin per symbol.
   * Returns prices keyed by original ticker (uppercase).
   */
  async getBatchPricesBySymbols(
    tickers: string[],
  ): Promise<Record<string, number>> {
    if (tickers.length === 0) return {};

    await this.ensureIdToSymbolMap();

    const lowerToTicker = new Map<string, string>();
    for (const ticker of tickers) {
      lowerToTicker.set(ticker.toLowerCase(), ticker);
    }

    const symbols = tickers.map((t) => t.toLowerCase()).join(',');
    const url = `${BASE_URL}/simple/price?symbols=${symbols}&vs_currencies=usd&include_24hr_change=true`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko API error: ${response.status}`);
    }

    const data = (await response.json()) as SimplePriceResponse;
    const prices: Record<string, number> = {};

    for (const [responseKey, priceData] of Object.entries(data)) {
      const symbolFromId = this.idToSymbol.get(responseKey);
      const originalTicker =
        lowerToTicker.get(responseKey.toLowerCase()) ??
        (symbolFromId != null
          ? lowerToTicker.get(symbolFromId.toLowerCase())
          : undefined);

      if (originalTicker && priceData.usd != null) {
        prices[originalTicker] = priceData.usd;
      } else if (originalTicker == null) {
        this.logger.debug(
          `Unmatched CoinGecko simple/price entry: ${responseKey}`,
        );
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

    for (let i = 0; i < entries.length; i += 250) {
      const chunk = entries.slice(i, i + 250);
      const assetRows = Prisma.join(
        chunk.map((entry) => {
          const assetId = this.cryptoAssetIdForCoinGeckoId(entry.id);
          const updatedAt =
            entry.last_updated != null ? new Date(entry.last_updated) : null;

          return Prisma.sql`(
            ${assetId},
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

      await this.prisma.$executeRaw`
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
        ON CONFLICT ("id") DO UPDATE SET
          "symbol" = EXCLUDED."symbol",
          "name" = EXCLUDED."name",
          "marketCapRank" = EXCLUDED."marketCapRank",
          "marketCap" = EXCLUDED."marketCap",
          "totalVolume" = EXCLUDED."totalVolume",
          "imageUrl" = EXCLUDED."imageUrl",
          "marketDataUpdatedAt" = EXCLUDED."marketDataUpdatedAt",
          "marketDataSyncedAt" = EXCLUDED."marketDataSyncedAt",
          "updatedAt" = EXCLUDED."updatedAt"
      `;

      const mappingRows = Prisma.join(
        chunk.map((entry) => {
          const assetId = this.cryptoAssetIdForCoinGeckoId(entry.id);
          const mappingId = `coingecko_${this.nonSecurityHash(entry.id)}`;

          return Prisma.sql`(
            ${mappingId},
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

  /**
   * Ensure the coinId → symbol map and full coin list are loaded.
   * Built from /coins/list and cached in Redis for one hour.
   * Stored as 3-tuples [id, UPPERCASE_symbol, name] to rebuild both structures on load.
   */
  async ensureIdToSymbolMap(): Promise<void> {
    if (
      this.mapLoadedAt > 0 &&
      Date.now() - this.mapLoadedAt < COIN_DATA_TTL_MS
    )
      return;

    const cached = await this.redis.get(COIN_DATA_REDIS_KEY);
    if (cached) {
      const tuples = JSON.parse(cached) as [string, string, string][];
      this.idToSymbol = new Map(tuples.map(([id, symbol]) => [id, symbol]));
      this.coinList = tuples.map(([id, symbol, name]) => ({
        id,
        symbol,
        name,
      }));
      this.mapLoadedAt = Date.now();
      this.logger.debug(
        `Loaded CoinGecko coin data from Redis (${this.idToSymbol.size} entries)`,
      );
      return;
    }

    await this.fetchAndCacheCoinData();
  }

  private async fetchAndCacheCoinData(): Promise<void> {
    this.logger.log('Fetching CoinGecko /coins/list...');

    const response = await fetch(`${BASE_URL}/coins/list`, {
      signal: AbortSignal.timeout(30_000),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko /coins/list error: ${response.status}`);
    }

    const coins = (await response.json()) as CoinListEntry[];

    const map = new Map<string, string>();
    for (const coin of coins) {
      map.set(coin.id, coin.symbol.toUpperCase());
    }

    this.idToSymbol = map;
    this.coinList = coins;
    this.mapLoadedAt = Date.now();

    // Store as 3-tuples [id, UPPERCASE_symbol, name]
    const tuples: [string, string, string][] = coins.map((c) => [
      c.id,
      c.symbol.toUpperCase(),
      c.name,
    ]);
    await this.redis.set(
      COIN_DATA_REDIS_KEY,
      JSON.stringify(tuples),
      COIN_DATA_TTL_SEC,
    );

    this.logger.log(
      `CoinGecko coin data built and cached (${coins.length} entries)`,
    );
  }

  private async syncCoinListToDatabase(): Promise<void> {
    if (this.dbSyncedAt >= this.mapLoadedAt) return;
    if (this.coinList.length === 0) return;

    const now = new Date();
    const assets = this.coinList.map((coin) => ({
      id: this.cryptoAssetIdForCoinGeckoId(coin.id),
      symbol: coin.symbol.toUpperCase(),
      name: coin.name,
      createdAt: now,
      updatedAt: now,
    }));
    const mappings = this.coinList.map((coin) => ({
      id: `coingecko_${this.nonSecurityHash(coin.id)}`,
      cryptoAssetId: this.cryptoAssetIdForCoinGeckoId(coin.id),
      provider: COINGECKO_PROVIDER,
      providerAssetId: coin.id,
      providerSymbol: coin.symbol.toUpperCase(),
      createdAt: now,
      updatedAt: now,
    }));

    for (let i = 0; i < assets.length; i += 1000) {
      const assetChunk = assets.slice(i, i + 1000);
      const mappingChunk = mappings.slice(i, i + 1000);

      const assetRows = Prisma.join(
        assetChunk.map(
          (asset) =>
            Prisma.sql`(${asset.id}, ${asset.symbol}, ${asset.name}, ${asset.createdAt}, ${asset.updatedAt})`,
        ),
      );
      await this.prisma.$executeRaw`
        INSERT INTO "crypto_assets" ("id", "symbol", "name", "createdAt", "updatedAt")
        VALUES ${assetRows}
        ON CONFLICT ("id") DO UPDATE SET
          "symbol" = EXCLUDED."symbol",
          "name" = EXCLUDED."name",
          "updatedAt" = EXCLUDED."updatedAt"
      `;

      const mappingRows = Prisma.join(
        mappingChunk.map(
          (mapping) =>
            Prisma.sql`(${mapping.id}, ${mapping.cryptoAssetId}, ${mapping.provider}, ${mapping.providerAssetId}, ${mapping.providerSymbol}, ${mapping.createdAt}, ${mapping.updatedAt})`,
        ),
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
    }

    this.dbSyncedAt = Date.now();
  }

  private cryptoAssetIdForCoinGeckoId(coinGeckoId: string): string {
    return `crypto_${this.nonSecurityHash(coinGeckoId)}`;
  }

  private nonSecurityHash(value: string): string {
    // Deterministic ID helper only; not used for cryptographic security.
    return createHash('md5').update(value).digest('hex');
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
