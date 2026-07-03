import {
  Transaction,
  Cashflow,
  RecurringCashflow,
  FXConversion,
  RecurringFXConversion,
  UserSettings,
  PositionRecord,
  OpenPosition,
  ClosedPosition,
  PortfolioMetrics,
  NavHistory,
  BenchmarkHistorySeries,
  ImportSession,
  ImportRow,
  AiImportSession,
  AdminUserAiUsage,
  AdminUserDetail,
  AdminAiUsageRow,
} from '../../types';
import {
  parseDecimal,
  parseDecimalOrZero,
  serializeDecimal,
  serializeDecimalOrNull,
  Decimal,
} from '../decimal';

// Wire shapes — raw JSON as returned by the backend. Derived from the domain
// types by mapping every `Decimal` field to `string` (JSON has no decimal
// type; precision is preserved by serializing as a string). Distribution over
// union members handles `Decimal | null` → `string | null` automatically.
type WireField<V> = V extends Decimal ? string : V;
type Wire<T> = { [K in keyof T]: WireField<T[K]> };

export type WireTransaction = Wire<Transaction>;
export type WireCashflow = Wire<Cashflow>;
export type WireRecurringCashflow = Wire<RecurringCashflow>;
export type WireFXConversion = Wire<FXConversion>;
export type WireRecurringFXConversion = Wire<RecurringFXConversion>;
export type WireUserSettings = Wire<UserSettings>;
export type WirePositionRecord = Wire<PositionRecord>;
export type WireOpenPosition = Wire<OpenPosition>;
export type WireClosedPosition = Wire<ClosedPosition>;
export type WirePortfolioMetrics = Wire<PortfolioMetrics>;

// Nested-array wire shapes (the `Wire<T>` mapped type only converts top-level
// fields, so series payloads are spelled out).
export interface WireNavHistory {
  data: Array<{ date: string; nav: string; pnl: string }>;
  pending: Array<{ key: string; since: string }>;
}
export interface WireBenchmarkHistory {
  series: Array<{
    symbol: string;
    points: Array<{ date: string; close: string }>;
  }>;
}

// ---------- Parsers (wire → domain) ----------

export const parseTransaction = (w: WireTransaction): Transaction => ({
  ...w,
  quantity: parseDecimal(w.quantity),
  price: parseDecimal(w.price),
  fees: parseDecimalOrZero(w.fees),
  amount: parseDecimalOrZero(w.amount),
});

export const parseCashflow = (w: WireCashflow): Cashflow => ({
  ...w,
  amount: parseDecimalOrZero(w.amount),
});

export const parseRecurringCashflow = (
  w: WireRecurringCashflow,
): RecurringCashflow => ({
  ...w,
  amount: parseDecimalOrZero(w.amount),
});

export const parseFXConversion = (w: WireFXConversion): FXConversion => ({
  ...w,
  fromAmount: parseDecimalOrZero(w.fromAmount),
  toAmount: parseDecimalOrZero(w.toAmount),
  transactionCost: parseDecimalOrZero(w.transactionCost),
});

export const parseRecurringFXConversion = (
  w: WireRecurringFXConversion,
): RecurringFXConversion => ({
  ...w,
  fromAmount: parseDecimalOrZero(w.fromAmount),
  transactionCost: parseDecimalOrZero(w.transactionCost),
});

export const parseUserSettings = (w: WireUserSettings): UserSettings => ({
  ...w,
  rPercentage: parseDecimalOrZero(w.rPercentage),
});

export const parsePositionRecord = (w: WirePositionRecord): PositionRecord => ({
  ...w,
  initialStopLoss: parseDecimal(w.initialStopLoss),
  currentStopLoss: parseDecimal(w.currentStopLoss),
  targetNavPercent: parseDecimal(w.targetNavPercent),
  // Null = never set (CUSTOM falls back to the last trade price server-side).
  manualPrice: parseDecimal(w.manualPrice),
});

