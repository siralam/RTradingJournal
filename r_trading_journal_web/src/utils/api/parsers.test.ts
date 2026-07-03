import { describe, it, expect } from 'vitest';
import {
  parseTransaction,
  parsePositionRecord,
  parseOpenPosition,
  parseClosedPosition,
  parsePortfolioMetrics,
  serializeTransactionInput,
  serializePositionInput,
  serializeCashflowInput,
  WireTransaction,
  WirePositionRecord,
  WireOpenPosition,
  WireClosedPosition,
  WirePortfolioMetrics,
  parseImportSession,
  WireImportSession,
  parseAiImportSession,
  WireAiImportSession,
  parseAdminUserDetail,
  parseAdminAiUsageRow,
} from './parsers';
import { Decimal } from '../decimal';

// Parsers/serializers carry three load-bearing behaviours beyond the raw
// Decimal conversions already covered by decimal.test.ts:
//   1. PATCH semantics on serialisers — omitted fields must NOT appear on output.
//   2. Nullable-decimal `null` preservation (quantity/price/stop losses use parseDecimal,
//      not parseDecimalOrZero).
//   3. Canonical wire output: Decimal | string | number inputs all produce the same
//      fixed-notation string (no scientific notation, no trailing-zero drift).

const baseWireTxn: WireTransaction = {
  id: 't1',
  positionId: 'p1',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  currency: 'USD',
  assetName: 'Apple Inc.',
  date: '2026-04-01T00:00:00.000Z',
  quantity: '10',
  price: '150.5',
  fees: '1',
  amount: '0',
  remarks: 'note',
  tags: ['tag-a'],
  createdAt: '2026-04-01T00:00:00.000Z',
};

const baseWirePosition: WirePositionRecord = {
  id: 'p1',
  portfolioId: 'pf1',
  ticker: 'AAPL',
  assetType: 'STOCK',
  exchange: 'NASDAQ',
  currency: 'USD',
  entryDate: '2026-04-01T00:00:00.000Z',
  exitDate: null,
  initialStopLoss: '140',
  currentStopLoss: null,
  tags: [],
  remarks: '',
  cryptoAssetId: null,
  exchangeId: null,
  canonicalSymbol: null,
  customName: null,
  manualPrice: null,
  manualPriceUpdatedAt: null,
  benchmark: null,
  targetNavPercent: null,
  createdAt: '2026-04-01T00:00:00.000Z',
};

describe('parseTransaction — decimal inflation + passthrough', () => {
  it('inflates required decimals via parseDecimalOrZero (null/empty → 0)', () => {
    const txn = parseTransaction({ ...baseWireTxn, fees: '', amount: '' });
    expect(txn.fees.toFixed()).toBe('0');
    expect(txn.amount.toFixed()).toBe('0');
  });

  it('preserves null on nullable decimals (quantity, price)', () => {
    const txn = parseTransaction({
      ...baseWireTxn,
      quantity: null,
      price: null,
    });
    expect(txn.quantity).toBeNull();
    expect(txn.price).toBeNull();
  });

  it('inflates nullable decimals to Decimal when present', () => {
    const txn = parseTransaction(baseWireTxn);
    expect(txn.quantity?.toFixed()).toBe('10');
    expect(txn.price?.toFixed()).toBe('150.5');
  });

  it('leaves non-decimal fields untouched', () => {
    const txn = parseTransaction(baseWireTxn);
    expect(txn.id).toBe('t1');
    expect(txn.positionId).toBe('p1');
    expect(txn.type).toBe('BUY');
    expect(txn.ticker).toBe('AAPL');
    expect(txn.assetType).toBe('STOCK');
    expect(txn.date).toBe(baseWireTxn.date);
    expect(txn.remarks).toBe('note');
    expect(txn.tags).toEqual(['tag-a']);
    expect(txn.createdAt).toBe(baseWireTxn.createdAt);
  });
});

