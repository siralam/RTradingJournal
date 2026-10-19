/**
 * When a provisional close stops being "late" and becomes "a problem".
 *
 * Kept in its own file because it has two readers in two modules — the
 * sweep's log alarm (`ProvisionalCloseService`) and the admin console's "Data
 * health" list (`AdminDataHealthService`) — and the log and the screen must
 * never disagree about which rows count (ADR-76).
 */

import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a provisional row may wait for the provider's real close.
 *
 * Seven days is well past a long weekend plus a holiday. A row still waiting
 * after that is not late any more: the provider is not going to publish that
 * bar, and the symbol probably has an issue worth a look.
 */
export const UNRECONCILED_PROVISIONAL_DAYS = 7;

/**
 * The first day that is NOT yet a problem, as `YYYY-MM-DD` (UTC). A row counts
 * when its `date` is strictly before this.
 *
 * A string on purpose, bound as `::date` in SQL: binding a JS `Date` sends a
 * `timestamptz`, which `::date` resolves in the SESSION time zone — an
 * off-by-one against convention 12's universal-UTC rule if the DB session is
 * ever not UTC.
 */
export function unreconciledCutoffDay(now: Date): string {
  return new Date(now.getTime() - UNRECONCILED_PROVISIONAL_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * The whole rule as a SQL `WHERE` fragment for `stock_price_history` (no table
 * alias). Both readers embed THIS, not their own copy of the comparison, so a
 * change such as `<` → `<=` cannot make the log and the screen disagree.
 */
export function unreconciledProvisionalWhere(now: Date): Prisma.Sql {
  return Prisma.sql`"isProvisional" = true AND "date" < ${unreconciledCutoffDay(now)}::date`;
}
