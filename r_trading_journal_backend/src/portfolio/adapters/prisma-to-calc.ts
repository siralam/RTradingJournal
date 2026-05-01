import { Cashflow, Position, Transaction } from '@prisma/client';
import {
  AssetType,
  CalcCashflow,
  CalcPositionMetadata,
  CalcTransaction,
  CashflowType,
  TransactionType,
} from '../calculators/types';

/**
 * Adapters from Prisma row types into the framework-free calculator types.
 *
 * The calculator layer (`src/portfolio/calculators/`) intentionally has no
 * `@prisma/client` dependency so the math is easy to unit-test and reason
 * about. These functions are the boundary: any service that wants to feed
 * Prisma rows into the calculators should funnel through here.
 *
 * Future expected consumers: dashboard aggregation, per-position P&L history,
 * portfolio-history snapshots.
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

export function toCalcCashflow(c: Cashflow): CalcCashflow {
  return {
    id: c.id,
    type: c.type as CashflowType,
    date: c.date.toISOString(),
    currency: c.currency,
    amount: c.amount,
  };
}

export function toCalcPositionMetadata(p: Position): CalcPositionMetadata {
  return {
    id: p.id,
    initialStopLoss: p.initialStopLoss,
    currentStopLoss: p.currentStopLoss,
    exchange: p.exchange,
    currency: p.currency,
    entryDate: p.entryDate.toISOString(),
    exitDate: p.exitDate ? p.exitDate.toISOString() : null,
    remarks: p.remarks,
    coinGeckoId: p.coinGeckoId,
    exchangeId: p.exchangeId,
    canonicalSymbol: p.canonicalSymbol,
    createdAt: p.createdAt.toISOString(),
  };
}

/**
 * Build the input list for `MarketDataService.getBatchPrices`. Drives from
 * positions (authoritative for `coinGeckoId`), then supplements with any
 * txn-only tickers not yet recorded as positions.
 */
export function collectTickerEntries(
  positions: Position[],
  transactions: Transaction[],
): Array<{ ticker: string; assetType: AssetType; coinGeckoId?: string }> {
  const seen = new Set<string>();
  const out: Array<{
    ticker: string;
    assetType: AssetType;
    coinGeckoId?: string;
  }> = [];

  for (const p of positions) {
    if (seen.has(p.ticker)) continue;
    seen.add(p.ticker);
    const entry: {
      ticker: string;
      assetType: AssetType;
      coinGeckoId?: string;
    } = {
      ticker: p.ticker,
      assetType: p.assetType as AssetType,
    };
    if (p.coinGeckoId) entry.coinGeckoId = p.coinGeckoId;
    out.push(entry);
  }
  for (const t of transactions) {
    if (!t.ticker || seen.has(t.ticker)) continue;
    seen.add(t.ticker);
    out.push({ ticker: t.ticker, assetType: t.assetType as AssetType });
  }
  return out;
}
