import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { YahooProvider } from './providers/yahoo.provider';

/**
 * Master-data service for `StockAsset` — the per-symbol stock instrument that a
 * Position points to (by `canonicalSymbol`) for its display name. Mirrors the
 * role `CryptoAsset` already plays for crypto. The display `name` is sourced
 * from Yahoo (keyless — no Finnhub rate budget); `exchangeId` + `currency` are a
 * reference copy captured from the position context. See the StockAsset comment in schema.prisma.
 *
 * Population is split: this service handles the SYNCHRONOUS create-time path
 * (`registerFromPosition`); `StockAssetBackfillService` handles existing rows.
 */
@Injectable()
export class StockAssetService {
  private readonly logger = new Logger(StockAssetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly yahoo: YahooProvider,
  ) {}

  /**
   * Lookup key for a stock position: canonical symbol, ticker as fallback.
   * An EMPTY / whitespace canonicalSymbol falls back to the ticker too — this
   * matches the backfill SQL's `NULLIF("canonicalSymbol", '')` so the
   * synchronous create path and the backfill derive the SAME key. (Stored
   * symbols aren't whitespace-padded, so the SQL not trimming is benign.)
   */
  static keyFor(canonicalSymbol: string | null, ticker: string): string | null {
    const canonical = canonicalSymbol?.trim();
    const key = (canonical || ticker)?.trim();
    return key ? key : null;
  }

  /**
   * Synchronous create-time path: idempotently ensure the `StockAsset` row
   * exists (seeded with the listing's exchange + currency, create-only so an
   * already-fetched name is never clobbered), then fetch its name from Yahoo
   * if still missing. Fully best-effort — NEVER throws and NEVER blocks the
   * position create (call it fire-and-forget). This is the "takes priority"
   * path; the cron backfill is the catch-up for everything else.
   */
  async registerFromPosition(params: {
    canonicalSymbol: string | null;
    ticker: string;
    exchangeId: string | null;
    currency: string | null;
  }): Promise<void> {
    const key = StockAssetService.keyFor(params.canonicalSymbol, params.ticker);
    if (!key) return;
    try {
      const asset = await this.prisma.stockAsset.upsert({
        where: { canonicalSymbol: key },
        update: {}, // create-only — don't clobber an existing name/exchange.
        create: {
          canonicalSymbol: key,
          exchangeId: params.exchangeId,
          currency: params.currency,
        },
        select: { name: true },
      });
      // Benign read-then-write race: two concurrent creates of the same NEW
      // symbol can both see name==null and both fetch from Yahoo. The @unique
      // row keeps identity safe (no duplicate) — only the fetch is redundant.
      // Acceptable on this best-effort, fire-and-forget path.
      if (!asset.name) {
        await this.fetchAndStoreName(key);
      }
    } catch (err) {
      this.logger.warn(
        `registerFromPosition failed for ${key}: ${String(err)}`,
      );
    }
  }

  /**
   * (Re-)fetch the display name for `canonicalSymbol` from Yahoo and store it.
   * Used by BOTH the fill (name IS NULL) and the daily refresh (re-check all,
   * to catch company renames) paths.
   *
   * Semantics:
   *  - On a NON-empty name: write `name` (updating it if Yahoo now reports a
   *    different one — that's how a rename propagates) + stamp `nameCheckedAt`.
   *  - On an empty/null response (a genuine miss OR a transient Yahoo error —
   *    `getSymbolInfo` swallows its own errors and returns null fields, so the
   *    two are indistinguishable here): stamp `nameCheckedAt` ONLY. The existing
   *    name is PRESERVED — a transient null must never wipe a good name (gap
   *    policy). Stamping rotates the row to the back so a dead symbol can't
   *    monopolise the queue.
   *  - On a thrown error (defensive — `getSymbolInfo` shouldn't throw): no write
   *    at all, so the row is retried promptly rather than rotated.
   *
   * Returns whether a non-empty name was resolved (used by callers for logging).
   */
  async fetchAndStoreName(canonicalSymbol: string): Promise<boolean> {
    const key = canonicalSymbol.trim();
    if (!key) return false;
    let name: string | null;
    try {
      const info = await this.yahoo.getSymbolInfo(key);
      name = info.name?.trim() || null;
    } catch (err) {
      this.logger.warn(`Yahoo name fetch failed for ${key}: ${String(err)}`);
      return false;
    }
    await this.prisma.stockAsset.updateMany({
      where: { canonicalSymbol: key },
      // `name` only when present — never overwrite a stored name with NULL.
      data: { nameCheckedAt: new Date(), ...(name ? { name } : {}) },
    });
    return name !== null;
  }
}
