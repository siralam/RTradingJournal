import { describe, it, expect } from 'vitest';
import {
  parseTransaction,
  parsePositionRecord,
  serializeTransactionInput,
  serializePositionInput,
  serializeCashflowInput,
  WireTransaction,
  WirePositionRecord,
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
  coinGeckoId: null,
  exchangeId: null,
  finnhubSymbolId: null,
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