describe('parsePositionRecord — null preservation on stop loss fields', () => {
  it('preserves null on both stop-loss fields', () => {
    const pos = parsePositionRecord({
      ...baseWirePosition,
      initialStopLoss: null,
      currentStopLoss: null,
    });
    expect(pos.initialStopLoss).toBeNull();
    expect(pos.currentStopLoss).toBeNull();
  });

  it('inflates stop-loss fields to Decimal when present', () => {
    const pos = parsePositionRecord({
      ...baseWirePosition,
      currentStopLoss: '145.25',
    });
    expect(pos.initialStopLoss?.toFixed()).toBe('140');
    expect(pos.currentStopLoss?.toFixed()).toBe('145.25');
  });

  it('preserves null on targetNavPercent, inflates to Decimal when present', () => {
    expect(parsePositionRecord(baseWirePosition).targetNavPercent).toBeNull();
    const pos = parsePositionRecord({
      ...baseWirePosition,
      targetNavPercent: '12.34',
    });
    expect(pos.targetNavPercent?.toFixed()).toBe('12.34');
  });

  it('preserves null on manualPrice (never-set ≠ 0), inflates to Decimal when present', () => {
    expect(parsePositionRecord(baseWirePosition).manualPrice).toBeNull();
    const pos = parsePositionRecord({
      ...baseWirePosition,
      assetType: 'CUSTOM',
      manualPrice: '105.5',
      manualPriceUpdatedAt: '2026-07-01T00:00:00.000Z',
    });
    expect(pos.manualPrice?.toFixed()).toBe('105.5');
    expect(pos.manualPriceUpdatedAt).toBe('2026-07-01T00:00:00.000Z');
  });
});

describe('serializeTransactionInput — PATCH semantics', () => {
  it('omits fields that were not present on input (partial update)', () => {
    const body = serializeTransactionInput({ amount: '1.5' });
    expect(body).toEqual({ amount: '1.5' });
    expect('quantity' in body).toBe(false);
    expect('price' in body).toBe(false);
    expect('fees' in body).toBe(false);
  });

  it('returns an empty object when no fields are provided', () => {
    expect(serializeTransactionInput({})).toEqual({});
  });

  it('explicit null on nullable decimals serialises to null (not undefined, not dropped)', () => {
    const body = serializeTransactionInput({ quantity: null, price: null });
    expect(body).toEqual({ quantity: null, price: null });
    expect(body.quantity).toBeNull();
    expect(body.price).toBeNull();
  });

  it('accepts Decimal, string, or number for decimal inputs — all canonicalise to the same wire string', () => {
    const a = serializeTransactionInput({ amount: new Decimal('1.5') });
    const b = serializeTransactionInput({ amount: '1.5' });
    const c = serializeTransactionInput({ amount: 1.5 });
    expect(a.amount).toBe('1.5');
    expect(b.amount).toBe('1.5');
    expect(c.amount).toBe('1.5');
  });

  it('serialises very-small values without scientific notation', () => {
    const body = serializeTransactionInput({
      amount: new Decimal('0.0000001'),
    });
    expect(body.amount).toBe('0.0000001');
  });

  it('passes non-decimal fields through untouched', () => {
    const body = serializeTransactionInput({
      type: 'BUY',
      ticker: 'AAPL',
      tags: ['x'],
      amount: '1',
    });
    expect(body.type).toBe('BUY');
    expect(body.ticker).toBe('AAPL');
    expect(body.tags).toEqual(['x']);
    expect(body.amount).toBe('1');
  });
});

