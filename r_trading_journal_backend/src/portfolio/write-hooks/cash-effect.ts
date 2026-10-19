import { Prisma } from '@prisma/client';

/**
 * Pure cash-effect calculations. Each function returns a signed Decimal in
 * the entity's *own* currency (no FX conversion — that happens at metric
 * read time). Positive = cash arrives at the relevant Balance row; negative
 * = cash leaves.
 *
 * These rules mirror the legacy `computeCashAndPnlAdjustment` in
 * `src/portfolio/calculators/portfolio-metrics.ts` but operate on a single
 * row at a time so write hooks can apply atomic deltas.
 */

const ZERO = new Prisma.Decimal(0);

export type TransactionLike = {
  type: string;
  quantity: Prisma.Decimal | null;
  price: Prisma.Decimal | null;
  fees: Prisma.Decimal;
  amount: Prisma.Decimal;
};

/**
 * Cash effect of a transaction on its position-currency Balance row.
 *   BUY:      -(quantity * price + fees)
 *   SELL:     +(quantity * price - fees)
 *   DIVIDEND: +amount
 *   OTHERS:   +amount
 *
 * BUY/SELL with missing quantity or price contribute 0 (defensive — the
 * DTO validators should already prevent this).
 */
export function transactionCashEffect(txn: TransactionLike): Prisma.Decimal {
  if (txn.type === 'BUY') {
    if (!txn.quantity || !txn.price) return ZERO;
    return txn.quantity.times(txn.price).plus(txn.fees).neg();
  }
  if (txn.type === 'SELL') {
    if (!txn.quantity || !txn.price) return ZERO;
    return txn.quantity.times(txn.price).minus(txn.fees);
  }
  if (txn.type === 'DIVIDEND' || txn.type === 'OTHERS') {
    return txn.amount;
  }
  return ZERO;
}

export type CashflowLike = {
  type: string;
  amount: Prisma.Decimal;
};

/**
 * Cash effect of a cashflow on the matching (portfolio, currency) Balance row.
 *   DEPOSIT / PROFIT:    +amount
 *   WITHDRAWAL / COST:   -amount
 */
export function cashflowEffect(cf: CashflowLike): Prisma.Decimal {
  if (cf.type === 'DEPOSIT' || cf.type === 'PROFIT') return cf.amount;
  if (cf.type === 'WITHDRAWAL' || cf.type === 'COST') return cf.amount.neg();
  return ZERO;
}

export type FXConversionLike = {
  fromCurrency: string;
  fromAmount: Prisma.Decimal;
  toCurrency: string;
  toAmount: Prisma.Decimal;
  transactionCostCurrency: string;
  transactionCost: Prisma.Decimal;
};

/**
 * Cash effect of an FX conversion on each affected currency's Balance row.
 * Returns a list of (currency, signed delta) pairs:
 *   - source currency: -fromAmount (and -transactionCost if cost is in source)
 *   - target currency: +toAmount
 *   - cost currency:   -transactionCost (only if cost currency is neither source nor target,
 *                                         otherwise it's already folded in above)
 *
 * Caller groups deltas per currency before writing — two FX rows in the same
 * currency (e.g. cost in source) collapse into one Balance update.
 */
export function fxConversionEffects(
  fx: FXConversionLike,
): Array<{ currency: string; delta: Prisma.Decimal }> {
  const deltas: Record<string, Prisma.Decimal> = {};
  const add = (currency: string, value: Prisma.Decimal) => {
    deltas[currency] = (deltas[currency] ?? ZERO).plus(value);
  };
  add(fx.fromCurrency, fx.fromAmount.neg());
  add(fx.toCurrency, fx.toAmount);
  if (!fx.transactionCost.isZero()) {
    add(fx.transactionCostCurrency, fx.transactionCost.neg());
  }
  return Object.entries(deltas).map(([currency, delta]) => ({
    currency,
    delta,
  }));
}
