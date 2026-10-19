import { Decimal } from '@prisma/client/runtime/library';

/**
 * Last-known-on/before-day resolver over a sparse daily series. Markets are
 * closed on weekends/holidays and backfill fills gaps over time, so a lookup
 * for day D must return the most recent value with day ≤ D (carry-forward).
 *
 * Pure helper, used by the NAV sweep (`nav-history.service`) and the benchmark
 * history endpoint (`historical-data/benchmark-history.service`).
 *
 * **This rule has a SECOND production implementation in SQL** —
 * `HistoricalPriceCache.resolveCloses` (`LEFT JOIN LATERAL … ORDER BY date DESC
 * LIMIT 1`, ADR-68), which serves `/positions/open`. The two must stay
 * identical: if they diverge, the same instrument on the same day prices
 * differently on `/positions/open` than on `/portfolio/nav/history`. Changing
 * the rule here means changing it there in the same commit.
 * `test/integration/historical-price-cache.int-spec.ts` asserts the two agree
 * day-for-day over a shared fixture — that test is the guard, so keep it
 * passing rather than adjusting it.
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