describe('serializePositionInput — null preservation on stop losses', () => {
  it('serialises null stop losses as null', () => {
    const body = serializePositionInput({
      initialStopLoss: null,
      currentStopLoss: null,
    });
    expect(body).toEqual({ initialStopLoss: null, currentStopLoss: null });
  });

  it('omits stop-loss fields when not provided (PATCH semantics)', () => {
    const body = serializePositionInput({ ticker: 'AAPL' });
    expect('initialStopLoss' in body).toBe(false);
    expect('currentStopLoss' in body).toBe(false);
    expect(body.ticker).toBe('AAPL');
  });

  it('canonicalises Decimal stop loss to fixed-notation wire string', () => {
    const body = serializePositionInput({
      initialStopLoss: new Decimal('140.5000'),
    });
    expect(body.initialStopLoss).toBe('140.5');
  });
});

describe('serializeCashflowInput — smoke check (single decimal field)', () => {
  it('omits amount when absent; serialises to canonical string when present', () => {
    expect(serializeCashflowInput({})).toEqual({});
    expect(serializeCashflowInput({ amount: '100.50' }).amount).toBe('100.5');
  });
});

// ─── New endpoints (Step C/D server-aggregated reads) ──────────────────────

const baseWireOpen: WireOpenPosition = {
  ...baseWirePosition,
  assetName: 'Apple Inc',
  quantity: '10',
  initialEntry: '150',
  avgEntry: '150',
  currentPrice: '189.45',
  change: '1.75',
  changePercent: '0.0095',
  marketValue: '1894.5',
  marketValueInBase: '1894.5',
  totalPnl: '394.5',
  unrealisedPnl: '394.5',
  realisedPnl: '0',
  journaledIncome: '12.5',
  lifetimeCostBasis: '1500',
  percentOfNav: '12.34',
  riskInR: '0.85',
  positionSizeInR: '1.25',
  isOpen: true,
  lastTransactionDate: '2026-08-01T00:00:00.000Z',
  benchmarkPriceAtEntry: '450.12',
  benchmarkPriceAtWindowEnd: '478.2',
};

