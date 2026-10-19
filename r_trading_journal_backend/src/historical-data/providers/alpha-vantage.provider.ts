import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { DailyFxPoint } from './frankfurter.provider';

const FETCH_TIMEOUT_MS = 20_000;
const BASE_URL = 'https://www.alphavantage.co/query';

interface AlphaVantageFxResponse {
  'Time Series FX (Daily)'?: Record<string, { '4. close'?: string }>;
  Note?: string;
  Information?: string;
  'Error Message'?: string;
}

/**
 * Alpha Vantage FX_DAILY — fallback for currencies the ECB (Frankfurter) does
 * not cover. Free key, 25 requests/day; this is a one-time backfill so the cap
 * is not a real constraint. Degrades gracefully: if no key is configured the
 * fallback is simply unavailable and the FX backfiller skips exotic pairs
 * (design §4, agreed graceful-degrade behaviour).
 */
@Injectable()
export class AlphaVantageProvider {
  private readonly logger = new Logger(AlphaVantageProvider.name);
  private readonly apiKey: string | undefined;

  constructor(configService: ConfigService) {
    this.apiKey = configService.get<string>('ALPHA_VANTAGE_API_KEY');
  }

  get isConfigured(): boolean {
    return !!this.apiKey;
  }

  /**
   * Full daily USD→`quote` history (outputsize=full). Returns [] when not
   * configured, rate-limited, or the symbol is unknown — never throws for
   * those expected cases so the orchestrator can mark the key cleanly.
   */
  async getDailyRates(quote: string): Promise<DailyFxPoint[]> {
    if (!this.apiKey) return [];

    const url =
      `${BASE_URL}?function=FX_DAILY&from_symbol=USD` +
      `&to_symbol=${encodeURIComponent(quote.toUpperCase())}` +
      `&outputsize=full&apikey=${encodeURIComponent(this.apiKey)}`;

    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (err) {
      this.logger.warn(
        `Alpha Vantage fetch failed for ${quote}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
    if (!res.ok) {
      this.logger.warn(`Alpha Vantage error for ${quote}: ${res.status}`);
      return [];
    }

    const json = (await res.json()) as AlphaVantageFxResponse;
    if (json.Note || json.Information || json['Error Message']) {
      this.logger.warn(
        `Alpha Vantage unavailable for ${quote}: ${json.Note ?? json.Information ?? json['Error Message']}`,
      );
      return [];
    }

    const series = json['Time Series FX (Daily)'];
    if (!series) return [];

    const out: DailyFxPoint[] = [];
    for (const [date, bar] of Object.entries(series)) {
      const close = bar['4. close'];
      if (close == null) continue;
      // Alpha Vantage emits the close as a string — preserve it verbatim
      // (never Number() it) to keep full precision. Validate via Decimal.
      try {
        const dec = new Prisma.Decimal(close);
        if (dec.greaterThan(0)) {
          out.push({ date, rate: dec.toFixed() });
        }
      } catch {
        this.logger.warn(
          `Alpha Vantage non-numeric close "${close}" for ${quote} on ${date} — skipped`,
        );
      }
    }
    return out;
  }
}
