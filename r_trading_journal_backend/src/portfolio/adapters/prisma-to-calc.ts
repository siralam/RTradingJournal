import { Transaction } from '@prisma/client';
import {
  AssetType,
  CalcTransaction,
  TransactionType,
} from '../calculators/types';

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
    type: t.type as TransactionType,
    ticker: t.ticker,
    assetType: t.assetType as AssetType,
    date: t.date.toISOString(),
    quantity: t.quantity,
    price: t.price,
    fees: t.fees,
    amount: t.amount,
    createdAt: t.createdAt.toISOString(),
  };
}
