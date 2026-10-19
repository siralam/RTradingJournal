import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const FETCH_TIMEOUT_MS = 20_000;
const BASE_URL = 'https://api.frankfurter.app';

interface FrankfurterRangeResponse {
  base?: string;
  start_date?: string;
  end_date?: string;
  rates?: Record<string, Record<string, number>>;
}

export interface DailyFxPoint {
  /** ISO yyyy-mm-dd (the trading day). */
  date: string;
  /**
   * 1 USD = `rate` of the quote currency, as a plain decimal **string**
   * (decimal contract: never bind an IEEE-754 number into the numeric
   * column). String-emitting providers pass their value through verbatim;
   * number-emitting providers normalise via `Prisma.Decimal(...).toFixed()`.
   */
  rate: string;
}

/**
 * Frankfurter (ECB) — historical FX, USD-pivoted. Free, no key, no rate limit,
 * daily history back to 1999, full date range in one call. Covers ~30 major
 * currencies; exotic pairs fall back to Alpha Vantage (design §4).
 */
@Injectable()
export class FrankfurterProvider {
  private readonly logger = new Logger(FrankfurterProvider.name);
  private supportedCache: { value: Set<string>; expiresAt: number } | null =
    null;

  /** Upper-cased ISO currency codes Frankfurter can serve (USD excluded — it is the pivot). */
  async getSupportedCurrencies(): Promise<Set<string>> {
    if (this.supportedCache && Date.now() < this.supportedCache.expiresAt) {
      return this.supportedCache.value;
    }
    const res = await fetch(`${BASE_URL}/currencies`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Frankfurter currencies error: ${res.status}`);
    }
    const json = (await res.json()) as Record<string, string>;
    const set = new Set(Object.keys(json).map((c) => c.toUpperCase()));
    this.supportedCache = { value: set, expiresAt: Date.now() + 3_600_000 };
    return set;
  }

  /**
   * Daily USD→`quote` rates over [from, to]. Returns ECB business days only
   * (weekends/holidays are simply absent). Empty array if the currency is not
   * covered or there is no data in range.
   */
  async getDailyRates(
    quote: string,
    from: Date,
    to: Date,
  ): Promise<DailyFxPoint[]> {
    const fromStr = toIsoDate(from);
    const toStr = toIsoDate(to);
    const url =
      `${BASE_URL}/${fromStr}..${toStr}` +
      `?base=USD&symbols=${encodeURIComponent(quote.toUpperCase())}`;

    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Frankfurter range error for ${quote}: ${res.status}`);
    }
    const json = (await res.json()) as FrankfurterRangeResponse;
    const rates = json.rates;
    if (!rates) {
      this.logger.debug(`Frankfurter returned no rates for ${quote}`);
      return [];
    }

    const out: DailyFxPoint[] = [];
    for (const [date, perCurrency] of Object.entries(rates)) {
      const rate = perCurrency[quote.toUpperCase()];
      if (typeof rate === 'number' && rate > 0) {
        // Frankfurter emits JSON numbers; normalise to a plain (non-exponent)
        // decimal string. The double is the provider's own fidelity ceiling.
        out.push({ date, rate: new Prisma.Decimal(rate).toFixed() });
      }
    }
    return out;
  }
}

function toIsoDate(d: Date): string {
  return d.toISOString().split('T')[0];
}
