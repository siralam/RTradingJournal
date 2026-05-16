import { Decimal } from './decimal';

/**
 * Calculator-internal types. Decoupled from Prisma models so the pure
 * calculator layer has no Nest / Prisma runtime dependency beyond Decimal.
 *
 * Adapter code (PortfolioService) is responsible for shaping rows from
 * Prisma into these types.
 */

export type AssetType = 'STOCK' | 'CRYPTO';

export type TransactionType = 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';

export interface CalcTransaction {
  id: string;
  type: TransactionType;
  ticker: string;
  assetType: AssetType;
  /** ISO 8601 string. */
  date: string;
  quantity: Decimal | null;
  price: Decimal | null;
  fees: Decimal;
  amount: Decimal;
  /** ISO 8601 string used as same-datetime tiebreaker. */
  createdAt: string;
}

/**
 * Fully-enriched open-position view returned by
 * `PortfolioService.getOpenPositions`. Mapped to `OpenPositionResponseDto`
 * by `toEnrichedPositionDto`.
 */
export interface CalcPosition {
  id: string;
  ticker: string;
  assetType: AssetType;
  exchange: string;
  currency: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: Decimal | null;
  currentStopLoss: Decimal | null;
  remarks: string | null;
  cryptoAssetId: string | null;
  exchangeId: string | null;
  canonicalSymbol: string | null;
  createdAt: string;
  tags: string[];

  quantity: Decimal;
  initialEntry: Decimal | null;
  avgEntry: Decimal;
  currentPrice: Decimal | null;
  marketValue: Decimal;
  marketValueInBase: Decimal;
  totalPnl: Decimal;
  unrealisedPnl: Decimal;
  realisedPnl: Decimal;
  percentOfNav: Decimal;
  riskInR: Decimal | null;
  positionSizeInR: Decimal | null;
  isOpen: boolean;
}

export interface PortfolioMetrics {
  nav: Decimal;
  totalPnl: Decimal;
  xirr: Decimal;
  projectedAnnualReturn: Decimal;
  marketExposure: Decimal;
  cashBalance: Decimal;
}