describe('parseOpenPosition', () => {
  it('inflates every Decimal field, preserving null on nullable ones', () => {
    const open = parseOpenPosition(baseWireOpen);
    expect(open.quantity.toFixed()).toBe('10');
    expect(open.avgEntry.toFixed()).toBe('150');
    expect(open.currentPrice?.toFixed()).toBe('189.45');
    expect(open.marketValue.toFixed()).toBe('1894.5');
    expect(open.marketValueInBase.toFixed()).toBe('1894.5');
    expect(open.totalPnl.toFixed()).toBe('394.5');
    expect(open.unrealisedPnl.toFixed()).toBe('394.5');
    expect(open.realisedPnl.toFixed()).toBe('0');
    expect(open.journaledIncome.toFixed()).toBe('12.5');
    expect(open.lifetimeCostBasis?.toFixed()).toBe('1500');
    expect(open.percentOfNav.toFixed()).toBe('12.34');
    expect(open.riskInR?.toFixed()).toBe('0.85');
    expect(open.positionSizeInR?.toFixed()).toBe('1.25');
    expect(open.initialEntry?.toFixed()).toBe('150');
    expect(open.initialStopLoss?.toFixed()).toBe('140');
    expect(open.change?.toFixed()).toBe('1.75');
    expect(open.changePercent?.toFixed()).toBe('0.0095');
    expect(open.benchmarkPriceAtEntry?.toFixed()).toBe('450.12');
    expect(open.benchmarkPriceAtWindowEnd?.toFixed()).toBe('478.2');
  });

  it('passes assetName through unchanged (string, not a Decimal)', () => {
    expect(parseOpenPosition(baseWireOpen).assetName).toBe('Apple Inc');
    expect(
      parseOpenPosition({ ...baseWireOpen, assetName: null }).assetName,
    ).toBeNull();
  });

  it('preserves null on nullable decimals (currentPrice, riskInR, sizeR, initialEntry)', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      currentPrice: null,
      riskInR: null,
      positionSizeInR: null,
      initialEntry: null,
      currentStopLoss: null,
    });
    expect(open.currentPrice).toBeNull();
    expect(open.riskInR).toBeNull();
    expect(open.positionSizeInR).toBeNull();
    expect(open.initialEntry).toBeNull();
    expect(open.currentStopLoss).toBeNull();
  });

  it('preserves null on change / changePercent / benchmark prices (gap-never-0)', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      change: null,
      changePercent: null,
      benchmarkPriceAtEntry: null,
      benchmarkPriceAtWindowEnd: null,
      benchmark: null,
      lastTransactionDate: null,
    });
    expect(open.change).toBeNull();
    expect(open.changePercent).toBeNull();
    expect(open.benchmarkPriceAtEntry).toBeNull();
    expect(open.benchmarkPriceAtWindowEnd).toBeNull();
    expect(open.benchmark).toBeNull();
    expect(open.lastTransactionDate).toBeNull();
  });

  it('preserves null on lifetimeCostBasis (pre-backfill aggregates) while journaledIncome stays a genuine 0', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      lifetimeCostBasis: null,
      journaledIncome: '0',
    });
    // null denominator must survive as null (income term omitted, never /0)...
    expect(open.lifetimeCostBasis).toBeNull();
    // ...while a genuine "0" income is a real number, not a gap.
    expect(open.journaledIncome.toFixed()).toBe('0');
  });

  // CRYPTO backend shape: no absolute `change` from the provider, but the
  // trailing-24h `changePercent` fraction is still present. The two must NOT be
  // conflated (e.g. fabricating change=0 for crypto).
  it('preserves the CRYPTO shape (change null, changePercent present)', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      assetType: 'CRYPTO',
      change: null,
      changePercent: '-0.0123',
    });
    expect(open.change).toBeNull();
    expect(open.changePercent?.toFixed()).toBe('-0.0123');
  });

  // Convention 14: a genuine "0" (flat price change) is a meaningful value and
  // must round-trip to a 0 Decimal, NOT collapse to null.
  it('keeps a genuine "0" change distinct from unavailable null', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      change: '0',
      changePercent: '0',
    });
    expect(open.change).not.toBeNull();
    expect(open.change?.toFixed()).toBe('0');
    expect(open.changePercent?.toFixed()).toBe('0');
  });

  it('passes scalar fields through verbatim (id, portfolioId, ticker, isOpen, tags)', () => {
    const open = parseOpenPosition({
      ...baseWireOpen,
      tags: ['tech', 'growth'],
    });
    expect(open.id).toBe('p1');
    expect(open.portfolioId).toBe('pf1');
    expect(open.ticker).toBe('AAPL');
    expect(open.isOpen).toBe(true);
    expect(open.tags).toEqual(['tech', 'growth']);
  });
});

const baseWireClosed: WireClosedPosition = {
  ...baseWirePosition,
  assetName: 'Tesla Inc',
  lastTransactionDate: '2026-08-01T00:00:00.000Z',
  realisedPnl: '372.55',
  avgEntryPrice: '419.994',
  avgExitPrice: '435.79',
  openedQuantity: '36',
};

