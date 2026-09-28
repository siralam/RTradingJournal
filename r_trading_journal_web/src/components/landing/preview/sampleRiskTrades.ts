import type { QueryKey } from '@tanstack/react-query';
import { queryKeys } from '../../../hooks/queryKeys';
import type {
  ClosedPosition,
  OpenPosition,
  PositionRecord,
  UserSettings,
} from '../../../types';
import { computeRValue, toBaseCurrency } from '../../../utils/calculations';
import { Decimal, ZERO } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { LAST_CLOSE, SAMPLE_CURRENCY, sampleMetrics } from './sampleDashboard';
import { sameKey } from './sampleQueryClient';

/**
 * Made-up trades for the front page's "Measure every trade in R" preview.
 * Nothing here is a real account. The portfolio is the same one as the hero
 * dashboard (NAV about 512k USD), with 1R = 1% of NAV.
 *
 * The three trades are picked to tell the R story: very different sizes,
 * assets and currencies, all read on one scale.
 */

export const SAMPLE_R_PERCENTAGE = new Decimal('1');
export const SAMPLE_NAV = sampleMetrics().nav;
export const SAMPLE_R_VALUE = computeRValue(SAMPLE_NAV, SAMPLE_R_PERCENTAGE);

/**
 * Base-currency (USD) value of one unit of each currency. The currencies
 * preview uses this too, so every picture converts at the same rates.
 */
export const SAMPLE_FX_RATES: Record<string, number> = {
  JPY: 0.0067,
  HKD: 0.128,
  EUR: 1.08,
};

/** An ISO time `daysAgo` days before today, during US market hours. */
const daysAgo = (days: number) =>
  `${shiftDay(todayUtcDay(), -days)}T14:30:00.000Z`;

/** `amount` in the base currency. A sample currency with no rate is a bug. */
function inBase(amount: Decimal, currency: string): Decimal {
  const base = toBaseCurrency(
    amount,
    currency,
    SAMPLE_CURRENCY,
    SAMPLE_FX_RATES,
  );
  if (base === null) {
    throw new Error(`No sample FX rate for ${currency}`);
  }
  return base;
}

/** The fields every sample position shares. */
function baseRecord(
  fields: Pick<
    PositionRecord,
    'id' | 'ticker' | 'assetType' | 'currency' | 'entryDate'
  > &
    Partial<PositionRecord>,
): PositionRecord {
  return {
    portfolioId: 'sample',
    exchange: '',
    exitDate: null,
    initialStopLoss: null,
    currentStopLoss: null,
    tags: [],
    remarks: null,
    cryptoAssetId: null,
    exchangeId: null,
    canonicalSymbol: null,
    customName: null,
    manualPrice: null,
    manualPriceUpdatedAt: null,
    benchmark: null,
    targetNavPercent: null,
    createdAt: fields.entryDate,
    ...fields,
  };
}

/**
 * An open trade, with its numbers worked out the way the server does
 * (`r-calculator.ts`), so the R values agree with the prices shown. The
 * currencies preview builds its positions with it too.
 */
export function openPosition(
  record: Parameters<typeof baseRecord>[0],
  trade: {
    assetName: string | null;
    quantity: Decimal;
    entry: Decimal;
    /** `null`: no stop, so R does not apply (the server gives no R). */
    initialStop: Decimal | null;
    currentStop: Decimal | null;
    price: Decimal;
    change: Decimal | null;
    changePercent: Decimal;
    lastTransactionDaysAgo: number;
    benchmarkAtEntry: Decimal | null;
    benchmarkNow: Decimal | null;
  },
): OpenPosition {
  const { quantity, entry, initialStop, currentStop, price } = trade;
  const cost = entry.times(quantity);
  const value = price.times(quantity);
  const valueInBase = inBase(value, record.currency);
  const pnl = value.minus(cost);
  // Money lost if each stop is hit, in the base currency (1R is in it too).
  const riskAtInitialStop =
    initialStop &&
    inBase(entry.minus(initialStop).times(quantity), record.currency);
  const riskAtCurrentStop =
    currentStop &&
    inBase(price.minus(currentStop).times(quantity), record.currency);
  return {
    ...baseRecord({
      ...record,
      initialStopLoss: initialStop,
      currentStopLoss: currentStop,
    }),
    assetName: trade.assetName,
    quantity,
    initialEntry: entry,
    avgEntry: entry,
    currentPrice: price,
    change: trade.change,
    changePercent: trade.changePercent,
    marketValue: value,
    marketValueInBase: valueInBase,
    totalPnl: pnl,
    unrealisedPnl: pnl,
    // Nothing sold yet: a real zero.
    realisedPnl: ZERO,
    lifetimeCostBasis: cost,
    percentOfNav: valueInBase.div(SAMPLE_NAV).times(100),
    riskInR: riskAtCurrentStop?.div(SAMPLE_R_VALUE) ?? null,
    positionSizeInR: riskAtInitialStop?.div(SAMPLE_R_VALUE) ?? null,
    isOpen: true,
    lastTransactionDate: daysAgo(trade.lastTransactionDaysAgo),
    benchmarkPriceAtEntry: trade.benchmarkAtEntry,
    benchmarkPriceAtWindowEnd: trade.benchmarkNow,
  };
}

