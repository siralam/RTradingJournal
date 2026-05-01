import { Decimal, HUNDRED, ZERO } from './decimal';
import {
  CalcCashflow,
  CalcPosition,
  CalcTransaction,
  PortfolioMetrics,
} from './types';

const fxRateOf = (rates: Record<string, number>, currency: string): Decimal =>
  new Decimal(rates[currency] ?? 1);

export interface CashAndPnlAdjustment {
  cashBalance: Decimal;
  pnlAdjustment: Decimal;
}

/**
 * Walk cashflows + transactions to derive cash balance and the pnl adjustment (non-trade pnl).
 * All amounts are converted to the user's base currency via fxRates.
 *
 * Cashflow rules:
 *   - DEPOSIT / WITHDRAWAL: cash only (not pnl).
 *   - PROFIT: increases cash AND pnl.
 *   - COST: decreases cash AND pnl.
 *
 * Transaction rules (cash impact):
 *   - BUY: cash − (quantity × price + fees) × fx.
 *   - SELL: cash + (quantity × price − fees) × fx.
 *   - DIVIDEND: cash + amount × fx; AND counts toward pnl.
 *   - OTHERS: cash ± amount × fx; AND counts toward pnl.
 */
export function computeCashAndPnlAdjustment(
  transactions: CalcTransaction[],
  cashflows: CalcCashflow[],
  fxRates: Record<string, number>,
  tickerCurrencies: Record<string, string>,
): CashAndPnlAdjustment {
  let cashBalance = ZERO;
  let pnlAdjustment = ZERO;

  for (const cf of cashflows) {
    const amountInBase = cf.amount.times(fxRateOf(fxRates, cf.currency));
    if (cf.type === 'DEPOSIT') {
      cashBalance = cashBalance.plus(amountInBase);
    } else if (cf.type === 'WITHDRAWAL') {
      cashBalance = cashBalance.minus(amountInBase);
    } else if (cf.type === 'PROFIT') {
      cashBalance = cashBalance.plus(amountInBase);
      pnlAdjustment = pnlAdjustment.plus(amountInBase);
    } else if (cf.type === 'COST') {
      cashBalance = cashBalance.minus(amountInBase);
      pnlAdjustment = pnlAdjustment.minus(amountInBase);
    }
  }

  for (const txn of transactions) {
    const txnCurrency = tickerCurrencies[txn.ticker] || 'USD';
    const fxRate = fxRateOf(fxRates, txnCurrency);

    if (txn.type === 'DIVIDEND') {
      const adj = txn.amount.times(fxRate);
      cashBalance = cashBalance.plus(adj);
      pnlAdjustment = pnlAdjustment.plus(adj);
    } else if (txn.type === 'OTHERS') {
      const adj = txn.amount.times(fxRate);
      cashBalance = cashBalance.plus(adj);
      pnlAdjustment = pnlAdjustment.plus(adj);
    } else if (txn.type === 'BUY' && txn.quantity && txn.price) {
      const cost = txn.quantity.times(txn.price).plus(txn.fees).times(fxRate);
      cashBalance = cashBalance.minus(cost);
    } else if (txn.type === 'SELL' && txn.quantity && txn.price) {
      const proceeds = txn.quantity
        .times(txn.price)
        .minus(txn.fees)
        .times(fxRate);
      cashBalance = cashBalance.plus(proceeds);
    }
  }

  return { cashBalance, pnlAdjustment };
}

/**
 * Market exposure = sum of open positions' market value converted to base currency.
 */
export function computeMarketExposure(positions: CalcPosition[]): Decimal {
  return positions
    .filter((p) => p.isOpen)
    .reduce((sum, p) => sum.plus(p.marketValueInBase), ZERO);
}

/**
 * totalPnl = Σ (position.totalPnl × fxRate) + pnlAdjustment.
 */
export function computePortfolioTotalPnl(
  positions: CalcPosition[],
  fxRates: Record<string, number>,
  pnlAdjustment: Decimal,
): Decimal {
  return positions
    .reduce(
      (sum, p) => sum.plus(p.totalPnl.times(fxRateOf(fxRates, p.currency))),
      ZERO,
    )
    .plus(pnlAdjustment);
}

/**
 * TWRR (simplified): (nav − totalInvested) / totalInvested × 100.
 * totalInvested = Σ deposits − Σ withdrawals (all in base currency via fx).
 * Returns 0 when totalInvested is zero.
 */
export function computeTWRR(
  cashflows: CalcCashflow[],
  currentNav: Decimal,
  fxRates: Record<string, number>,
): Decimal {
  const deposits = cashflows
    .filter((cf) => cf.type === 'DEPOSIT')
    .reduce(
      (sum, cf) => sum.plus(cf.amount.times(fxRateOf(fxRates, cf.currency))),
      ZERO,
    );
  const withdrawals = cashflows
    .filter((cf) => cf.type === 'WITHDRAWAL')
    .reduce(
      (sum, cf) => sum.plus(cf.amount.times(fxRateOf(fxRates, cf.currency))),
      ZERO,
    );
  const totalInvested = deposits.minus(withdrawals);
  if (totalInvested.isZero()) return ZERO;
  return currentNav.minus(totalInvested).div(totalInvested).times(HUNDRED);
}

/**
 * Orchestrator: composes cash/pnl, market exposure, NAV, totalPnl, and TWRR.
 */
export function calculatePortfolioMetrics(
  transactions: CalcTransaction[],
  cashflows: CalcCashflow[],
  positions: CalcPosition[],
  fxRates: Record<string, number> = {},
  tickerCurrencies: Record<string, string> = {},
): PortfolioMetrics {
  const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
    transactions,
    cashflows,
    fxRates,
    tickerCurrencies,
  );
  const marketExposure = computeMarketExposure(positions);
  const nav = cashBalance.plus(marketExposure);
  const totalPnl = computePortfolioTotalPnl(positions, fxRates, pnlAdjustment);
  const twrr = computeTWRR(cashflows, nav, fxRates);
  return { nav, totalPnl, twrr, marketExposure, cashBalance };
}