export const parseOpenPosition = (w: WireOpenPosition): OpenPosition => ({
  ...w,
  initialStopLoss: parseDecimal(w.initialStopLoss),
  currentStopLoss: parseDecimal(w.currentStopLoss),
  targetNavPercent: parseDecimal(w.targetNavPercent),
  manualPrice: parseDecimal(w.manualPrice),
  quantity: parseDecimalOrZero(w.quantity),
  initialEntry: parseDecimal(w.initialEntry),
  avgEntry: parseDecimalOrZero(w.avgEntry),
  currentPrice: parseDecimal(w.currentPrice),
  // null-not-0 daily change fields — parseDecimal preserves null so a genuine
  // gap (provider miss, crypto absolute) never collapses to a fabricated 0.
  change: parseDecimal(w.change),
  changePercent: parseDecimal(w.changePercent),
  marketValue: parseDecimalOrZero(w.marketValue),
  marketValueInBase: parseDecimalOrZero(w.marketValueInBase),
  totalPnl: parseDecimalOrZero(w.totalPnl),
  unrealisedPnl: parseDecimalOrZero(w.unrealisedPnl),
  realisedPnl: parseDecimalOrZero(w.realisedPnl),
  // Genuine 0 when the position has no income transactions (not a gap).
  journaledIncome: parseDecimalOrZero(w.journaledIncome),
  // Nullable — null until opening-leg aggregates are backfilled; preserve it so
  // the income term is omitted rather than divided by a fabricated 0.
  lifetimeCostBasis: parseDecimal(w.lifetimeCostBasis),
  percentOfNav: parseDecimalOrZero(w.percentOfNav),
  riskInR: parseDecimal(w.riskInR),
  positionSizeInR: parseDecimal(w.positionSizeInR),
  benchmarkPriceAtEntry: parseDecimal(w.benchmarkPriceAtEntry),
  benchmarkPriceAtWindowEnd: parseDecimal(w.benchmarkPriceAtWindowEnd),
});

export const parseClosedPosition = (w: WireClosedPosition): ClosedPosition => ({
  ...w,
  initialStopLoss: parseDecimal(w.initialStopLoss),
  currentStopLoss: parseDecimal(w.currentStopLoss),
  targetNavPercent: parseDecimal(w.targetNavPercent),
  manualPrice: parseDecimal(w.manualPrice),
  realisedPnl: parseDecimalOrZero(w.realisedPnl),
  // Nullable — null is a real "no legs yet" gap, never 0.
  avgEntryPrice: parseDecimal(w.avgEntryPrice),
  avgExitPrice: parseDecimal(w.avgExitPrice),
  openedQuantity: parseDecimal(w.openedQuantity),
});

export const parsePortfolioMetrics = (
  w: WirePortfolioMetrics,
): PortfolioMetrics => ({
  nav: parseDecimalOrZero(w.nav),
  totalPnl: parseDecimalOrZero(w.totalPnl),
  xirr: parseDecimalOrZero(w.xirr),
  projectedAnnualReturn: parseDecimalOrZero(w.projectedAnnualReturn),
  // Return rates: parseDecimal preserves null so a backend gap stays a gap
  // (rendered `--`) and never collapses to a fabricated 0.
  ytdReturn: parseDecimal(w.ytdReturn),
  ytdReturnTwr: parseDecimal(w.ytdReturnTwr),
  ytdPnl: parseDecimalOrZero(w.ytdPnl),
  pnlSinceInceptionReturn: parseDecimal(w.pnlSinceInceptionReturn),
  pnlSinceInceptionReturnTwr: parseDecimal(w.pnlSinceInceptionReturnTwr),
  // ISO day string, not a Decimal. Missing/undefined collapses to null
  // (no caption), never a fabricated date.
  inceptionDate: w.inceptionDate ?? null,
  marketExposure: parseDecimalOrZero(w.marketExposure),
  exposurePercent: parseDecimalOrZero(w.exposurePercent),
  cashBalance: parseDecimalOrZero(w.cashBalance),
  // Plain boolean from the server — drives the dashboard first-run takeover.
  // The wire is untyped JSON at runtime (the type says boolean, but the network
  // is not type-checked), so this guard is a runtime-only safety net: default
  // `true` (= assume activity) so a malformed / legacy response can never HIDE a
  // real user's populated dashboard behind onboarding — first-run requires
  // positive confirmation of emptiness.
  hasTransactions:
    typeof w.hasTransactions === 'boolean' ? w.hasTransactions : true,
  // `currentYear` is a plain number from the server, not a Decimal string.
  currentYear:
    typeof w.currentYear === 'number'
      ? w.currentYear
      : new Date().getUTCFullYear(),
});

