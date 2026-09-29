import type { AssetType } from '../../../types';
import type { CoinListEntry } from '../../../utils/marketData';
import type { PriceAnchor } from './demoPrices';

/**
 * The front page's demo account: the ONE place its facts are written down.
 * Every number a front page picture shows is either here or worked out from
 * here (`demoLedger.ts`). Nothing here is a real account.
 *
 * Days are counted back from today, so the account moves along with the
 * calendar. Prices are the trade prices, plus a few extra fixed prices that
 * shape the lines (see `demoPrices.ts`).
 */

export const DEMO_BASE_CURRENCY = 'USD';

/** 1R is this % of NAV. */
export const DEMO_R_PERCENTAGE = '1';

/**
 * The value of one unit of each currency in the base currency (so the base
 * currency itself is 1). Kept the same on every day, to keep the demo
 * simple: a real account's NAV would also move with the exchange rates.
 */
export const DEMO_FX_RATES: Readonly<Record<string, string>> = {
  USD: '1',
  JPY: '0.0067',
  HKD: '0.128',
  EUR: '1.08',
};

/**
 * Money paid into the account, all in USD. None in the last 400 days, so
 * for every chart range the money-weighted and time-weighted returns are
 * the same (no money came in or out).
 */
export const DEMO_DEPOSITS: ReadonlyArray<{ daysAgo: number; amount: string }> =
  [
    { daysAgo: 1660, amount: '120000' },
    { daysAgo: 1390, amount: '60000' },
    { daysAgo: 1080, amount: '50000' },
    { daysAgo: 720, amount: '66000' },
  ];

/** The tags. Their names are translated, from `nameKey`. */
export const DEMO_TAGS = [
  { id: 'demo-tag-ai', nameKey: 'landing.sampleTagAi', color: '#dc2626' },
  {
    id: 'demo-tag-crypto',
    nameKey: 'landing.sampleTagCrypto',
    color: '#0891b2',
  },
  {
    id: 'demo-tag-strong-hold',
    nameKey: 'landing.sampleTagStrongHold',
    color: '#16a34a',
  },
  {
    id: 'demo-tag-trend',
    nameKey: 'landing.sampleTagTrend',
    color: '#2563eb',
  },
  {
    id: 'demo-tag-swing',
    nameKey: 'landing.sampleTagSwing',
    color: '#f59e0b',
  },
] as const;

export type DemoTagId = (typeof DEMO_TAGS)[number]['id'];

export interface DemoInstrument {
  ticker: string;
  name: string;
  currency: string;
  assetType: AssetType;
  /** How strongly it follows the market (1 = like SPY). */
  beta: number;
  /** Its own daily move on top of the market's. */
  noise: number;
  /**
   * Fixed prices besides the trade prices (the trades add theirs). The one
   * at 0 days is today's price.
   */
  anchors: readonly PriceAnchor[];
}

