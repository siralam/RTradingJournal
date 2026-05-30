import { Decimal } from '@prisma/client/runtime/library';

/**
 * Last-known-on/before-day resolver over a sparse daily series. Markets are
 * closed on weekends/holidays and backfill fills gaps over time, so a lookup
 * for day D must return the most recent value with day ≤ D (carry-forward).
 *
 * Pure helper, shared by the NAV sweep (`nav-history.service`) and the
 * shared historical-price cache (`historical-data/historical-price-cache.service`,
 * which backs the benchmark-price lookup). Both need identical sparse-series
 * semantics over the same hypertables.
 */
export function buildNearestPriorResolver(
  rows: { key: string; day: string; value: Decimal }[],
): (key: string, day: string) => Decimal | null {
  const byKey = new Map<string, { day: string; value: Decimal }[]>();
  for (const r of rows) {
    const list = byKey.get(r.key) ?? [];
    list.push({ day: r.day, value: r.value });
    byKey.set(r.key, list);
  }
  for (const list of byKey.values())
    list.sort((a, b) => (a.day < b.day ? -1 : 1));
  return (key, day) => {
    const list = byKey.get(key);
    if (!list || list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    let ans: Decimal | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].day <= day) {
        ans = list[mid].value;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  };
}

/** ISO `YYYY-MM-DD` for the UTC calendar day of `d`. */
export const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
