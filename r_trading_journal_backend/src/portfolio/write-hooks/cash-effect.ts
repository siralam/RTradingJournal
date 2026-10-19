import { Decimal } from '../../common/decimal';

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

const ZERO = new Decimal(0);

export type TransactionLike = {
  type: string;
  quantity: Decimal | null;
  price: Decimal | null;
  fees: Decimal;
  amount: Decimal;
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
export function transactionCashEffect(txn: TransactionLike): Decimal {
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
  amount: Decimal;
};

/**
 * Cash effect of a cashflow on the matching (portfolio, currency) Balance row.
 *   DEPOSIT / PROFIT:    +amount
 *   WITHDRAWAL / COST:   -amount
 */
export function cashflowEffect(cf: CashflowLike): Decimal {
  if (cf.type === 'DEPOSIT' || cf.type === 'PROFIT') return cf.amount;
  if (cf.type === 'WITHDRAWAL' || cf.type === 'COST') return cf.amount.neg();
  return ZERO;
}

export type FXConversionLike = {
  fromCurrency: string;
  fromAmount: Decimal;
  toCurrency: string;
  toAmount: Decimal;
  transactionCostCurrency: string;
  transactionCost: Decimal;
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
): Array<{ currency: string; delta: Decimal }> {
  const deltas: Record<string, Decimal> = {};
  const add = (currency: string, value: Decimal) => {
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
