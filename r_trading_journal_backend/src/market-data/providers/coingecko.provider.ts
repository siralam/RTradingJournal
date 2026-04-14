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
const SYMBOL_MAP_REDIS_KEY = 'coingecko:symbol_map';
const SYMBOL_MAP_TTL = 7 * 24 * 60 * 60; // 7 days

@Injectable()
export class CoinGeckoProvider {
  private readonly logger = new Logger(CoinGeckoProvider.name);
  private readonly apiKey: string | undefined;
  private symbolToId = new Map<string, string>();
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
   * Tickers are user-facing symbols (e.g. "BTC", "ETH").
   */
  async getBatchPrices(tickers: string[]): Promise<Record<string, number>> {
    if (tickers.length === 0) return {};

    await this.ensureSymbolMap();

    const idToTicker = new Map<string, string>();
    for (const ticker of tickers) {
      const id = this.symbolToId.get(ticker.toUpperCase());
      if (id) {
        idToTicker.set(id, ticker);
      } else {
        this.logger.warn(`No CoinGecko ID found for crypto ticker: ${ticker}`);
      }
    }

    if (idToTicker.size === 0) return {};

    const ids = [...idToTicker.keys()].join(',');
    const url = `${BASE_URL}/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`;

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
      const ticker = idToTicker.get(coinId);
      if (ticker && priceData.usd != null) {
        prices[ticker] = priceData.usd;
      }
    }

    return prices;
  }

  /**
   * Single-ticker price lookup for on-demand fallback.
   */
  async getPrice(ticker: string): Promise<CryptoPrice> {
    await this.ensureSymbolMap();

    const upperTicker = ticker.toUpperCase();
    const coinId = this.symbolToId.get(upperTicker);
    if (!coinId) {
      throw new Error(`No CoinGecko ID found for crypto ticker: ${ticker}`);
    }

    const url = `${BASE_URL}/simple/price?ids=${coinId}&vs_currencies=usd&include_24hr_change=true`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko API error: ${response.status}`);
    }

    const data: SimplePriceResponse = await response.json();
    const priceData = data[coinId];

    if (priceData?.usd == null) {
      throw new Error(`No price data returned for ${ticker} (${coinId})`);
    }

    return {
      ticker,
      price: priceData.usd,
      change24h: priceData.usd_24h_change ?? null,
    };
  }

  /**
   * Build and cache the symbol → CoinGecko ID mapping.
   * Uses Redis with 7-day TTL to avoid repeated /coins/list calls.
   */
  async ensureSymbolMap(): Promise<void> {
    if (this.mapLoaded) return;

    const cached = await this.redis.get(SYMBOL_MAP_REDIS_KEY);
    if (cached) {
      const entries: [string, string][] = JSON.parse(cached);
      this.symbolToId = new Map(entries);
      this.mapLoaded = true;
      this.logger.debug(
        `Loaded CoinGecko symbol map from Redis (${this.symbolToId.size} entries)`,
      );
      return;
    }

    await this.fetchAndCacheSymbolMap();
  }

  private async fetchAndCacheSymbolMap(): Promise<void> {
    this.logger.log('Fetching CoinGecko /coins/list...');

    const response = await fetch(`${BASE_URL}/coins/list`, {
      signal: AbortSignal.timeout(30_000),
      headers: this.buildHeaders(),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko /coins/list error: ${response.status}`);
    }

    const coins: CoinListEntry[] = await response.json();

    const map = new Map<string, string>();
    for (const coin of coins) {
      const sym = coin.symbol.toUpperCase();
      if (!map.has(sym)) {
        map.set(sym, coin.id);
      } else {
        const existingId = map.get(sym)!;
        if (this.preferCoinId(sym, coin.id, existingId)) {
          map.set(sym, coin.id);
        }
      }
    }

    this.symbolToId = map;
    this.mapLoaded = true;

    await this.redis.set(
      SYMBOL_MAP_REDIS_KEY,
      JSON.stringify([...map]),
      SYMBOL_MAP_TTL,
    );

    this.logger.log(
      `CoinGecko symbol map built and cached (${map.size} symbols)`,
    );
  }

  /**
   * Disambiguate duplicate symbols by preferring the coin whose ID most
   * closely matches the symbol (e.g. for "BTC": prefer "bitcoin" over
   * "bitcoin-cash-sv"). Heuristic: prefer shorter IDs, then alphabetical.
   */
  private preferCoinId(
    symbol: string,
    candidateId: string,
    existingId: string,
  ): boolean {
    const symLower = symbol.toLowerCase();
    const candidateStartsWithSym = candidateId.startsWith(symLower);
    const existingStartsWithSym = existingId.startsWith(symLower);

    if (candidateStartsWithSym && !existingStartsWithSym) return true;
    if (!candidateStartsWithSym && existingStartsWithSym) return false;

    if (candidateId.length !== existingId.length) {
      return candidateId.length < existingId.length;
    }

    return candidateId < existingId;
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