describe('parseClosedPosition', () => {
  it('inflates realisedPnl + stop-loss decimals; preserves nullable lastTransactionDate', () => {
    const closed = parseClosedPosition(baseWireClosed);
    expect(closed.realisedPnl.toFixed()).toBe('372.55');
    expect(closed.initialStopLoss?.toFixed()).toBe('140');
    expect(closed.lastTransactionDate).toBe('2026-08-01T00:00:00.000Z');
  });

  it('inflates the lifetime aggregates; null stays null (gap, not 0)', () => {
    const closed = parseClosedPosition(baseWireClosed);
    expect(closed.avgEntryPrice?.toFixed()).toBe('419.994');
    expect(closed.avgExitPrice?.toFixed()).toBe('435.79');
    expect(closed.openedQuantity?.toFixed()).toBe('36');

    const gap = parseClosedPosition({
      ...baseWireClosed,
      avgEntryPrice: null,
      avgExitPrice: null,
      openedQuantity: null,
    });
    expect(gap.avgEntryPrice).toBeNull();
    expect(gap.avgExitPrice).toBeNull();
    expect(gap.openedQuantity).toBeNull();
  });

  it('preserves null lastTransactionDate', () => {
    const closed = parseClosedPosition({
      ...baseWireClosed,
      lastTransactionDate: null,
    });
    expect(closed.lastTransactionDate).toBeNull();
  });

  it('passes assetName through unchanged (string, not a Decimal)', () => {
    expect(parseClosedPosition(baseWireClosed).assetName).toBe('Tesla Inc');
    expect(
      parseClosedPosition({ ...baseWireClosed, assetName: null }).assetName,
    ).toBeNull();
  });

  it('inherits all PositionRecord fields (id / portfolioId / ticker / etc.)', () => {
    const closed = parseClosedPosition(baseWireClosed);
    expect(closed.id).toBe('p1');
    expect(closed.portfolioId).toBe('pf1');
    expect(closed.ticker).toBe('AAPL');
    expect(closed.exchange).toBe('NASDAQ');
    expect(closed.exitDate).toBeNull();
  });
});

describe('parsePortfolioMetrics', () => {
  const baseWireMetrics: WirePortfolioMetrics = {
    nav: '125430.50',
    totalPnl: '12345.67',
    xirr: '12.34',
    projectedAnnualReturn: '9.13',
    ytdReturn: '5.67',
    ytdReturnTwr: '5.20',
    ytdPnl: '4321.00',
    pnlSinceInceptionReturn: '15.20',
    pnlSinceInceptionReturnTwr: '14.80',
    inceptionDate: '2024-03-12',
    marketExposure: '95430.50',
    exposurePercent: '76.08',
    cashBalance: '30000.00',
    currentYear: 2026,
    hasTransactions: true,
  };

  it('inflates all Decimal fields and passes currentYear through as a number', () => {
    const m = parsePortfolioMetrics(baseWireMetrics);
    expect(m.nav.toFixed()).toBe('125430.5');
    expect(m.totalPnl.toFixed()).toBe('12345.67');
    expect(m.xirr.toFixed()).toBe('12.34');
    expect(m.projectedAnnualReturn.toFixed()).toBe('9.13');
    expect(m.ytdReturn?.toFixed()).toBe('5.67');
    expect(m.ytdReturnTwr?.toFixed()).toBe('5.2');
    expect(m.ytdPnl.toFixed()).toBe('4321');
    expect(m.pnlSinceInceptionReturn?.toFixed()).toBe('15.2');
    expect(m.pnlSinceInceptionReturnTwr?.toFixed()).toBe('14.8');
    expect(m.marketExposure.toFixed()).toBe('95430.5');
    expect(m.exposurePercent.toFixed()).toBe('76.08');
    expect(m.cashBalance.toFixed()).toBe('30000');
    expect(m.currentYear).toBe(2026);
    expect(m.inceptionDate).toBe('2024-03-12');
    expect(m.hasTransactions).toBe(true);
  });

  it('hasTransactions: an absent / non-boolean wire value defaults to true (never hides a real dashboard behind onboarding)', () => {
    // Defensive: the first-run takeover requires positive confirmation of
    // emptiness, so a malformed/legacy payload must read as "has activity".
    const { hasTransactions: _omit, ...withoutFlag } = baseWireMetrics;
    expect(
      parsePortfolioMetrics(withoutFlag as WirePortfolioMetrics)
        .hasTransactions,
    ).toBe(true);
    // A genuine `false` is preserved (brand-new user → first-run).
    expect(
      parsePortfolioMetrics({ ...baseWireMetrics, hasTransactions: false })
        .hasTransactions,
    ).toBe(false);
  });

  it('inceptionDate: null and absent both stay null (no fabricated date)', () => {
    expect(
      parsePortfolioMetrics({ ...baseWireMetrics, inceptionDate: null })
        .inceptionDate,
    ).toBeNull();
    const { inceptionDate: _omitted, ...withoutInception } = baseWireMetrics;
    expect(
      parsePortfolioMetrics(withoutInception as WirePortfolioMetrics)
        .inceptionDate,
    ).toBeNull();
  });

  it('preserves null return rates (a backend data gap stays a gap, not a fabricated 0)', () => {
    const m = parsePortfolioMetrics({
      ...baseWireMetrics,
      ytdReturn: null,
      ytdReturnTwr: null,
      pnlSinceInceptionReturn: null,
      pnlSinceInceptionReturnTwr: null,
    });
    expect(m.ytdReturn).toBeNull();
    expect(m.ytdReturnTwr).toBeNull();
    expect(m.pnlSinceInceptionReturn).toBeNull();
    expect(m.pnlSinceInceptionReturnTwr).toBeNull();
  });

  it('treats empty / null wire values as zero (no NaN leak from ingress)', () => {
    const m = parsePortfolioMetrics({
      nav: '0',
      totalPnl: '',
      xirr: '0',
      marketExposure: '0',
      cashBalance: '0',
    } as WirePortfolioMetrics);
    expect(m.totalPnl.toFixed()).toBe('0');
  });

  it('falls back to the current UTC year when currentYear is absent', () => {
    const m = parsePortfolioMetrics({
      nav: '0',
      totalPnl: '0',
      xirr: '0',
      marketExposure: '0',
      cashBalance: '0',
    } as WirePortfolioMetrics);
    expect(m.currentYear).toBe(new Date().getUTCFullYear());
  });
});

