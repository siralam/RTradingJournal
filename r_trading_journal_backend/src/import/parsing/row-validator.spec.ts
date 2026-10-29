import { validateImportRows } from './row-validator';
import { ImportRowError } from '../import.constants';
import type {
  ParsedCsv,
  ParsedCsvRow,
  StagedImportRow,
} from './import-row.types';

const NOW = new Date('2026-06-13T00:00:00Z');

function wrap(cells: ParsedCsvRow['cells']): ParsedCsv {
  return {
    fields: [],
    rows: [{ rowNumber: 1, cells }],
    ignoredColumns: [],
    datesAreUtc: false,
  };
}

function validateOne(
  cells: ParsedCsvRow['cells'],
  timezone = 'UTC',
): StagedImportRow {
  return validateImportRows(wrap(cells), { timezone, now: NOW })[0];
}

const VALID = {
  date: '2024-01-15',
  symbol: 'AAPL',
  quantity: '10',
  price: '150.5',
} as const;

describe('validateImportRows — happy path', () => {
  it('produces a clean BUY row from sign-positive quantity', () => {
    const row = validateOne(VALID);
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('BUY');
    expect(row.quantity).toBe('10');
    expect(row.price).toBe('150.5');
    expect(row.symbol).toBe('AAPL');
    expect(row.assetType).toBe('STOCK'); // default
    expect(row.currency).toBe('USD'); // default
    expect(row.fees).toBe('0'); // default
  });

  it('applies defaults and upper-cases symbol + currency', () => {
    const row = validateOne({
      ...VALID,
      symbol: 'btc',
      currency: 'jpy',
      assetType: 'crypto',
    });
    expect(row.errors).toEqual([]);
    expect(row.symbol).toBe('BTC');
    expect(row.currency).toBe('JPY');
    expect(row.assetType).toBe('CRYPTO');
  });

  it('leading-zero-normalises a numeric exchange code (0700.HK → 700.HK)', () => {
    // The canonical form is staged, so the preview shows — and resolution/commit
    // use — 700.HK, not the padded 0700.HK the user typed.
    expect(validateOne({ ...VALID, symbol: '0700.HK' }).symbol).toBe('700.HK');
    expect(validateOne({ ...VALID, symbol: '0700' }).symbol).toBe('700');
    // A non-numeric ticker is untouched.
    expect(validateOne({ ...VALID, symbol: 'vod.l' }).symbol).toBe('VOD.L');
  });
});

describe('validateImportRows — date + timezone anchoring', () => {
  it('anchors a date-only row at noon of the import timezone', () => {
    // Noon in Asia/Tokyo (UTC+9) is 03:00 UTC the SAME calendar day.
    const row = validateOne(VALID, 'Asia/Tokyo');
    expect(row.errors).toEqual([]);
    expect(row.date).toBe('2024-01-15T03:00:00.000Z');
  });

  it('keeps the UTC calendar day equal to the local day for a far-west zone', () => {
    // America/Los_Angeles (UTC-8): noon local = 20:00 UTC, still Jan 15.
    const row = validateOne(VALID, 'America/Los_Angeles');
    expect(row.date).toBe('2024-01-15T20:00:00.000Z');
  });

  it('respects an explicit time component in the import timezone', () => {
    const row = validateOne(
      { ...VALID, date: '2024-01-15 09:30' },
      'America/New_York',
    );
    // 09:30 EST (UTC-5 in January) = 14:30 UTC.
    expect(row.date).toBe('2024-01-15T14:30:00.000Z');
  });

  it('accepts an ISO "T" separator and seconds', () => {
    const row = validateOne({ ...VALID, date: '2024-01-15T09:30:45' }, 'UTC');
    expect(row.date).toBe('2024-01-15T09:30:45.000Z');
  });

  it('flags a missing date', () => {
    const { date, ...noDate } = VALID;
    void date;
    const row = validateOne(noDate);
    expect(row.date).toBeNull();
    expect(row.errors).toContainEqual({
      code: ImportRowError.MISSING_DATE,
      field: 'date',
    });
  });

  it('rejects ambiguous slash formats', () => {
    const row = validateOne({ ...VALID, date: '03/04/2025' });
    expect(row.date).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_DATE_FORMAT);
  });

  it('rejects an impossible calendar date (Feb 30)', () => {
    const row = validateOne({ ...VALID, date: '2025-02-30' });
    expect(row.date).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_DATE_FORMAT);
  });

  it('rejects an out-of-range month', () => {
    const row = validateOne({ ...VALID, date: '2025-13-01' });
    expect(row.date).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_DATE_FORMAT);
  });

  it('rejects a future-dated row', () => {
    const row = validateOne({ ...VALID, date: '2099-01-01' });
    expect(row.date).toBeNull();
    expect(row.errors).toContainEqual({
      code: ImportRowError.FUTURE_DATE,
      field: 'date',
      value: '2099-01-01',
    });
  });
});

