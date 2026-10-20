import { PrismaClient } from '@prisma/client';
import '../src/prisma/prisma-decimal';
import { YahooProvider } from '../src/market-data/providers/yahoo.provider';
import { BACKFILL_HORIZON } from '../src/historical-data/asset-backfiller.interface';
import { getStockBenchmarks } from '../src/common/benchmarks';

/**
 * One-off backfill for `dividend_history` (benchmark total-return calc, ADR-47).
 *
 * Why this is needed: `dividend_history` was added AFTER most benchmark price
 * history was already fully backfilled (`backfill_state` = DONE). The regular
 * `StockBackfiller` only appends FORWARD — it re-queries `latestFilled − 14d`
 * (RESUME_OVERLAP_DAYS), never the already-settled deep history. So any dividend
 * with an ex-date older than that 14-day tail at the moment the dividend code
 * shipped was never ingested (e.g. SPY's 2026-03-20 dividend was missing while
 * 2026-06-18 was present — the total-return chart undercounted by exactly one
 * dividend). New keys are unaffected (they backfill from 2000 with no watermark,
 * capturing every dividend), so this is a one-time data-completeness migration.
 *
 * What it does: for the benchmark whitelist + every held STOCK position, re-fetch
 * the FULL Yahoo history (which returns all dividend events in range) and upsert
 * ONLY into `dividend_history`. Prices, splits, and `backfill_state` watermarks
 * are deliberately left untouched — this is the light fix, not a full re-backfill.
 *
 * Idempotent: every write is INSERT ... ON CONFLICT DO UPDATE, so re-running is
 * value-safe. Re-run any time the table looks incomplete.
 *
 * The raw close stays immutable (ADR-25); dividends are reinvested at READ time
 * (ADR-47). The upsert mirrors `StockBackfiller.upsertDividends` (kept inline
 * here because this is a one-time script — same stable, brand-new table shape).
 *
 * Usage: `npm run dividends:backfill`
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const yahoo = new YahooProvider();
  try {
    // Key set mirrors StockBackfiller.discoverKeys(): benchmark whitelist always,
    // plus the canonicalSymbol (ticker fallback) of every live STOCK position.
    const keys = new Set<string>(getStockBenchmarks());
    const held = await prisma.position.findMany({
      where: { assetType: 'STOCK', deletedAt: null },
      select: { ticker: true, canonicalSymbol: true },
    });
    for (const p of held) {
      keys.add(p.canonicalSymbol ?? p.ticker);
    }

    const today = new Date();
    let totalRows = 0;
    console.log(
      `Backfilling dividend_history for ${keys.size} ticker(s) from ${BACKFILL_HORIZON.toISOString().slice(0, 10)}...`,
    );

    for (const key of keys) {
      const hist = await yahoo.getDailyHistory(key, BACKFILL_HORIZON, today);
      if (hist.dividends.length === 0) {
        console.log(`  ${key}: no dividends reported`);
        continue;
      }
      // Currency must come from real data — never fabricate (convention 14). Yahoo's
      // quote currency is authoritative; benchmarks always carry one.
      const currency = hist.currency;
      if (!currency) {
        console.warn(
          `  ${key}: ${hist.dividends.length} dividend(s) skipped — no quote currency from Yahoo`,
        );
        continue;
      }
      for (const d of hist.dividends) {
        await prisma.$executeRaw`
          INSERT INTO "dividend_history" ("ticker", "exDate", "amount", "currency", "source")
          VALUES (${key}, ${d.date}::date, ${d.amount}::numeric, ${currency}, ${'yahoo'})
          ON CONFLICT ("ticker", "exDate")
          DO UPDATE SET "amount" = EXCLUDED."amount", "currency" = EXCLUDED."currency", "source" = EXCLUDED."source"
        `;
      }
      totalRows += hist.dividends.length;
      const first = hist.dividends[0].date;
      const last = hist.dividends[hist.dividends.length - 1].date;
      console.log(
        `  ${key}: ${hist.dividends.length} dividend(s) ${first}..${last} (${currency})`,
      );
    }

    console.log(
      `Done. Upserted ${totalRows} dividend row(s) across ${keys.size} ticker(s).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
