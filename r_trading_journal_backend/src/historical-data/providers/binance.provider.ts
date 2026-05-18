import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DailyCryptoPoint } from './crypto-history.types';

const FETCH_TIMEOUT_MS = 20_000;
const BASE_URL = 'https://api.binance.com/api/v3/klines';
const PAGE_LIMIT = 1000; // Binance max klines per call
const MAX_PAGES = 30;
const DAY_MS = 86_400_000;

// kline tuple: [openTime, open, high, low, close, volume, closeTime, ...]
type Kline = [number, string, string, string, string, ...unknown[]];

/**
 * Binance `klines` 1d — fallback crypto history. USDT pair price ≈ USD
 * (design §4 accepted approximation). Close (index 4) is a provider string;
 * preserved verbatim per the decimal contract.
 */
@Injectable()
export class BinanceProvider {
  private readonly logger = new Logger(BinanceProvider.name);

  /**
   * Daily closes for `pair` (e.g. "BTCUSDT") over [from, to], oldest-first.
   * Returns [] (never throws for expected empty/unknown symbol).
   */
  async getDailyPrices(
    pair: string,
    from: Date,
    to: Date,
  ): Promise<DailyCryptoPoint[]> {
    let start = from.getTime();
    const end = to.getTime();
    const out: DailyCryptoPoint[] = [];

    for (let page = 0; page < MAX_PAGES && start < end; page++) {
      const url =
        `${BASE_URL}?symbol=${encodeURIComponent(pair.toUpperCase())}` +
        `&interval=1d&startTime=${start}&endTime=${end}&limit=${PAGE_LIMIT}`;

      let res: Response;
      try {
        res = await fetch(url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
      } catch (err) {
        this.logger.warn(
          `Binance fetch failed for ${pair}: ${err instanceof Error ? err.message : String(err)}`,
        );
        break;
      }
      if (!res.ok) {
        // 400 = invalid symbol; expected for unmapped assets.
        this.logger.debug(`Binance ${pair}: HTTP ${res.status}`);
        break;
      }

      const json = (await res.json()) as Kline[] | { code?: number };
      if (!Array.isArray(json) || json.length === 0) break;

      for (const k of json) {
        const openTime = k[0];
        const close = k[4];
        if (typeof openTime !== 'number' || typeof close !== 'string') {
          continue;
        }
        try {
          const dec = new Prisma.Decimal(close); // verbatim, validated
          if (dec.greaterThan(0)) {
            out.push({
              date: new Date(openTime).toISOString().split('T')[0],
              priceUsd: dec.toFixed(),
            });
          }
        } catch {
          this.logger.debug(`Binance ${pair}: non-numeric close "${close}"`);
        }
      }

      const lastOpen = json[json.length - 1][0];
      if (json.length < PAGE_LIMIT || typeof lastOpen !== 'number') break;
      start = lastOpen + DAY_MS;
    }

    return out;
  }
}