const baseWireImportSession: WireImportSession = {
  id: 'sess-1',
  source: 'CSV',
  status: 'AWAITING_CONFIRMATION',
  timezone: 'Asia/Tokyo',
  positionMatching: 'MERGE',
  totalRows: 2,
  errorCount: 1,
  committedCount: null,
  failureReason: null,
  ignoredColumns: [],
  rows: [
    {
      rowNumber: 1,
      date: '2026-04-01T03:00:00.000Z',
      symbol: 'AAPL',
      assetType: 'STOCK',
      type: 'BUY',
      quantity: '10',
      price: '150.5',
      fees: '1',
      currency: 'USD',
      remarks: null,
      errors: [],
    },
    {
      // A row whose price failed to parse: the field is null with a matching
      // error — the parser must NOT fabricate a 0.
      rowNumber: 2,
      date: '2026-04-02T03:00:00.000Z',
      symbol: 'NVDA',
      assetType: 'STOCK',
      type: 'BUY',
      quantity: '5',
      price: null,
      fees: '0',
      currency: 'USD',
      remarks: null,
      errors: [{ code: 'MISSING_PRICE', field: 'price' }],
    },
  ],
  symbols: [
    {
      symbol: 'AAPL',
      assetType: 'STOCK',
      currency: 'USD',
      rowCount: 1,
      action: 'MERGE',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchangeName: 'NASDAQ',
      positionId: 'pos-1',
    },
  ],
  createdAt: '2026-04-01T00:00:00.000Z',
  expiresAt: '2026-04-08T00:00:00.000Z',
};