/** Everything that has a price in the demo, by ticker. */
export const DEMO_INSTRUMENTS = {
  NVDA: {
    ticker: 'NVDA',
    name: 'NVIDIA Corp',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1.7,
    noise: 0.012,
    anchors: [
      { daysAgo: 365, price: '88.00' },
      { daysAgo: 0, price: '142.65' },
    ],
  },
  AVGO: {
    ticker: 'AVGO',
    name: 'Broadcom Inc',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1.5,
    noise: 0.011,
    anchors: [
      { daysAgo: 365, price: '105.00' },
      { daysAgo: 0, price: '174.70' },
    ],
  },
  GOOGL: {
    ticker: 'GOOGL',
    name: 'Alphabet Inc',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1.1,
    noise: 0.008,
    anchors: [
      { daysAgo: 365, price: '150.00' },
      { daysAgo: 0, price: '190.00' },
    ],
  },
  AAPL: {
    ticker: 'AAPL',
    name: 'Apple Inc',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1,
    noise: 0.007,
    anchors: [
      { daysAgo: 365, price: '215.00' },
      { daysAgo: 0, price: '240.00' },
    ],
  },
  TSLA: {
    ticker: 'TSLA',
    name: 'Tesla Inc',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1.8,
    noise: 0.02,
    anchors: [{ daysAgo: 0, price: '262.40' }],
  },
  BTC: {
    ticker: 'BTC',
    name: 'Bitcoin',
    currency: 'USD',
    assetType: 'CRYPTO',
    beta: 1.2,
    noise: 0.022,
    anchors: [
      { daysAgo: 365, price: '38000' },
      { daysAgo: 0, price: '84900' },
    ],
  },
  ETH: {
    ticker: 'ETH',
    name: 'Ethereum',
    currency: 'USD',
    assetType: 'CRYPTO',
    beta: 1.3,
    noise: 0.026,
    anchors: [
      { daysAgo: 365, price: '1500' },
      { daysAgo: 0, price: '2825.80' },
    ],
  },
  SONY: {
    ticker: '6758.T',
    name: 'Sony Group Corp',
    currency: 'JPY',
    assetType: 'STOCK',
    beta: 0.8,
    noise: 0.009,
    anchors: [{ daysAgo: 0, price: '3420' }],
  },
  TENCENT: {
    ticker: '0700.HK',
    name: 'Tencent Holdings Ltd',
    currency: 'HKD',
    assetType: 'STOCK',
    beta: 0.9,
    noise: 0.012,
    anchors: [{ daysAgo: 0, price: '486.20' }],
  },
  ASML: {
    ticker: 'ASML.AS',
    name: 'ASML Holding NV',
    currency: 'EUR',
    assetType: 'STOCK',
    beta: 1.3,
    noise: 0.011,
    anchors: [{ daysAgo: 0, price: '712.50' }],
  },
  TOYOTA: {
    ticker: '7203.T',
    name: 'Toyota Motor Corp',
    currency: 'JPY',
    assetType: 'STOCK',
    beta: 0.7,
    noise: 0.01,
    anchors: [{ daysAgo: 0, price: '2710' }],
  },
  SPY: {
    ticker: 'SPY',
    name: 'SPDR S&P 500 ETF',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1,
    noise: 0.001,
    anchors: [
      { daysAgo: 1100, price: '395.00' },
      { daysAgo: 365, price: '493.85' },
      { daysAgo: 0, price: '578.40' },
    ],
  },
  QQQ: {
    ticker: 'QQQ',
    name: 'Invesco QQQ Trust',
    currency: 'USD',
    assetType: 'STOCK',
    beta: 1.2,
    noise: 0.004,
    anchors: [
      { daysAgo: 1100, price: '318.40' },
      { daysAgo: 365, price: '410.84' },
      { daysAgo: 0, price: '502.70' },
    ],
  },
} as const satisfies Record<string, DemoInstrument>;

export type DemoInstrumentId = keyof typeof DEMO_INSTRUMENTS;

/** The coins in the demo's crypto coin list (the demo's crypto instruments). */
export const DEMO_COINS: readonly CoinListEntry[] =
  Object.values<DemoInstrument>(DEMO_INSTRUMENTS)
    .filter((i) => i.assetType === 'CRYPTO')
    .map((i, n) => ({
      id: `demo-${i.ticker.toLowerCase()}`,
      symbol: i.ticker,
      name: i.name,
      marketCapRank: n + 1,
      imageUrl: null,
    }));

/** The benchmarks the pictures compare with. */
export const DEMO_BENCHMARKS = ['SPY', 'QQQ'] as const;

/** One trade leg: its day (counted back) and price. */
interface DemoFill {
  daysAgo: number;
  price: string;
}

export interface DemoPosition {
  id: string;
  instrument: DemoInstrumentId;
  quantity: string;
  entry: DemoFill;
  /** Set on a closed position: sold in one go. */
  exit?: DemoFill;
  /** `null`: no stop, so R does not apply. */
  initialStop: string | null;
  currentStop: string | null;
  tags: readonly DemoTagId[];
  /** The ETF this position is compared with, if any. */
  benchmark?: (typeof DEMO_BENCHMARKS)[number];
}

