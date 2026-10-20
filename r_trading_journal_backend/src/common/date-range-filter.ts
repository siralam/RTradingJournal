import { Prisma } from '@prisma/client';

/**
 * Build a Prisma `DateTimeFilter` for a **half-open** `[dateFrom, dateTo)` range
 * from two optional ISO-8601 UTC instants — the single source of truth for the
 * ADR-30 windowing the list endpoints share. Returns `undefined` when neither
 * bound is set, so callers spread it conditionally:
 *
 *   const range = buildDateRangeFilter(dateFrom, dateTo);
 *   const where = { ...(range ? { date: range } : {}) };
 *
 * Field-agnostic on purpose: the caller decides which column the range attaches
 * to (`date` for transactions / cashflows). The instants are compared directly:
 * the caller has already anchored them to the user's journal timezone (ADR-30) —
 * the web client for the list endpoints, the export service (from `YYYY-MM-DD`
 * days) for `GET /export/transactions`.
 *
 * Closed positions deliberately do NOT use this: that query filters a NULLABLE
 * column (`lastTransactionDate` with `{ not: null }`) and its realisedPnl sort
 * path needs the raw `Date` bounds for hand-written `Prisma.sql` — forcing them
 * through this helper would leak. An endpoint with different range semantics just
 * builds its own filter instead of calling this (no shared piece to decompose).
 */
export function buildDateRangeFilter(
  dateFrom?: string,
  dateTo?: string,
): Prisma.DateTimeFilter | undefined {
  if (!dateFrom && !dateTo) return undefined;
  const filter: Prisma.DateTimeFilter = {};
  if (dateFrom) filter.gte = new Date(dateFrom);
  if (dateTo) filter.lt = new Date(dateTo);
  return filter;
}
