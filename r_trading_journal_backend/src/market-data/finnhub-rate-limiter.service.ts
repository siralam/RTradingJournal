import { Injectable, Logger } from '@nestjs/common';

const MAX_CALLS = 58; // 2-call buffer below Finnhub's hard 60/min limit
const WINDOW_MS = 60_000;

@Injectable()
export class FinnhubRateLimiterService {
  private readonly logger = new Logger(FinnhubRateLimiterService.name);
  private readonly callTimestamps: number[] = [];

  /**
   * Attempt to consume one Finnhub API rate-limit token.
   * Fully synchronous — atomic in Node.js single-threaded model.
   * Returns true if a token was consumed, false if the window is full.
   */
  tryConsume(): boolean {
    const now = Date.now();

    // Evict expired entries from the front (array is insertion-ordered)
    while (
      this.callTimestamps.length > 0 &&
      this.callTimestamps[0] <= now - WINDOW_MS
    ) {
      this.callTimestamps.shift();
    }

    if (this.callTimestamps.length >= MAX_CALLS) {
      this.logger.warn(
        `Finnhub rate limit at capacity (${MAX_CALLS} calls in last 60s)`,
      );
      return false;
    }

    this.callTimestamps.push(now);
    return true;
  }
}
