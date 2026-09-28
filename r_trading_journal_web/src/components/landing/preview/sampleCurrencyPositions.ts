import type { OpenPosition } from '../../../types';
import { Decimal } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { openPosition, sampleNvdaPosition } from './sampleRiskTrades';

/**
 * Made-up open positions for the front page's "Hold 7+ currencies, see one
 * total" preview: one in yen, one in Hong Kong dollars, one in euros and one
 * in US dollars. Nothing here is a real account. It is the same portfolio as
 * the other pictures (NAV about 512k USD), and it converts at the same
 * sample rates, so its % of NAV agrees with them.
 */

/** An ISO time `daysAgo` days before today, during market hours. */
const daysAgo = (days: number) =>
  `${shiftDay(todayUtcDay(), -days)}T06:30:00.000Z`;

/** Sony, in yen, on the Tokyo exchange. */
function sampleSonyPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-sony',
      ticker: '6758.T',
      assetType: 'STOCK',
      currency: 'JPY',
      entryDate: daysAgo(143),
      canonicalSymbol: '6758.T',
    },
    {
      assetName: 'Sony Group Corp',
      quantity: new Decimal('2000'),
      entry: new Decimal('2980'),
      initialStop: new Decimal('2780'),
      currentStop: new Decimal('3150'),
      price: new Decimal('3420'),
      change: new Decimal('41'),
      changePercent: new Decimal('0.0121'),
      lastTransactionDaysAgo: 88,
      benchmarkAtEntry: null,
      benchmarkNow: null,
    },
  );
}

/** Tencent, in Hong Kong dollars. */
function sampleTencentPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-tencent',
      ticker: '0700.HK',
      assetType: 'STOCK',
      currency: 'HKD',
      entryDate: daysAgo(187),
      canonicalSymbol: '0700.HK',
    },
    {
      assetName: 'Tencent Holdings Ltd',
      quantity: new Decimal('800'),
      entry: new Decimal('392.40'),
      initialStop: new Decimal('360'),
      currentStop: new Decimal('440'),
      price: new Decimal('486.20'),
      change: new Decimal('-3.80'),
      changePercent: new Decimal('-0.0078'),
      lastTransactionDaysAgo: 120,
      benchmarkAtEntry: null,
      benchmarkNow: null,
    },
  );
}

/** ASML, in euros, on the Amsterdam exchange. */
function sampleAsmlPosition(): OpenPosition {
  return openPosition(
    {
      id: 'sample-asml',
      ticker: 'ASML.AS',
      assetType: 'STOCK',
      currency: 'EUR',
      entryDate: daysAgo(64),
      canonicalSymbol: 'ASML.AS',
    },
    {
      assetName: 'ASML Holding NV',
      quantity: new Decimal('45'),
      entry: new Decimal('648'),
      initialStop: new Decimal('590'),
      currentStop: new Decimal('640'),
      price: new Decimal('712.50'),
      change: new Decimal('9.30'),
      changePercent: new Decimal('0.0132'),
      lastTransactionDaysAgo: 64,
      benchmarkAtEntry: null,
      benchmarkNow: null,
    },
  );
}

/**
 * The four positions, US dollars last: it is the base currency, so its row
 * is the only one with no second (own-currency) P&L line.
 */
export function sampleCurrencyPositions(): OpenPosition[] {
  return [
    sampleSonyPosition(),
    sampleTencentPosition(),
    sampleAsmlPosition(),
    sampleNvdaPosition(),
  ];
}
