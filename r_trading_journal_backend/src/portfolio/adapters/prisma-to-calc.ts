import { Transaction, CorporateAction } from '@prisma/client';
import { CalcTransaction, CalcSplit, CalcEvent } from '../calculators/types';

/**
 * Adapter from a Prisma `Transaction` row into the framework-free
 * `CalcTransaction` shape consumed by `pnl-calculator`. The calculator
 * layer intentionally has no `@prisma/client` dependency so the math is
 * easy to unit-test; this adapter is the boundary.
 *
 * Sole consumer today: `position-hooks.recomputePositionDenormalized`.
 */
export function toCalcTransaction(t: Transaction): CalcTransaction {
  return {
    id: t.id,
    type: t.type,
    ticker: t.ticker,
    assetType: t.assetType,
    date: t.date.toISOString(),
    quantity: t.quantity,
    price: t.price,
    fees: t.fees,
    amount: t.amount,
    createdAt: t.createdAt.toISOString(),
  };
}

/** Adapter from a Prisma `CorporateAction` (SPLIT) row into `CalcSplit`. */
export function toCalcSplit(ca: CorporateAction): CalcSplit {
  return {
    type: 'SPLIT',
    ticker: ca.ticker,
    date: ca.exDate.toISOString(),
    ratio: ca.ratio,
  };
}

/**
 * Merge transactions and splits into one chronological replay stream
 * (design §6.2). Ordering: by event date ascending; on the **same calendar
 * day** a SPLIT is applied *before* transactions (a trade on the ex-date is
 * already at the post-split price, so prior holdings must be split first);
 * transactions keep their `createdAt` tiebreak among themselves.
 */
export function mergeEvents(
  txns: CalcTransaction[],
  splits: CalcSplit[],
): CalcEvent[] {
  const events: CalcEvent[] = [...txns, ...splits];
  return events.sort((a, b) => {
    const da = a.date;
    const db = b.date;
    if (da !== db) return da < db ? -1 : 1;
    const ra = a.type === 'SPLIT' ? 0 : 1;
    const rb = b.type === 'SPLIT' ? 0 : 1;
    if (ra !== rb) return ra - rb;
    // Two same-day splits: order is irrelevant — splits only multiply the
    // running quantity and multiplication commutes, so any order yields the
    // same accumulator (§6.1 leaves cost/realised untouched).
    if (a.type === 'SPLIT' || b.type === 'SPLIT') return 0;
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  });
}
