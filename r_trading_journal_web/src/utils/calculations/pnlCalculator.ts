import { Decimal, ZERO } from '../decimal';
import { Transaction } from '../../types';

export interface PositionAccumulator {
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  quantity: Decimal;
  totalCost: Decimal;
  realisedPnl: Decimal;
  // Price of the first BUY/SELL transaction that opened this ticker. Frozen
  // after first set — re-opening a flat position does not reset it.
  initialEntry: Decimal | null;
}

export interface PnlResult {
  marketValue: Decimal;
  avgEntry: Decimal;
  unrealisedPnl: Decimal;
  totalPnl: Decimal;
  isOpen: boolean;
}

export function emptyAccumulator(
  ticker: string,
  assetType: 'STOCK' | 'CRYPTO',
): PositionAccumulator {
  return {
    ticker,
    assetType,
    quantity: ZERO,
    totalCost: ZERO,
    realisedPnl: ZERO,
    initialEntry: null,
  };
}

/**
 * Apply a single BUY or SELL to the accumulator, returning a new accumulator.
 *
 * Signed-quantity model:
 *   quantity > 0 → long; quantity < 0 → short; quantity = 0 → flat.
 *   totalCost carries the same sign as quantity, so avgEntry = totalCost / quantity
 *   stays a positive per-share price for both longs and shorts.
 *
 * Behaviour (always mutates the same position aggregate — never spawns a new one):
 *   - BUY when flat or long, or SELL when flat or short → grows |quantity|, no realised P&L.
 *   - SELL when long, or BUY when short → shrinks |quantity|, realises P&L on the closed
 *     portion against the running weighted-average cost.
 *   - A transaction that crosses zero (e.g. long 10, SELL 15) is split internally: realise
 *     P&L on the 10 closed against the old avg cost, then the remaining 5 sets the new avg
 *     cost at the txn price. Fees are prorated by quantity across the two parts. The
 *     position itself is unchanged — same row, same metadata, just a flipped sign.
 *
 * Non-BUY/SELL transactions and malformed rows are returned unchanged.
 * Caller is responsible for providing transactions in chronological order; same-day
 * order matters for realised P&L (weighted-average basis is path-dependent on closes),
 * but quantity is order-independent.
 */
export function applyTransactionToPnl(
  acc: PositionAccumulator,
  txn: Transaction,
): PositionAccumulator {
  if (!txn.quantity || !txn.price) return acc;
  if (txn.type !== 'BUY' && txn.type !== 'SELL') return acc;

  const q = txn.quantity;
  const price = txn.price;
  const fees = txn.fees;
  const signedQty = txn.type === 'BUY' ? q : q.negated();

  // Capture the price of the very first opening transaction for this ticker.
  if (!acc.initialEntry) {
    acc = { ...acc, initialEntry: price };
  }

  const flat = acc.quantity.isZero();
  const sameDirection =
    !flat && acc.quantity.isNegative() === signedQty.isNegative();

  if (flat || sameDirection) {
    return openPart(acc, signedQty, q, price, fees);
  }

  // Opposite direction: closing, possibly flipping through zero.
  const absExisting = acc.quantity.abs();
  if (q.lte(absExisting)) {
    return closePart(acc, signedQty, q, price, fees);
  }

  // Flip: first close the existing position, then open the remainder.
  const closeQty = absExisting;
  const openQty = q.minus(closeQty);
  const closeSigned = acc.quantity.negated();
  const openSigned = signedQty.minus(closeSigned);
  const closeFees = fees.times(closeQty).div(q);
  const openFees = fees.minus(closeFees);

  const afterClose = closePart(acc, closeSigned, closeQty, price, closeFees);
  return openPart(afterClose, openSigned, openQty, price, openFees);
}

function openPart(
  acc: PositionAccumulator,
  signedQty: Decimal,
  q: Decimal,
  price: Decimal,
  fees: Decimal,
): PositionAccumulator {
  // Long add: cost = q*price + fees (fees raise effective entry).
  // Short add: cost = -(q*price - fees) (proceeds banked, fees reduce them).
  const grossCost = q.times(price);
  const costDelta = signedQty.isNegative()
    ? grossCost.minus(fees).negated()
    : grossCost.plus(fees);
  return {
    ...acc,
    quantity: acc.quantity.plus(signedQty),
    totalCost: acc.totalCost.plus(costDelta),
  };
}

function closePart(
  acc: PositionAccumulator,
  signedQty: Decimal,
  q: Decimal,
  price: Decimal,
  fees: Decimal,
): PositionAccumulator {
  // signedQty is opposite sign to acc.quantity; |signedQty| = q <= |acc.quantity|.
  const fraction = q.div(acc.quantity.abs());
  const costBasisRemoved = acc.totalCost.times(fraction);
  // Cash flow from this close: SELL closing long is +proceeds; BUY closing short is -outlay.
  const cashFromTxn = signedQty.isNegative()
    ? q.times(price).minus(fees)
    : q.times(price).plus(fees).negated();
  const realisedDelta = cashFromTxn.minus(costBasisRemoved);
  return {
    ...acc,
    quantity: acc.quantity.plus(signedQty),
    totalCost: acc.totalCost.minus(costBasisRemoved),
    realisedPnl: acc.realisedPnl.plus(realisedDelta),
  };
}

/**
 * Derive display-facing pnl metrics from an accumulator + current price.
 * currentPrice=null means "no live price available" — market value/unrealised fall to 0.
 */
export function derivePnl(
  acc: PositionAccumulator,
  currentPrice: Decimal | null,
): PnlResult {
  const priceForMath = currentPrice ?? ZERO;
  const isOpen = !acc.quantity.isZero();
  const marketValue = acc.quantity.times(priceForMath);
  const avgEntry = isOpen ? acc.totalCost.div(acc.quantity) : ZERO;
  const unrealisedPnl = isOpen ? marketValue.minus(acc.totalCost) : ZERO;
  const totalPnl = unrealisedPnl.plus(acc.realisedPnl);
  return { marketValue, avgEntry, unrealisedPnl, totalPnl, isOpen };
}
