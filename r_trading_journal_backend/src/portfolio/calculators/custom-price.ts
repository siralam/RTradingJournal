import { Decimal } from '../../common/decimal';

/**
 * Piecewise-linear price series for a CUSTOM (manually-priced) position —
 * ADR-51. Framework-free; the adapter in `nav-history.service.ts` shapes
 * Prisma rows into anchors.
 *
 * An anchor is a REAL price observation on a UTC calendar day: each BUY/SELL
 * transaction's price at its day, plus (if ever set) the manual price at its
 * `manualPriceUpdatedAt` day. The series is:
 *
 *   - `null` before the first anchor day (the position holds nothing before
 *     its first trade anyway; an unknown price is a gap, never a fabricated 0)
 *   - linear interpolation between consecutive anchor days
 *   - flat carry-forward on/after the last anchor day (a month-old manual
 *     price does NOT keep drifting on its own)
 *
 * Same-day collisions are day-granular: the LATER anchor in the input array
 * wins the day. Callers therefore push trade anchors in chronological order
 * (so the latest same-day trade is the day's observation) and the manual
 * anchor LAST (so it wins its day over any same-day trade — the user's
 * explicit price beats an intraday trade print; the eviction rule in
 * `PositionsService.updateManualPrice` relies on exactly this tie rule).
 */
export type CustomPriceAnchor = {
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  price: Decimal;
};

const MS_PER_DAY = 86_400_000;

/** `YYYY-MM-DD` → whole days since epoch (UTC). */
function epochDay(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`) / MS_PER_DAY;
}

/**
 * Build the day → price function from a position's anchors. Returns `null`
 * for a day before the first anchor and for an anchor-less position (a
 * defensive case — a CUSTOM position normally has at least one priced trade).
 */
export function buildCustomPriceSeries(
  anchors: CustomPriceAnchor[],
): (day: string) => Decimal | null {
  // Last-in-array wins a day (see the tie rule above), then sort by day.
  const byDay = new Map<string, Decimal>();
  for (const a of anchors) byDay.set(a.day, a.price);
  const sorted = [...byDay.entries()]
    .map(([day, price]) => ({ day: epochDay(day), price }))
    .sort((a, b) => a.day - b.day);

  if (sorted.length === 0) return () => null;

  return (day: string): Decimal | null => {
    const d = epochDay(day);
    if (d < sorted[0].day) return null;
    const last = sorted[sorted.length - 1];
    if (d >= last.day) return last.price;

    // Binary search: greatest anchor index with anchor.day <= d.
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sorted[mid].day <= d) lo = mid;
      else hi = mid - 1;
    }
    const a = sorted[lo];
    if (a.day === d) return a.price;
    const b = sorted[lo + 1];
    // Linear interpolation over whole UTC days. Multiply before divide so a
    // divisible slope stays exact; a non-terminating slope rounds at the
    // Decimal default precision — deterministic (the same closure feeds every
    // reader), and far below any financial significance for an approximated
    // price line.
    return a.price.plus(
      b.price
        .minus(a.price)
        .times(d - a.day)
        .div(b.day - a.day),
    );
  };
}
