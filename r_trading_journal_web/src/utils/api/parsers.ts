import {
  Transaction,
  Cashflow,
  RecurringCashflow,
  FXConversion,
  RecurringFXConversion,
  UserSettings,
  PositionRecord,
} from '../../types';
import {
  parseDecimal,
  parseDecimalOrZero,
  serializeDecimal,
  serializeDecimalOrNull,
  Decimal,
} from '../decimal';

// Wire shapes — raw JSON as returned by the backend (decimal fields as strings).

export interface WireTransaction {
  id: string;
  positionId: string;
  type: Transaction['type'];
  ticker: string;
  assetType: Transaction['assetType'];
  date: string;
  quantity?: string | null;
  price?: string | null;
  fees: string;
  amount: string;
  remarks?: string;
  tags: string[];
  createdAt: string;
}

export interface WireCashflow {
  id: string;
  type: Cashflow['type'];
  date: string;
  currency: string;
  amount: string;
  remarks?: string;
  tags: string[];
  createdAt: string;
  recurringCashflowId?: string;
}

export interface WireRecurringCashflow {
  id: string;
  type: RecurringCashflow['type'];
  currency: string;
  amount: string;
  remarks?: string;
  tags: string[];
  frequency: RecurringCashflow['frequency'];
  interval: number;
  startDate: string;
  endType: RecurringCashflow['endType'];
  endCount?: number;
  endDate?: string;
  isActive: boolean;
  createdAt: string;
  lastGeneratedDate?: string;
  remainingCount?: number | null;
}

export interface WireFXConversion {
  id: string;
  date: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCostCurrency: string;
  transactionCost: string;
  remarks?: string;
  tags: string[];
  createdAt: string;
  recurringFXConversionId?: string;
}

export interface WireRecurringFXConversion {
  id: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCostCurrency: string;
  transactionCost: string;
  remarks?: string;
  tags: string[];
  frequency: RecurringFXConversion['frequency'];
  interval: number;
  startDate: string;
  endType: RecurringFXConversion['endType'];
  endCount?: number;
  endDate?: string;
  isActive: boolean;
  createdAt: string;
  lastGeneratedDate?: string;
}

export interface WireUserSettings {
  currency: string;
  rPercentage: string;
  includeFXInPerformance?: boolean;
  subscriptionTier?: 'FREE' | 'PREMIUM';
  preferredLanguage?: string | null;
}

export interface WirePositionRecord {
  id: string;
  ticker: string;
  assetType: PositionRecord['assetType'];
  exchange: string;
  currency: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: string | null;
  currentStopLoss: string | null;
  tags: string[];
  remarks: string;
  coinGeckoId: string | null;
  exchangeId: string | null;
  finnhubSymbolId: string | null;
  createdAt: string;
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
  toAmount: parseDecimalOrZero(w.toAmount),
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
  f: Partial<
    Omit<
      RecurringFXConversion,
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

export const serializeUserSettingsInput = (
  s: Partial<Omit<UserSettings, 'rPercentage'>> & {
    rPercentage?: DecimalInput;
  },
): Record<string, unknown> => {
  const body: Record<string, unknown> = { ...s };
  if ('rPercentage' in s) body.rPercentage = toWireDecimal(s.rPercentage);
  return body;
};

export const serializePositionInput = (
  p: Partial<Omit<PositionRecord, 'initialStopLoss' | 'currentStopLoss'>> & {
    initialStopLoss?: DecimalInput | null;
    currentStopLoss?: DecimalInput | null;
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
  return body;
};
