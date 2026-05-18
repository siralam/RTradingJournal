import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { DailyCryptoPoint, unixToIsoDate } from './crypto-history.types';

const FETCH_TIMEOUT_MS = 20_000;
const BASE_URL = 'https://min-api.cryptocompare.com/data/v2/histoday';
const PAGE_LIMIT = 2000; // CryptoCompare max points per call
const MAX_PAGES = 30; // safety bound (>25 years of daily data)
const DAY_S = 86_400;

interface CcBar {
  time?: number;
  close?: number;
}
interface CcResponse {
  Response?: string;
  Message?: string;
  Data?: { Data?: CcBar[]; TimeFrom?: number; TimeTo?: number };
}

/**
 * CryptoCompare `histoday` — primary crypto history (USD). Free, key
 * optional (raises rate limits). 2000 points/call; paginate backwards via
 * `toTs` until the requested `from` or the coin's listing is reached.
 */
@Injectable()
export class CryptoCompareProvider {
  private readonly logger = new Logger(CryptoCompareProvider.name);
  private readonly apiKey: string | undefined;

  constructor(configService: ConfigService) {
    this.apiKey = configService.get<string>('CRYPTOCOMPARE_API_KEY');
  }

  /**
   * Daily USD closes for `fsym` over [from, to], oldest-first. Returns []
   * (never throws for expected empty/unknown) so the backfiller can fall
   * back to Binance and mark state cleanly.
   */
  async getDailyPrices(
    fsym: string,
    from: Date,
    to: Date,
  ): Promise<DailyCryptoPoint[]> {
    const fromS = Math.floor(from.getTime() / 1000);
    let toTs = Math.floor(to.getTime() / 1000);
    const collected: DailyCryptoPoint[] = [];

    for (let page = 0; page < MAX_PAGES; page++) {
      const url =
        `${BASE_URL}?fsym=${encodeURIComponent(fsym.toUpperCase())}` +
        `&tsym=USD&limit=${PAGE_LIMIT}&toTs=${toTs}`;

      let res: Response;
      try {
        res = await fetch(url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: this.apiKey
            ? { authorization: `Apikey ${this.apiKey}` }
            : undefined,
        });
      } catch (err) {
        this.logger.warn(
          `CryptoCompare fetch failed for ${fsym}: ${err instanceof Error ? err.message : String(err)}`,
        );
        break;
      }
      if (!res.ok) {
        this.logger.warn(`CryptoCompare error for ${fsym}: ${res.status}`);
        break;
      }

      const json = (await res.json()) as CcResponse;
      if (json.Response !== 'Success' || !json.Data?.Data) {
        if (json.Message) {
          this.logger.debug(
            `CryptoCompare ${fsym}: ${json.Response} — ${json.Message}`,
          );
        }
        break;
      }

      const rows = json.Data.Data;
      if (rows.length === 0) break;

      let nonZeroInPage = 0;
      for (const r of rows) {
        if (
          typeof r.time !== 'number' ||
          typeof r.close !== 'number' ||
          r.close <= 0
        ) {
          continue; // pre-listing days come back as 0
        }
        if (r.time < fromS) continue;
        nonZeroInPage++;
        collected.push({
          date: unixToIsoDate(r.time),
          priceUsd: new Prisma.Decimal(r.close).toFixed(),
        });
      }

      const earliest = rows[0]?.time ?? toTs;
      // Reached the requested horizon, or the coin's listing (a full page of
      // zeros means CryptoCompare has no earlier real data).
      if (earliest <= fromS || nonZeroInPage === 0) break;
      toTs = earliest - DAY_S;
    }

    return collected;
  }
}