/** NVDA: its first stop risks exactly 1R. */
export function sampleNvdaPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-nvda',
      ticker: 'NVDA',
      assetType: 'STOCK',
      currency: 'USD',
      entryDate: daysAgo(96),
      canonicalSymbol: 'NVDA',
      benchmark: 'QQQ',
    },
    {
      assetName: 'NVIDIA Corp',
      quantity: new Decimal('480'),
      entry: new Decimal('118.40'),
      initialStop: new Decimal('107.70'),
      currentStop: new Decimal('131.00'),
      price: new Decimal('142.65'),
      change: new Decimal('2.58'),
      changePercent: new Decimal('0.0184'),
      lastTransactionDaysAgo: 41,
      benchmarkAtEntry: new Decimal('468.20'),
      // The same latest QQQ close as the hero chart.
      benchmarkNow: LAST_CLOSE.QQQ,
    },
  );
}

/** BTC: a slightly bigger bet, 1.2R. */
export function sampleBtcPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-btc',
      ticker: 'BTC',
      assetType: 'CRYPTO',
      currency: 'USD',
      entryDate: daysAgo(212),
    },
    {
      assetName: 'Bitcoin',
      quantity: new Decimal('0.65'),
      entry: new Decimal('61250'),
      initialStop: new Decimal('51800'),
      currentStop: new Decimal('76000'),
      price: new Decimal('84900'),
      // The crypto price feed gives no money change, only a percentage.
      change: null,
      changePercent: new Decimal('0.0231'),
      lastTransactionDaysAgo: 131,
      benchmarkAtEntry: null,
      benchmarkNow: null,
    },
  );
}

/** Toyota, in yen: a loser stopped out at about −1R, as planned. */
export function sampleToyotaPosition(): ClosedPosition {
  const quantity = new Decimal('3000');
  const entryPrice = new Decimal('2915');
  const exitPrice = new Decimal('2660');
  const lastTransactionDate = daysAgo(52);
  return {
    ...baseRecord({
      id: 'sample-toyota',
      ticker: '7203.T',
      assetType: 'STOCK',
      currency: 'JPY',
      entryDate: daysAgo(74),
      exitDate: lastTransactionDate,
    }),
    assetName: 'Toyota Motor Corp',
    lastTransactionDate,
    realisedPnl: exitPrice.minus(entryPrice).times(quantity),
    avgEntryPrice: entryPrice,
    avgExitPrice: exitPrice,
    openedQuantity: quantity,
  };
}

/** The account settings the cards read (only the time zone, for dates). */
const SAMPLE_SETTINGS: UserSettings = {
  currency: SAMPLE_CURRENCY,
  rPercentage: SAMPLE_R_PERCENTAGE,
  reachedAiUsageCap: false,
  isAdmin: false,
  attachmentsEnabled: false,
  preferredLanguage: null,
  theme: null,
  timezone: 'UTC',
  displayName: '',
};

/** The sample answer for a query the R preview's components make. */
export function sampleRiskAnswer(key: QueryKey): unknown {
  if (sameKey(key, queryKeys.userSettings.all)) return SAMPLE_SETTINGS;
  return undefined;
}