export const parseNavHistory = (w: WireNavHistory): NavHistory => ({
  // A point exists only for a KNOWN-valued day (gap days are absent rows),
  // so nav/pnl are guaranteed present — OrZero is contract-violation armor,
  // not a gap fallback.
  data: w.data.map((p) => ({
    date: p.date,
    nav: parseDecimalOrZero(p.nav),
    pnl: parseDecimalOrZero(p.pnl),
  })),
  pending: w.pending,
});

export const parseBenchmarkHistory = (
  w: WireBenchmarkHistory,
): BenchmarkHistorySeries[] =>
  w.series.map((s) => ({
    symbol: s.symbol,
    points: s.points.map((p) => ({
      date: p.date,
      close: parseDecimalOrZero(p.close),
    })),
  }));

// Import session wire shape: identical to the domain type except the three
// per-row money fields cross the wire as decimal strings (or null). `symbols`
// and the session-level totals carry no Decimal fields, so they pass through.
export interface WireImportSession extends Omit<ImportSession, 'rows'> {
  rows: Array<
    Omit<ImportRow, 'quantity' | 'price' | 'fees'> & {
      quantity: string | null;
      price: string | null;
      fees: string | null;
    }
  >;
}

export const parseImportSession = (w: WireImportSession): ImportSession => ({
  ...w,
  rows: w.rows.map((r) => ({
    ...r,
    // null-preserving: a field that failed to parse stays null (it has a
    // matching errors[] entry), never a fabricated 0 (convention #14).
    quantity: parseDecimal(r.quantity),
    price: parseDecimal(r.price),
    fees: parseDecimal(r.fees),
  })),
});

// The AI session is a superset of the CSV session (+ files + messages), so the
// preview `rows` carry the same decimal-string money fields and parse identically.
export interface WireAiImportSession extends WireImportSession {
  files: AiImportSession['files'];
  messages: AiImportSession['messages'];
}

export const parseAiImportSession = (
  w: WireAiImportSession,
): AiImportSession => ({
  ...parseImportSession(w),
  files: w.files,
  messages: w.messages,
});

// ---------- Serializers (domain → wire) ----------

type DecimalInput = Decimal | string | number;

const toWireDecimal = (v: DecimalInput | null | undefined): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Decimal) return serializeDecimal(v);
  return serializeDecimal(new Decimal(v));
};

export const serializeTransactionInput = (
  t: Partial<
    Omit<
      Transaction,
      'id' | 'createdAt' | 'quantity' | 'price' | 'fees' | 'amount'
    >
  > & {
    quantity?: DecimalInput | null;
    price?: DecimalInput | null;
    fees?: DecimalInput;
    amount?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...t };
  if ('quantity' in t) body.quantity = toWireDecimal(t.quantity);
  if ('price' in t) body.price = toWireDecimal(t.price);
  if ('fees' in t) body.fees = toWireDecimal(t.fees);
  if ('amount' in t) body.amount = toWireDecimal(t.amount);
  return body;
};

export const serializeCashflowInput = (
  c: Partial<Omit<Cashflow, 'id' | 'createdAt' | 'amount'>> & {
    amount?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...c };
  if ('amount' in c) body.amount = toWireDecimal(c.amount);
  return body;
};

export const serializeRecurringCashflowInput = (
  c: Partial<Omit<RecurringCashflow, 'id' | 'createdAt' | 'amount'>> & {
    amount?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...c };
  if ('amount' in c) body.amount = toWireDecimal(c.amount);
  return body;
};

