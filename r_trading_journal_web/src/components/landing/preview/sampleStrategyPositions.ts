import type { OpenPosition } from '../../../types';
import { Decimal } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { LAST_CLOSE } from './sampleDashboard';
import { openPosition, sampleNvdaPosition } from './sampleRiskTrades';

/**
 * Made-up open positions for the front page's "One ticker, many
 * strategies" preview: three NVDA positions, each kept for a different
 * strategy and marked with its own tag. Nothing here is a real account.
 * It is the same portfolio as the other pictures (NAV about 512k USD).
 */

/**
 * The strategy tags. Their names are translated, so the preview reads
 * them from `nameKey`. The colours are from the app's tag colour choices.
 */
export const SAMPLE_STRATEGY_TAGS = [
  {
    id: 'sample-tag-strong-hold',
    nameKey: 'landing.sampleTagStrongHold',
    color: '#16a34a',
  },
  {
    id: 'sample-tag-trend',
    nameKey: 'landing.sampleTagTrend',
    color: '#2563eb',
  },
  {
    id: 'sample-tag-swing',
    nameKey: 'landing.sampleTagSwing',
    color: '#f59e0b',
  },
] as const;

const [STRONG_HOLD, TREND, SWING] = SAMPLE_STRATEGY_TAGS.map((tag) => tag.id);

/** An ISO time `daysAgo` days before today, during US market hours. */
const daysAgo = (days: number) =>
  `${shiftDay(todayUtcDay(), -days)}T14:30:00.000Z`;

/**
 * The same NVDA quote on every row (one ticker, one price), taken from the
 * R preview's NVDA position so the pictures agree.
 */
function nvdaQuote() {
  const nvda = sampleNvdaPosition();
  return {
    assetName: nvda.assetName,
    price: nvda.currentPrice!,
    change: nvda.change,
    changePercent: nvda.changePercent!,
  };
}

/**
 * Bought years ago to hold, with no stop: R does not apply to it, so its
 * size in R is a gap. The two older positions start on fixed dates (a
 * strong hold from 2023, a trend trade from 2025); their last trades are
 * counted back from today, so they always come after the start.
 */
function sampleStrongHoldPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-nvda-strong-hold',
      ticker: 'NVDA',
      assetType: 'STOCK',
      currency: 'USD',
      entryDate: '2023-11-20T14:30:00.000Z',
      canonicalSymbol: 'NVDA',
      benchmark: 'QQQ',
      tags: [STRONG_HOLD],
    },
    {
      ...nvdaQuote(),
      quantity: new Decimal('300'),
      entry: new Decimal('48.20'),
      initialStop: null,
      currentStop: null,
      lastTransactionDaysAgo: 410,
      benchmarkAtEntry: new Decimal('318.40'),
      benchmarkNow: LAST_CLOSE.QQQ,
    },
  );
}

/** A trend trade from 2025, sized at 2R, its stop raised as it rose. */
function sampleTrendPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-nvda-trend',
      ticker: 'NVDA',
      assetType: 'STOCK',
      currency: 'USD',
      entryDate: '2025-06-16T14:30:00.000Z',
      canonicalSymbol: 'NVDA',
      benchmark: 'QQQ',
      tags: [TREND],
    },
    {
      ...nvdaQuote(),
      quantity: new Decimal('520'),
      entry: new Decimal('98.60'),
      initialStop: new Decimal('78.90'),
      currentStop: new Decimal('124'),
      lastTransactionDaysAgo: 150,
      benchmarkAtEntry: new Decimal('398.60'),
      benchmarkNow: LAST_CLOSE.QQQ,
    },
  );
}

/** Bought days ago, sized at 1R, its stop already moved up to break-even. */
function sampleSwingPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-nvda-swing',
      ticker: 'NVDA',
      assetType: 'STOCK',
      currency: 'USD',
      entryDate: daysAgo(9),
      canonicalSymbol: 'NVDA',
      tags: [SWING],
    },
    {
      ...nvdaQuote(),
      quantity: new Decimal('500'),
      entry: new Decimal('136.80'),
      initialStop: new Decimal('126.60'),
      currentStop: new Decimal('136.80'),
      lastTransactionDaysAgo: 9,
      benchmarkAtEntry: null,
      benchmarkNow: null,
    },
  );
}

/** Longest held first. */
export function sampleStrategyPositions(): OpenPosition[] {
  return [
    sampleStrongHoldPosition(),
    sampleTrendPosition(),
    sampleSwingPosition(),
  ];
}
