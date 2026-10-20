import { Injectable, Logger } from '@nestjs/common';
import type {
  LiveCryptoPriceProvider,
  LiveCryptoQuote,
} from './live-crypto-price-provider.interface';

/** `CryptoProviderMapping.provider` value for Binance rows. */
export const BINANCE_PROVIDER = 'binance';

const FETCH_TIMEOUT_MS = 10_000;
const BASE_URL = 'https://api.binance.com/api/v3';
// Per-pair request pool. Small: this provider only ever sees the fallback
// remainder of a batch (assets CoinGecko failed on / omitted), and Binance's
// keyless budget (1200 weight/min; /ticker/24hr single-symbol = weight 2) is
// far above anything this can produce.
const MAX_CONCURRENT_REQUESTS = 5;

interface Ticker24hResponse {
  symbol?: string;
  lastPrice?: string;
  priceChangePercent?: string;
}

/**
 * Binance keyless live fallback. USDT pair last price ≈
 * USD — the same accepted approximation the historical backfiller uses
 * (design §4). `providerAssetId` is the Binance PAIR (`BTCUSDT`): from a
 * `provider = 'binance'` mapping row when one exists, else derived from the
 * canonical symbol via `deriveProviderAssetId`.
 *
 * One request per pair, deliberately NOT the `?symbols=[...]` batch form:
 * Binance 400s the WHOLE batch (code -1121) when ANY listed symbol is
 * invalid, and derived pairs are not guaranteed to exist — one unlisted coin
 * would poison every other quote in the batch. Per-pair, an unlisted pair is
 * an expected 4xx → that asset is simply quote-absent (mirroring the
 * historical `BinanceProvider`'s "400 = invalid symbol; expected" stance).
 * Only a wholesale hard failure (every request failing with a non-4xx error)
 * throws, so the router marks the provider down for the fetch.
 *
 * Accepted: a derived pair can be a different coin than our canonical asset
 * (the shared-symbol edge that crypto history also accepts). While CoinGecko is
 * down, each unlisted derived pair costs one 4xx per tick (bounded by the pool
 * of 5 and the weight budget). The "lacks a mapping" warnings go quiet for an
 * asset that is addressed but unlisted; the loud signal for a held asset that
 * cannot be priced is the dashboard 503 (`PRICE_DATA_UNAVAILABLE`).
 *
 * Number parsing: the live-price layer is the documented float boundary
 * (`market-data.service.ts` live-price note) — Binance's decimal strings are
 * parsed to JS numbers here, exactly like CoinGecko's JSON numbers. A missing
 * or non-numeric 24h change is null, never a fabricated 0.
 */
@Injectable()
export class BinanceLivePriceProvider implements LiveCryptoPriceProvider {
  private readonly logger = new Logger(BinanceLivePriceProvider.name);
  readonly providerKey = BINANCE_PROVIDER;

  readonly deriveProviderAssetId = (symbol: string): string | null => {
    const trimmed = symbol.trim().toUpperCase();
    return trimmed ? `${trimmed}USDT` : null;
  };

  async getBatchPrices(
    coins: Array<{ cryptoAssetId: string; providerAssetId: string }>,
  ): Promise<Record<string, LiveCryptoQuote>> {
    if (coins.length === 0) return {};

    const prices: Record<string, LiveCryptoQuote> = {};
    let anySucceeded = false;
    const hardFailures: string[] = [];

    // Bounded worker pool over the pair list.
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < coins.length) {
        const { cryptoAssetId, providerAssetId } = coins[next++];
        try {
          const quote = await this.fetchPair(providerAssetId);
          anySucceeded = true;
          if (quote) prices[cryptoAssetId] = quote;
        } catch (error) {
          hardFailures.push(
            `${providerAssetId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(MAX_CONCURRENT_REQUESTS, coins.length) },
        () => worker(),
      ),
    );

    if (!anySucceeded && hardFailures.length > 0) {
      // Nothing got through and something hard-failed — the provider is down
      // for this fetch. Throw so the router reports it via failedProviders.
      throw new Error(
        `Binance live fetch failed wholesale (${hardFailures.length} request(s)): ${hardFailures[0]}`,
      );
    }
    if (hardFailures.length > 0) {
      this.logger.warn(
        `Binance live fetch: ${hardFailures.length}/${coins.length} request(s) hard-failed (partial result served): ${hardFailures[0]}`,
      );
    }

    return prices;
  }

  /**
   * Live quote for one pair. Returns null for an expected miss (4xx = pair
   * not listed, or an unusable payload); throws only on hard transport/server
   * errors so the caller can distinguish "unlisted" from "provider down".
   */
  private async fetchPair(pair: string): Promise<LiveCryptoQuote | null> {
    const url = `${BASE_URL}/ticker/24hr?symbol=${encodeURIComponent(pair.toUpperCase())}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      // ONLY 400 is the expected "pair not listed" miss (code -1121 for a
      // derived pair Binance doesn't list). Everything else — 429 rate limit,
      // 418 IP ban, 5xx — is a hard failure and must surface as provider-down
      // (throw → router failedProviders → prime cooldown), never be silently
      // classified as "unlisted": during a CoinGecko outage this fallback is
      // exactly when Binance 429s are most likely, and swallowing them would
      // report a healthy provider that returns zero prices.
      if (response.status === 400) {
        this.logger.debug(`Binance ${pair}: HTTP 400 (not listed)`);
        return null;
      }
      throw new Error(`Binance API error: ${response.status}`);
    }

    const data = (await response.json()) as Ticker24hResponse;
    const price = Number(data.lastPrice);
    if (!Number.isFinite(price) || price <= 0) {
      this.logger.debug(
        `Binance ${pair}: unusable lastPrice "${data.lastPrice}"`,
      );
      return null;
    }
    const change = Number(data.priceChangePercent);
    return {
      price,
      // Percent figure (1.2 = +1.2%), same semantic as CoinGecko's
      // usd_24h_change; null when absent/non-numeric — never 0.
      change24h:
        data.priceChangePercent != null && Number.isFinite(change)
          ? change
          : null,
    };
  }
}
