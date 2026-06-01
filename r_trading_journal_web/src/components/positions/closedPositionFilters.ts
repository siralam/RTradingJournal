import type { DateRangeValue } from '../ds';
import type { ClosedPosition } from '../../types';
import {
  closedReturnPercentFraction,
  holdingDays,
  toBaseCurrency,
} from '../../utils/calculations';
import type {
  ClosedPositionSortBy,
  ClosedPositionSortDir,
} from './ClosedPositionTable';

export type ClosedDateRange = DateRangeValue;
export type ClosedFilterMode = 'all' | 'wins' | 'losses';

/**
 * Start Date for a preset window, anchored to `now`. Null = unbounded.
 *
 * YTD uses the UTC year boundary so it agrees with the UTC calendar-date basis
 * the custom range and the close dates use (convention 12: historical date math
 * is universally UTC). The rolling 7D/30D/1Y windows are instant-based, so their
 * boundary is the same instant regardless of timezone.
 */
function presetStart(preset: DateRangeValue['preset'], now: Date): Date | null {
  switch (preset) {
    case 'ytd':
      return new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    case '7d': {
      const d = new Date(now);
      d.setDate(d.getDate() - 7);
      return d;
    }
    case '30d': {
      const d = new Date(now);
      d.setDate(d.getDate() - 30);
      return d;
    }
    case '1y': {
      const d = new Date(now);
      d.setFullYear(d.getFullYear() - 1);
      return d;
    }
    default:
      return null; // 'all' | 'custom'
  }
}

/**
 * Whether a closed position's close date falls within the selected date range.
 *
 * `closeDate` is the position's `lastTransactionDate` (ISO) — null when it never
 * closed on a dated transaction, in which case it only matches the 'all' window
 * (a row with no date can't be placed in a bounded window).
 *
 * Custom compares the calendar date (yyyy-mm-dd, string-lexicographic, which is
 * correct for ISO dates); presets compare against a window anchored at `now`.
 */
export function closedDateInRange(
  closeDate: string | null,
  range: ClosedDateRange,
  now: Date,
): boolean {
  if (range.preset === 'all') return true;
  if (!closeDate) return false;
  if (range.preset === 'custom') {
    const day = closeDate.slice(0, 10);
    if (range.custom.from && day < range.custom.from) return false;
    if (range.custom.to && day > range.custom.to) return false;
    return true;
  }
  const start = presetStart(range.preset, now);
  return start === null
    ? true
    : new Date(closeDate).getTime() >= start.getTime();
}

/** Ticker / asset-type / remarks / tag-name substring match (query is lowercased). */
export function matchesClosedSearch(
  p: ClosedPosition,
  query: string,
  tagNameById: Record<string, string>,
): boolean {
  if (p.ticker.toLowerCase().includes(query)) return true;
  if (p.assetType.toLowerCase().includes(query)) return true;
  if ((p.remarks ?? '').toLowerCase().includes(query)) return true;
  return p.tags.some((id) =>
    (tagNameById[id] ?? '').toLowerCase().includes(query),
  );
}

export interface ClosedFilterParams {
  /** Already trimmed + lowercased; empty string skips the search filter. */
  search: string;
  filter: ClosedFilterMode;
  range: ClosedDateRange;
  now: Date;
  tagNameById: Record<string, string>;
}

export function filterClosedPositions(
  list: ClosedPosition[],
  { search, filter, range, now, tagNameById }: ClosedFilterParams,
): ClosedPosition[] {
  return list.filter((p) => {
    if (search && !matchesClosedSearch(p, search, tagNameById)) return false;
    if (filter === 'wins' && !p.realisedPnl.gt(0)) return false;
    if (filter === 'losses' && !p.realisedPnl.lt(0)) return false;
    if (!closedDateInRange(p.lastTransactionDate, range, now)) return false;
    return true;
  });
}

// Default order / tiebreak: most recently closed first, then newest created.
function defaultClosedCompare(a: ClosedPosition, b: ClosedPosition): number {
  const at = a.lastTransactionDate
    ? new Date(a.lastTransactionDate).getTime()
    : 0;
  const bt = b.lastTransactionDate
    ? new Date(b.lastTransactionDate).getTime()
    : 0;
  if (bt !== at) return bt - at;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

export interface ClosedSortParams {
  sortBy: ClosedPositionSortBy;
  sortDir: ClosedPositionSortDir;
  baseCurrency: string;
  fxRates: Record<string, number> | null;
}

/**
 * Stable client-side sort. A null sort value (e.g. Return % with no cost basis,
 * or exit date on a row that never closed on a dated txn) ALWAYS sorts last,
 * regardless of direction; ties fall back to `defaultClosedCompare`.
 */
export function sortClosedPositions(
  list: ClosedPosition[],
  { sortBy, sortDir, baseCurrency, fxRates }: ClosedSortParams,
): ClosedPosition[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  const valueOf = (p: ClosedPosition): number | null => {
    switch (sortBy) {
      case 'entryDate':
        return new Date(p.entryDate).getTime();
      case 'exitDate':
        return p.lastTransactionDate
          ? new Date(p.lastTransactionDate).getTime()
          : null;
      case 'days':
        return holdingDays(p);
      case 'realisedPnl': {
        const base = toBaseCurrency(
          p.realisedPnl,
          p.currency,
          baseCurrency,
          fxRates,
        );
        return (base ?? p.realisedPnl).toNumber();
      }
      case 'returnPercent': {
        const r = closedReturnPercentFraction(p);
        return r === null ? null : r.toNumber();
      }
    }
  };
  return [...list].sort((a, b) => {
    const av = valueOf(a);
    const bv = valueOf(b);
    if (av === null && bv === null) return defaultClosedCompare(a, b);
    if (av === null) return 1;
    if (bv === null) return -1;
    const cmp = (av - bv) * dir;
    if (cmp !== 0) return cmp;
    return defaultClosedCompare(a, b);
  });
}