describe('parseImportSession — per-row decimal inflation + passthrough', () => {
  it('inflates quantity/price/fees to Decimal on a clean row', () => {
    const s = parseImportSession(baseWireImportSession);
    expect(s.rows[0].quantity).toBeInstanceOf(Decimal);
    expect(s.rows[0].quantity?.toFixed()).toBe('10');
    expect(s.rows[0].price?.toFixed()).toBe('150.5');
    expect(s.rows[0].fees?.toFixed()).toBe('1');
  });

  it('preserves null on a field that failed to parse (never fabricates 0)', () => {
    const s = parseImportSession(baseWireImportSession);
    expect(s.rows[1].price).toBeNull();
    expect(s.rows[1].errors[0].code).toBe('MISSING_PRICE');
  });

  it('passes session totals, symbols, and non-decimal row fields through', () => {
    const s = parseImportSession(baseWireImportSession);
    expect(s.totalRows).toBe(2);
    expect(s.errorCount).toBe(1);
    expect(s.committedCount).toBeNull();
    expect(s.symbols[0]).toEqual(baseWireImportSession.symbols[0]);
    expect(s.rows[0].symbol).toBe('AAPL');
    expect(s.rows[0].type).toBe('BUY');
  });

  it('passes ignoredColumns through unchanged', () => {
    const s = parseImportSession({
      ...baseWireImportSession,
      ignoredColumns: ['broker', 'account'],
    });
    expect(s.ignoredColumns).toEqual(['broker', 'account']);
  });
});

describe('parseAiImportSession — superset: same row inflation + chat passthrough', () => {
  const wire: WireAiImportSession = {
    ...baseWireImportSession,
    source: 'AI',
    files: [{ filename: 'trades.csv', bytes: 2048 }],
    messages: [
      { role: 'user', content: 'import my trades' },
      { role: 'assistant', content: "I've parsed 2 transactions." },
    ],
  };

  it('inflates the preview rows AND carries files + messages', () => {
    const s = parseAiImportSession(wire);
    // Same decimal inflation / null-preservation as the CSV path.
    expect(s.rows[0].quantity?.toFixed()).toBe('10');
    expect(s.rows[1].price).toBeNull();
    // The AI-only fields pass through.
    expect(s.files).toEqual([{ filename: 'trades.csv', bytes: 2048 }]);
    expect(s.messages).toHaveLength(2);
    expect(s.source).toBe('AI');
  });
});

describe('parseAdminUserDetail — nested aiUsage decimal inflation', () => {
  const wire = {
    id: 'u1',
    email: 'a@b.com',
    name: 'a',
    createdAt: '2026-06-01T00:00:00.000Z',
    roles: [
      {
        roleId: 'r1',
        name: 'vip',
        label: 'VIP',
        grantedAt: '2026-06-01T00:00:00.000Z',
        expiresAt: null,
      },
    ],
    hasPassword: false,
    identityProviders: ['google'],
    lockedUntil: null,
    trialEndsAt: null,
    aiUsage: { periodMonth: '2026-07', spentUsd: '0.1234', capUsd: '5' },
  };

  it('parses the nested spend/cap to Decimal and passes the rest through', () => {
    const d = parseAdminUserDetail(wire);
    expect(d.aiUsage.spentUsd.toFixed()).toBe('0.1234');
    expect(d.aiUsage.capUsd.toFixed()).toBe('5');
    expect(d.aiUsage.periodMonth).toBe('2026-07');
    expect(d.hasPassword).toBe(false);
    expect(d.roles[0].expiresAt).toBeNull();
  });

  it('a genuine "0" spend parses as Decimal zero (no ledger row = no spend)', () => {
    const d = parseAdminUserDetail({
      ...wire,
      aiUsage: { ...wire.aiUsage, spentUsd: '0' },
    });
    expect(d.aiUsage.spentUsd.isZero()).toBe(true);
  });
});

describe('parseAdminAiUsageRow — capUsd null-preservation (ADR-06)', () => {
  const wire = {
    userId: 'u1',
    email: 'a@b.com',
    name: 'a',
    spentUsd: '1.5',
    capUsd: '5',
  };

  it('parses spend + current-month cap to Decimal', () => {
    const r = parseAdminAiUsageRow(wire);
    expect(r.spentUsd.toFixed()).toBe('1.5');
    expect(r.capUsd?.toFixed()).toBe('5');
  });

  it('a past-month null cap STAYS null — never fabricated to 0', () => {
    const r = parseAdminAiUsageRow({ ...wire, capUsd: null });
    expect(r.capUsd).toBeNull();
  });
});