describe('validateImportRows — a `date (UTC)` file', () => {
  it('reads its times in UTC, whatever timezone the import was given', () => {
    const [row] = validateImportRows(
      { ...wrap({ ...VALID, date: '2024-01-15 09:30' }), datesAreUtc: true },
      { timezone: 'America/New_York', now: NOW },
    );
    expect(row.errors).toEqual([]);
    expect(row.date).toBe('2024-01-15T09:30:00.000Z');
  });

  it('anchors a date-only row at noon UTC, and checks the calendar in UTC', () => {
    const [dateOnly, bad] = validateImportRows(
      {
        ...wrap(VALID),
        rows: [
          { rowNumber: 1, cells: VALID },
          { rowNumber: 2, cells: { ...VALID, date: '2024-02-30 10:00' } },
        ],
        datesAreUtc: true,
      },
      { timezone: 'Asia/Tokyo', now: NOW },
    );
    expect(dateOnly.date).toBe('2024-01-15T12:00:00.000Z');
    expect(bad.errors.map((e) => e.code)).toEqual([
      ImportRowError.INVALID_DATE_FORMAT,
    ]);
  });
});

describe('validateImportRows — direction + quantity sign (§3)', () => {
  // A quantity below 1e-7 (e.g. 1 satoshi) must stay in plain digits:
  // decimal.js toString() would stage it as "1e-8", which the web rejects.
  it.each([
    ['0.00000001', undefined],
    ['-0.00000001', undefined],
    ['0.00000001', 'buy'],
    ['0.00000001', 'nonsense'],
  ])(
    'stages quantity %s (direction %s) without exponent notation',
    (quantity, direction) => {
      const row = validateOne({
        ...VALID,
        quantity,
        ...(direction ? { direction } : {}),
      });
      expect(row.quantity).toBe('0.00000001');
    },
  );

  it('treats a negative quantity (no direction) as SELL with positive magnitude', () => {
    const row = validateOne({ ...VALID, quantity: '-5' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('SELL');
    expect(row.quantity).toBe('5');
  });

  it('lets an explicit direction=sell win with a positive quantity', () => {
    const row = validateOne({ ...VALID, quantity: '5', direction: 'sell' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('SELL');
    expect(row.quantity).toBe('5');
  });

  it('accepts direction=sell with a negative quantity (sign agrees) as SELL', () => {
    const row = validateOne({ ...VALID, quantity: '-5', direction: 'sell' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('SELL');
    expect(row.quantity).toBe('5');
  });

  it('treats direction=long as BUY', () => {
    const row = validateOne({ ...VALID, quantity: '5', direction: 'long' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('BUY');
    expect(row.quantity).toBe('5');
  });

  it('treats direction=short as SELL (case-insensitive)', () => {
    const row = validateOne({ ...VALID, quantity: '5', direction: 'SHORT' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('SELL');
    expect(row.quantity).toBe('5');
  });

  it('accepts direction=short with a negative quantity as SELL', () => {
    const row = validateOne({ ...VALID, quantity: '-3', direction: 'short' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('SELL');
    expect(row.quantity).toBe('3');
  });

  it('flags DIRECTION_SIGN_CONFLICT when direction=buy but quantity is negative', () => {
    const row = validateOne({ ...VALID, quantity: '-5', direction: 'buy' });
    expect(row.quantity).toBeNull();
    expect(row.errors).toContainEqual({
      code: ImportRowError.DIRECTION_SIGN_CONFLICT,
      field: 'quantity',
      value: '-5',
    });
  });

  it('flags DIRECTION_SIGN_CONFLICT when direction=long but quantity is negative', () => {
    const row = validateOne({ ...VALID, quantity: '-5', direction: 'long' });
    expect(row.quantity).toBeNull();
    expect(row.errors).toContainEqual({
      code: ImportRowError.DIRECTION_SIGN_CONFLICT,
      field: 'quantity',
      value: '-5',
    });
  });

  it('flags an unrecognised direction word', () => {
    const row = validateOne({ ...VALID, direction: 'hold' });
    expect(row.errors).toContainEqual({
      code: ImportRowError.INVALID_DIRECTION,
      field: 'direction',
      value: 'hold',
    });
  });

  it('resolves direction=buy with a positive quantity to BUY', () => {
    const row = validateOne({ ...VALID, quantity: '7', direction: 'buy' });
    expect(row.errors).toEqual([]);
    expect(row.type).toBe('BUY');
    expect(row.quantity).toBe('7');
  });

  it('surfaces the magnitude (no sign-conflict) when the direction word is unrecognised and the quantity is negative', () => {
    const row = validateOne({ ...VALID, quantity: '-5', direction: 'hold' });
    // The invalid direction is flagged, but the negative sign does NOT also
    // raise DIRECTION_SIGN_CONFLICT — that conflict is reserved for a valid
    // BUY/LONG word. The magnitude is still surfaced for the preview.
    expect(row.type).toBeNull();
    expect(row.quantity).toBe('5');
    expect(row.errors).toContainEqual({
      code: ImportRowError.INVALID_DIRECTION,
      field: 'direction',
      value: 'hold',
    });
    expect(
      row.errors.some((e) => e.code === ImportRowError.DIRECTION_SIGN_CONFLICT),
    ).toBe(false);
  });

  it('flags a zero quantity', () => {
    const row = validateOne({ ...VALID, quantity: '0' });
    expect(row.quantity).toBeNull();
    expect(row.errors).toContainEqual({
      code: ImportRowError.ZERO_QUANTITY,
      field: 'quantity',
      value: '0',
    });
  });

  it('flags a non-numeric quantity', () => {
    const row = validateOne({ ...VALID, quantity: '1,000' });
    expect(row.quantity).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_QUANTITY);
  });

  it('flags a missing quantity', () => {
    const { quantity, ...noQty } = VALID;
    void quantity;
    const row = validateOne(noQty);
    expect(row.errors).toContainEqual({
      code: ImportRowError.MISSING_QUANTITY,
      field: 'quantity',
    });
  });
});

describe('validateImportRows — price / fees / currency / assetType', () => {
  it('flags a negative price', () => {
    const row = validateOne({ ...VALID, price: '-1' });
    expect(row.price).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.NEGATIVE_PRICE);
  });

  it('accepts price of exactly 0', () => {
    const row = validateOne({ ...VALID, price: '0' });
    expect(row.errors).toEqual([]);
    expect(row.price).toBe('0');
  });

  it('flags a missing price', () => {
    const { price, ...noPrice } = VALID;
    void price;
    const row = validateOne(noPrice);
    expect(row.errors).toContainEqual({
      code: ImportRowError.MISSING_PRICE,
      field: 'price',
    });
  });

  it('flags a negative fee but accepts a valid one', () => {
    expect(validateOne({ ...VALID, fees: '-1' }).errors[0].code).toBe(
      ImportRowError.NEGATIVE_FEES,
    );
    expect(validateOne({ ...VALID, fees: '2.5' }).fees).toBe('2.5');
  });

  it('flags an unsupported currency', () => {
    const row = validateOne({ ...VALID, currency: 'XYZ' });
    expect(row.currency).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_CURRENCY);
  });

  it('accepts the GBp pence token: currency stages as GBP, price + fees ÷100 exactly', () => {
    const row = validateOne({
      ...VALID,
      symbol: 'VOD.L',
      price: '431.7',
      fees: '150',
      currency: 'GBp',
    });
    expect(row.errors).toEqual([]);
    expect(row.currency).toBe('GBP');
    // Exact Decimal division — 431.7p is exactly £4.317, no float drift.
    expect(row.price).toBe('4.317');
    expect(row.fees).toBe('1.5');
  });

  it('treats the GBX spelling as pence too (any casing)', () => {
    for (const token of ['GBX', 'gbx']) {
      const row = validateOne({
        ...VALID,
        price: '250',
        currency: token,
      });
      expect(row.errors).toEqual([]);
      expect(row.currency).toBe('GBP');
      expect(row.price).toBe('2.5');
    }
  });

  it('does NOT scale real pounds — GBP/gbp casings are pounds, not pence', () => {
    // Uppercased, 'GBp' is indistinguishable from real pounds, so only the
    // exact 'GBp' casing (and GBX) may trigger the ÷100. A silent 100× error
    // hides behind this distinction.
    for (const token of ['GBP', 'gbp', 'Gbp']) {
      const row = validateOne({ ...VALID, price: '431.7', currency: token });
      expect(row.errors).toEqual([]);
      expect(row.currency).toBe('GBP');
      expect(row.price).toBe('431.7');
    }
  });

  it('a pence row with an invalid price stays flagged (no scaling of nothing)', () => {
    const row = validateOne({ ...VALID, price: '-1', currency: 'GBp' });
    expect(row.price).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.NEGATIVE_PRICE);
    expect(row.currency).toBe('GBP');
  });

  it('flags an invalid asset type', () => {
    const row = validateOne({ ...VALID, assetType: 'bond' });
    expect(row.assetType).toBeNull();
    expect(row.errors[0].code).toBe(ImportRowError.INVALID_ASSET_TYPE);
  });

  it('rejects assetType=custom with its own code — never silently defaults to STOCK (ADR-51)', () => {
    for (const raw of ['custom', 'CUSTOM', 'Custom']) {
      const row = validateOne({ ...VALID, assetType: raw });
      expect(row.assetType).toBeNull();
      expect(row.errors).toEqual([
        {
          code: ImportRowError.CUSTOM_ASSET_IMPORT_UNSUPPORTED,
          field: 'assetType',
          value: raw,
        },
      ]);
    }
  });

  it('accumulates multiple errors on one row', () => {
    const row = validateOne({
      date: 'nope',
      symbol: '',
      quantity: '0',
      price: '-1',
    });
    const codes = row.errors.map((e) => e.code);
    expect(codes).toContain(ImportRowError.INVALID_DATE_FORMAT);
    expect(codes).toContain(ImportRowError.MISSING_SYMBOL);
    expect(codes).toContain(ImportRowError.ZERO_QUANTITY);
    expect(codes).toContain(ImportRowError.NEGATIVE_PRICE);
  });
});