export const serializeFXConversionInput = (
  f: Partial<
    Omit<
      FXConversion,
      'id' | 'createdAt' | 'fromAmount' | 'toAmount' | 'transactionCost'
    >
  > & {
    fromAmount?: DecimalInput;
    toAmount?: DecimalInput;
    transactionCost?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...f };
  if ('fromAmount' in f) body.fromAmount = toWireDecimal(f.fromAmount);
  if ('toAmount' in f) body.toAmount = toWireDecimal(f.toAmount);
  if ('transactionCost' in f)
    body.transactionCost = toWireDecimal(f.transactionCost);
  return body;
};

export const serializeRecurringFXConversionInput = (
  // No toAmount: a recurring template only carries the source amount + the two
  // currencies; the target amount is derived from the latest rate at generation.
  f: Partial<
    Omit<
      RecurringFXConversion,
      'id' | 'createdAt' | 'fromAmount' | 'transactionCost'
    >
  > & {
    fromAmount?: DecimalInput;
    transactionCost?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...f };
  if ('fromAmount' in f) body.fromAmount = toWireDecimal(f.fromAmount);
  if ('transactionCost' in f)
    body.transactionCost = toWireDecimal(f.transactionCost);
  return body;
};

export const serializeUserSettingsInput = (
  // `displayName: null` resets the user's custom name back to the email-prefix
  // fallback; the response type stays `string` because GET always returns a
  // resolved value.
  // `shiftRecurringSchedules` is a write-only flag — not part of UserSettings
  // but accepted by PATCH /user/settings alongside a timezone change.
  s: Partial<Omit<UserSettings, 'rPercentage' | 'displayName'>> & {
    rPercentage?: DecimalInput;
    displayName?: string | null;
    shiftRecurringSchedules?: boolean;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...s };
  if ('rPercentage' in s) body.rPercentage = toWireDecimal(s.rPercentage);
  return body;
};

export const serializePositionInput = (
  // manualPrice / manualPriceUpdatedAt are excluded entirely: the manual price
  // is only settable through its dedicated endpoint (NAV eviction rides it),
  // never through generic create/update.
  p: Partial<
    Omit<
      PositionRecord,
      | 'initialStopLoss'
      | 'currentStopLoss'
      | 'targetNavPercent'
      | 'manualPrice'
      | 'manualPriceUpdatedAt'
    >
  > & {
    initialStopLoss?: DecimalInput | null;
    currentStopLoss?: DecimalInput | null;
    targetNavPercent?: DecimalInput | null;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...p };
  if ('initialStopLoss' in p)
    body.initialStopLoss = serializeDecimalOrNull(
      parseDecimal(p.initialStopLoss),
    );
  if ('currentStopLoss' in p)
    body.currentStopLoss = serializeDecimalOrNull(
      parseDecimal(p.currentStopLoss),
    );
  if ('targetNavPercent' in p)
    body.targetNavPercent = serializeDecimalOrNull(
      parseDecimal(p.targetNavPercent),
    );
  return body;
};

// ── Admin panel (ADR-44 amendment; contract in API_CONTRACTS.md) ────────────
// The shallow Wire<T> mapper doesn't reach into nested objects, so the nested
// aiUsage shape is overridden explicitly.

export type WireAdminUserAiUsage = Wire<AdminUserAiUsage>;
export type WireAdminUserDetail = Omit<Wire<AdminUserDetail>, 'aiUsage'> & {
  aiUsage: WireAdminUserAiUsage;
};
export type WireAdminAiUsageRow = Wire<AdminAiUsageRow>;

export const parseAdminUserDetail = (
  w: WireAdminUserDetail,
): AdminUserDetail => ({
  ...w,
  aiUsage: {
    ...w.aiUsage,
    // Both are guaranteed non-null strings on the wire ("0" spend is genuine;
    // the cap floor always exists) — OrZero only normalises the type.
    spentUsd: parseDecimalOrZero(w.aiUsage.spentUsd),
    capUsd: parseDecimalOrZero(w.aiUsage.capUsd),
  },
});

export const parseAdminAiUsageRow = (
  w: WireAdminAiUsageRow,
): AdminAiUsageRow => ({
  ...w,
  spentUsd: parseDecimalOrZero(w.spentUsd),
  // Null for a past month (historical caps unknown) — stays null, never 0.
  capUsd: parseDecimal(w.capUsd),
});
