import { Decimal } from '@prisma/client/runtime/library';

/** A per-share cash dividend on its ex-day. */
export interface DividendLike {
  exDay: string;
  amount: Decimal;
}

const ONE = new Decimal(1);

/**
 * Step a `YYYY-MM-DD` string back one UTC calendar day. Exported so callers that
 * pre-resolve each dividend's prior close (e.g. the per-position benchmark path)
 * request the EXACT day this calculator queries internally — keeping the two in
 * lock-step (single source of truth for "the day before an ex-date").
 */
export function prevDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Build a per-day cumulative **total-return factor** from per-share cash
 * dividends, reinvested at each ex-date's prior close (the standard
 * convention). Multiply a (split-adjusted) raw close by this factor to get a
 * total-return series whose % change between any two days includes reinvested
 * dividends (DECISIONS.md ADR-47).
 *
 * `factorAt(D)` = Π over dividend ex-dates `e` in `(afterDay, D]` of
 * `(1 + amount_e / priorClose(e))`, where `priorClose(e)` is the nearest RAW
 * close STRICTLY before `e` (resolved via `priceAt(prevDay(e))`, a nearest-prior
 * resolver). Companion to `cumulativeSplitRatio` (`common/splits.ts`): that puts
 * a raw close on the `to`-day split basis; this layers dividend reinvestment on
 * top. The displayed TR close is `splitAdjClose(D) × factorAt(D)`.
 *
 * Design notes:
 * - **Half-open `(afterDay, …]`** — a dividend ON `afterDay` (the chart's
 *   re-base anchor day) is part of the baseline and excluded, exactly like a
 *   split on the entry day in `cumulativeSplitRatio`. Dividends before the
 *   window cancel in the chart's re-base, so the caller queries only
 *   `(afterDay, toDay]`; the `<= afterDay` guard here is defensive.
 * - **No splits needed.** The yield `amount_e / priorClose(e)` is dimensionless
 *   and split-basis-invariant whenever no split falls strictly between the prior
 *   close and `e` (the normal case — they are adjacent trading days, and a split
 *   earlier in the window leaves both values on the same contemporaneous basis).
 *   The only edge is a split sharing the EXACT ex-date, which stays correct as
 *   long as the provider reports the dividend on the same (pre-split) basis as
 *   the prior close — a negligible documented approximation
 *   (HISTORICAL_DATA_DESIGN §9 / ADR-47). So this calculator deliberately takes
 *   no split input; the split adjustment lives solely on the displayed close.
 * - **Never fabricate (ADR-06).** A dividend whose prior close is unknown or
 *   `<= 0` has no reinvestment base; it is SKIPPED (omitted from the factor),
 *   never assigned a fabricated yield. `skipped` reports how many were dropped
 *   so the caller can log the (expected-rare) under-count.
 *
 * Decimal throughout (no float). Returned `factorAt` is `O(dividends)` per call;
 * dividends are sparse (≤ a handful per ticker per window) so this is cheap.
 */
export function buildTotalReturnFactor(
  dividends: ReadonlyArray<DividendLike>,
  priceAt: (day: string) => Decimal | null,
  afterDay: string,
): { factorAt: (day: string) => Decimal; skipped: number } {
  const factors: { exDay: string; factor: Decimal }[] = [];
  let skipped = 0;
  for (const d of dividends) {
    if (d.exDay <= afterDay) continue;
    const priorClose = priceAt(prevDay(d.exDay));
    if (priorClose === null || priorClose.lte(0)) {
      skipped += 1;
      continue;
    }
    factors.push({
      exDay: d.exDay,
      factor: ONE.plus(d.amount.div(priorClose)),
    });
  }
  factors.sort((a, b) => (a.exDay < b.exDay ? -1 : a.exDay > b.exDay ? 1 : 0));

  const factorAt = (day: string): Decimal => {
    let f = ONE;
    for (const e of factors) {
      if (e.exDay > day) break;
      f = f.mul(e.factor);
    }
    return f;
  };

  return { factorAt, skipped };
}