/**
 * Every position the account ever had: one buy each, and one sell for the
 * closed ones. Most were bought more than a year ago, so the one-year
 * chart follows an invested account.
 */
export const DEMO_POSITIONS: readonly DemoPosition[] = [
  // Three NVDA positions, each kept for its own strategy ("One ticker,
  // many strategies"). The two long-term ones are an AI idea too.
  {
    id: 'demo-nvda-strong-hold',
    instrument: 'NVDA',
    quantity: '300',
    entry: { daysAgo: 1043, price: '48.20' },
    initialStop: null,
    currentStop: null,
    tags: ['demo-tag-strong-hold', 'demo-tag-ai'],
    benchmark: 'QQQ',
  },
  {
    id: 'demo-nvda-trend',
    instrument: 'NVDA',
    quantity: '520',
    entry: { daysAgo: 469, price: '98.60' },
    initialStop: '78.90',
    currentStop: '124',
    tags: ['demo-tag-trend', 'demo-tag-ai'],
    benchmark: 'QQQ',
  },
  {
    id: 'demo-nvda-swing',
    instrument: 'NVDA',
    quantity: '500',
    entry: { daysAgo: 9, price: '136.80' },
    initialStop: '126.60',
    currentStop: '136.80',
    // A swing trade is about the move, not a theme, so it has no AI tag:
    // the same ticker does not have to carry the same tags.
    tags: ['demo-tag-swing'],
  },
  {
    id: 'demo-avgo',
    instrument: 'AVGO',
    quantity: '280',
    entry: { daysAgo: 560, price: '88.00' },
    initialStop: null,
    currentStop: null,
    tags: ['demo-tag-ai'],
  },
  {
    id: 'demo-googl',
    instrument: 'GOOGL',
    quantity: '400',
    entry: { daysAgo: 700, price: '120.00' },
    initialStop: null,
    currentStop: null,
    tags: [],
  },
  {
    id: 'demo-aapl',
    instrument: 'AAPL',
    quantity: '200',
    entry: { daysAgo: 820, price: '165.00' },
    initialStop: null,
    currentStop: null,
    tags: [],
  },
  {
    id: 'demo-btc',
    instrument: 'BTC',
    quantity: '0.65',
    entry: { daysAgo: 500, price: '61250' },
    initialStop: '51800',
    currentStop: '76000',
    tags: ['demo-tag-crypto'],
  },
  {
    id: 'demo-eth',
    instrument: 'ETH',
    quantity: '6.2',
    entry: { daysAgo: 480, price: '1850' },
    initialStop: null,
    currentStop: null,
    tags: ['demo-tag-crypto'],
  },
  {
    id: 'demo-sony',
    instrument: 'SONY',
    quantity: '2000',
    entry: { daysAgo: 143, price: '2980' },
    initialStop: '2780',
    currentStop: '3150',
    tags: [],
  },
  {
    id: 'demo-tencent',
    instrument: 'TENCENT',
    quantity: '800',
    entry: { daysAgo: 187, price: '392.40' },
    initialStop: '360',
    currentStop: '440',
    tags: [],
  },
  {
    id: 'demo-asml',
    instrument: 'ASML',
    quantity: '45',
    entry: { daysAgo: 64, price: '648' },
    initialStop: '590',
    currentStop: '640',
    tags: [],
  },
  // Closed. Toyota was stopped out at about -1R, as planned.
  {
    id: 'demo-toyota',
    instrument: 'TOYOTA',
    quantity: '3000',
    entry: { daysAgo: 74, price: '2915' },
    exit: { daysAgo: 52, price: '2660' },
    initialStop: null,
    currentStop: null,
    tags: [],
  },
  {
    id: 'demo-tsla',
    instrument: 'TSLA',
    quantity: '600',
    entry: { daysAgo: 1200, price: '150.00' },
    exit: { daysAgo: 1000, price: '250.00' },
    initialStop: null,
    currentStop: null,
    tags: [],
  },
];
