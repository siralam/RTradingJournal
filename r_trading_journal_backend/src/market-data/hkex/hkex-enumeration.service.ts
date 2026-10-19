import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { extractZipEntryText } from './hkex-zip';
import {
  parseHkexSheetRows,
  toHkexStockAssetSeeds,
  type HkexStockAssetSeed,
} from './hkex-list.parser';

/**
 * Daily off-hours enumeration of the whole HKEX equity/ETF/REIT universe into the
 * `StockAsset` master (the HK sibling of the US enumeration in
 * `stock-asset-backfill.service.ts`, ADR-49 → ADR-50). Unlike the US job this uses
 * NO Finnhub / rate-limiter: Finnhub's free tier bulk-lists US only, so the source
 * is HKEX's own official `ListOfSecurities.xlsx` — a plain HTTPS download → parse →
 * INSERT-ONLY `createMany skipDuplicates`. Existing rows (incl. Yahoo-refreshed
 * names) are never touched, so a re-run is idempotent and the name-refresh sweep
 * keeps names current.
 *
 * Fires at 09:00 UTC (= 17:00 HKT), safely after the HK close + closing auction and
 * clear of the other market-data crons. Best-effort: any download/parse failure logs
 * and returns — the daily cadence self-heals and the on-demand search still fills a
 * brand-new listing before the next run.
 */

const HKEX_LIST_URL =
  'https://www.hkex.com.hk/eng/services/trading/securities/securitieslists/ListOfSecurities.xlsx';
const HKEX_EXCHANGE_CODE = 'HK';
const SHEET_ENTRY = 'xl/worksheets/sheet1.xml';
const DOWNLOAD_TIMEOUT_MS = 60_000;
// Defensive caps for a trusted source (the real file is ~1.4 MB compressed /
// ~17 MB uncompressed today) — generous headroom for growth, but bounded.
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const MAX_SHEET_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
// Chunk the insert so a growing universe never approaches Postgres's 65535
// bind-parameter ceiling. Prisma binds ~7 params/row here (the 4 supplied columns
// PLUS the generated id + createdAt/updatedAt), so 5000 rows ≈ 35k params. If you
// raise this, budget ~7 params/row.
const ENUMERATION_INSERT_CHUNK = 5_000;

@Injectable()
export class HkexEnumerationService {
  private readonly logger = new Logger(HkexEnumerationService.name);
  // Guards against re-entry (a slow run + the next tick). Independent of the US
  // enumeration's guard — the two are disjoint jobs on different providers.
  private isEnumerating = false;

  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 9 * * *', { timeZone: 'UTC' })
  async handleDailyEnumeration(): Promise<void> {
    await this.enumerateHkUniverse();
  }

  /**
   * Download HKEX's ListOfSecurities.xlsx, parse the in-scope universe, and
   * INSERT-ONLY it into `StockAsset`. Best-effort — logs and returns on any
   * failure rather than throwing (a cron handler has no caller to catch it).
   */
  async enumerateHkUniverse(): Promise<void> {
    if (this.isEnumerating) {
      this.logger.debug('HK enumeration already running — skipping this tick');
      return;
    }
    this.isEnumerating = true;
    try {
      const exchange = await this.prisma.exchange.findUnique({
        where: { exchangeCode: HKEX_EXCHANGE_CODE },
        select: { id: true },
      });
      if (!exchange) {
        this.logger.error(
          `Exchange "${HKEX_EXCHANGE_CODE}" is not seeded — cannot enumerate the HK universe`,
        );
        return;
      }

      let buffer: Buffer;
      try {
        buffer = await this.downloadList();
      } catch (err) {
        this.logger.error(`HK universe download failed: ${errMessage(err)}`);
        return;
      }

      let seeds: HkexStockAssetSeed[];
      let skippedNoCurrency: number;
      try {
        const xml = extractZipEntryText(
          buffer,
          SHEET_ENTRY,
          MAX_SHEET_UNCOMPRESSED_BYTES,
        );
        const result = toHkexStockAssetSeeds(parseHkexSheetRows(xml));
        seeds = result.seeds;
        skippedNoCurrency = result.skippedNoCurrency;
      } catch (err) {
        // A parse throw means the HKEX format drifted — surface it loudly.
        this.logger.error(`HK universe parse failed: ${errMessage(err)}`);
        return;
      }

      if (seeds.length === 0) {
        this.logger.warn(
          'HK universe enumeration produced no in-scope securities',
        );
        return;
      }

      const data = seeds.map((s) => ({
        canonicalSymbol: s.canonicalSymbol,
        name: s.name, // English name from the file; null → Yahoo cron fills it
        currency: s.currency, // ISO HKD / USD / CNY
        exchangeId: exchange.id,
      }));

      let inserted = 0;
      for (let i = 0; i < data.length; i += ENUMERATION_INSERT_CHUNK) {
        const { count } = await this.prisma.stockAsset.createMany({
          data: data.slice(i, i + ENUMERATION_INSERT_CHUNK),
          skipDuplicates: true,
        });
        inserted += count;
      }
      this.logger.log(
        `HK universe enumeration: ${inserted} new StockAsset row(s) from ${seeds.length} in-scope securities (${skippedNoCurrency} dropped for no currency)`,
      );
    } catch (err) {
      this.logger.error(`HK universe enumeration failed: ${errMessage(err)}`);
    } finally {
      this.isEnumerating = false;
    }
  }

  /** Fetch the xlsx as a Buffer, bounded by a timeout + a size cap (trusted source). */
  private async downloadList(): Promise<Buffer> {
    const response = await fetch(HKEX_LIST_URL, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`HKEX returned HTTP ${response.status}`);
    }
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > MAX_DOWNLOAD_BYTES) {
      throw new Error(
        `HKEX file declares ${declared} bytes, over the ${MAX_DOWNLOAD_BYTES}-byte cap`,
      );
    }
    const arrayBuf = await response.arrayBuffer();
    if (arrayBuf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(
        `HKEX file is ${arrayBuf.byteLength} bytes, over the ${MAX_DOWNLOAD_BYTES}-byte cap`,
      );
    }
    return Buffer.from(arrayBuf);
  }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
