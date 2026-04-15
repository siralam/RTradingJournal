import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../redis/redis.service';

export interface CryptoPrice {
  ticker: string;
  price: number;
  change24h: number | null;
}

interface CoinListEntry {
  id: string;
  symbol: string;
  name: string;
}

interface SimplePriceResponse {
  [coinId: string]: {
    usd?: number;
    usd_24h_change?: number;
  };
}

const FETCH_TIMEOUT_MS = 10_000;
const BASE_URL = 'https://api.coingecko.com/api/v3';
const ID_TO_SYMBOL_REDIS_KEY = 'coingecko:id_to_symbol';
const ID_SYMBOL_MAP_TTL = 7 * 24 * 60 * 60; // 7 days

@Injectable()
export class CoinGeckoProvider {
  private readonly logger = new Logger(CoinGeckoProvider.name);
  private readonly apiKey: string | undefined;
  // coinId → uppercase symbol, e.g. "bitcoin" → "BTC". Unique 1:1 mapping.
  private idToSymbol = new Map<string, string>();
  private mapLoaded = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly redis: RedisService,
  ) {
    this.apiKey = this.configService.get<string>('COINGECKO_API_KEY');
  }

  get isConfigured(): boolean {
    return true;
  }

  /**
   * Fetch all crypto tickers' USD prices in a single batch call.
   *
   * Uses the `symbols` query parameter so CoinGecko automatically returns the
   * top-ranked token by market cap for each symbol — no custom disambiguation
   * heuristic needed. The response keys are coin IDs (e.g. "bitcoin"), which
   * are mapped back to the caller's tickers via the idToSymbol cache.
   */
  async getBatchPrices(tickers: string[]): Promise<Record<string, number>> {
    if (tickers.length === 0) return {};

    await this.ensureIdToSymbolMap();

    // lowercase symbol → original ticker for reverse lookup after the response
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

    const data: SimplePriceResponse = await response.json();
    const prices: Record<string, number> = {};

    for (const [coinId, priceData] of Object.entries(data)) {
      // Map coin ID → symbol (e.g. "bitcoin" → "BTC")
      const symbol = this.idToSymbol.get(coinId);
      if (!symbol) {
        this.logger.debug(`Unknown coin ID in CoinGecko response: ${coinId}`);
        continue;
      }
      const originalTicker = lowerToTicker.get(symbol.toLowerCase());
      if (originalTicker && priceData.usd != null) {
        prices[originalTicker] = priceData.usd;
      }
    }

    return prices;
  }

  /**
   * Single-ticker price lookup for on-demand fallback.
   *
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

    const data: SimplePriceResponse = await response.json();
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
   * Ensure the coinId → uppercase symbol map is loaded.
   * Built from /coins/list and cached in Redis for 7 days.
   * This is a 1:1 mapping since every CoinGecko coin has a unique ID.
   */
  private async ensureIdToSymbolMap(): Promise<void> {
    if (this.mapLoaded) return;

    const cached = await this.redis.get(ID_TO_SYMBOL_REDIS_KEY);
    if (cached) {
      const entries: [string, string][] = JSON.parse(cached);
      this.idToSymbol = new Map(entries);
      this.mapLoaded = true;
      this.logger.debug(
        `Loaded CoinGecko ID→symbol map from Redis (${this.idToSymbol.size} entries)`,
      );
      return;
    }

    await this.fetchAndCacheIdToSymbolMap();
  }

  private async fetchAndCacheIdToSymbolMap(): Promise<void> {
    this.logger.log('Fetching CoinGecko /coins/list...');

    const response = await fetch(`${BASE_URL}/coins/list`, {
      signal: AbortSignal.timeout(30_000),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko /coins/list error: ${response.status}`);
    }

    const coins: CoinListEntry[] = await response.json();

    // Coin IDs are unique in CoinGecko — no disambiguation required.
    const map = new Map<string, string>();
    for (const coin of coins) {
      map.set(coin.id, coin.symbol.toUpperCase());
    }

    this.idToSymbol = map;
    this.mapLoaded = true;

    await this.redis.set(
      ID_TO_SYMBOL_REDIS_KEY,
      JSON.stringify([...map]),
      ID_SYMBOL_MAP_TTL,
    );

    this.logger.log(
      `CoinGecko ID→symbol map built and cached (${map.size} entries)`,
    );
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
}
