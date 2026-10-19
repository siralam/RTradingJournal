import { describe, it, expect } from 'vitest';
import {
  parseDecimal,
  parseDecimalOrZero,
  serializeDecimal,
  serializeDecimalOrNull,
  formatDecimal,
  formatCurrency,
  formatPercent,
  Decimal,
} from './decimal';
import { Decimal as SharedDecimal } from '@rtj/shared';

// ───────────────────────────────────────────────────────────────
// parseDecimal — String → Decimal
// ───────────────────────────────────────────────────────────────

describe('parseDecimal', () => {
  it('returns null for null / undefined / empty string', () => {
    expect(parseDecimal(null)).toBeNull();
    expect(parseDecimal(undefined)).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });

  it('returns null (and does not throw) for invalid input', () => {
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('1.2.3')).toBeNull();
  });

  it('rejects scientific notation (wire contract: plain fixed-notation only)', () => {
    expect(parseDecimal('1e5')).toBeNull();
    expect(parseDecimal('1E5')).toBeNull();
    expect(parseDecimal('1.5e-3')).toBeNull();
    expect(parseDecimal('1.5E-3')).toBeNull();
  });

  it('passes through an existing Decimal instance (identity)', () => {
    const d = new Decimal('42.5');
    expect(parseDecimal(d)).toBe(d);
  });

  it.each([
    ['0', '0'],
    ['0.00', '0'],
    ['0.0000000001', '0.0000000001'],
    ['0.01', '0.01'],
    ['1.00', '1'],
    ['123.45', '123.45'],
    ['1234.56', '1234.56'],
    ['1234567.89', '1234567.89'],
    ['1234567.8900', '1234567.89'],
    ['-1234.56', '-1234.56'],
  ])(
    'parseDecimal(%p) → Decimal of value %p (fixed notation)',
    (input, expected) => {
      const result = parseDecimal(input);
      expect(result).not.toBeNull();
      expect(result!.toFixed()).toBe(expected);
    },
  );

  it('accepts numeric (legacy) input', () => {
    expect(parseDecimal(123.45)!.toFixed()).toBe('123.45');
    expect(parseDecimal(0)!.toFixed()).toBe('0');
  });
});

describe('parseDecimalOrZero', () => {
  it('defaults null / undefined / empty string to zero', () => {
    expect(parseDecimalOrZero(null).toFixed()).toBe('0');
    expect(parseDecimalOrZero(undefined).toFixed()).toBe('0');
    expect(parseDecimalOrZero('').toFixed()).toBe('0');
  });

  it('parses a valid string unchanged', () => {
    expect(parseDecimalOrZero('7.77').toFixed()).toBe('7.77');
  });
});

// ───────────────────────────────────────────────────────────────
// serializeDecimal — Decimal → canonical wire string
// ───────────────────────────────────────────────────────────────

describe('serializeDecimal', () => {
  it.each([
    ['0', '0'],
    ['0.01', '0.01'],
    ['0.0000000001', '0.0000000001'], // must NOT use scientific notation
    ['1', '1'],
    ['123.45', '123.45'],
    ['1234.56', '1234.56'],
    ['1234567.89', '1234567.89'],
    ['-1234.56', '-1234.56'],
  ])('Decimal(%p).serializeDecimal → %p', (input, expected) => {
    expect(serializeDecimal(new Decimal(input))).toBe(expected);
  });

  it('never emits scientific notation even for very small/large values', () => {
    expect(serializeDecimal(new Decimal('1e-20'))).toBe(
      '0.00000000000000000001',
    );
    expect(serializeDecimal(new Decimal('1e20'))).toBe('100000000000000000000');
  });
});

describe('serializeDecimalOrNull', () => {
  it('returns null for null / undefined', () => {
    expect(serializeDecimalOrNull(null)).toBeNull();
    expect(serializeDecimalOrNull(undefined)).toBeNull();
  });

  it('serializes a Decimal normally', () => {
    expect(serializeDecimalOrNull(new Decimal('1.23'))).toBe('1.23');
  });
});

// ───────────────────────────────────────────────────────────────
// formatDecimal — Decimal → display string
// ───────────────────────────────────────────────────────────────

describe('formatDecimal — null / empty handling', () => {
  it("returns '--' for null / undefined / empty string", () => {
    expect(formatDecimal(null)).toBe('--');
    expect(formatDecimal(undefined)).toBe('--');
    expect(formatDecimal('')).toBe('--');
  });
});

describe('formatDecimal — minDp / maxDp / trailing zeros', () => {
  // Defaults: minDp=0, maxDp=8, grouping=true, showPositiveSign=false
  it.each<[string, Parameters<typeof formatDecimal>[1], string]>([
    // value, options, expected
    ['0', undefined, '0'],
    ['0', { minDp: 2, maxDp: 2 }, '0.00'],
    ['0.00', undefined, '0'],
    ['0.00', { minDp: 2, maxDp: 2 }, '0.00'],

    // Very small number: default maxDp=8 rounds it away; raise maxDp to keep it.
    ['0.0000000001', undefined, '0'],
    ['0.0000000001', { maxDp: 10 }, '0.0000000001'],
    ['0.0000000001', { minDp: 10, maxDp: 10 }, '0.0000000001'],

    ['0.01', undefined, '0.01'],
    ['0.01', { minDp: 2, maxDp: 2 }, '0.01'],

    ['1.00', undefined, '1'],
    ['1.00', { minDp: 2, maxDp: 2 }, '1.00'],
    ['1', { minDp: 2, maxDp: 2 }, '1.00'],

    ['123.45', { minDp: 2, maxDp: 2 }, '123.45'],
    ['123.45', { minDp: 0, maxDp: 8 }, '123.45'],

    // Grouping defaults on.
    ['1234.56', { minDp: 2, maxDp: 2 }, '1,234.56'],
    ['1234567.89', { minDp: 2, maxDp: 2 }, '1,234,567.89'],

    // Trailing zeros: preserved when minDp demands them, stripped beyond minDp up to maxDp.
    ['1234567.8900', { minDp: 4, maxDp: 4 }, '1,234,567.8900'],
    ['1234567.8900', { minDp: 2, maxDp: 4 }, '1,234,567.89'],
    ['1234567.8900', { minDp: 0, maxDp: 4 }, '1,234,567.89'],

    // minDp forces padding.
    ['1.2', { minDp: 4, maxDp: 4 }, '1.2000'],

    // maxDp < input dp → rounds.
    ['1234567.8956', { minDp: 2, maxDp: 2 }, '1,234,567.90'],
  ])('formatDecimal(%p, %o) → %p', (value, options, expected) => {
    expect(formatDecimal(value, options)).toBe(expected);
  });
});

describe('formatDecimal — grouping separator', () => {
  it('adds grouping by default', () => {
    expect(formatDecimal('1234567.89', { minDp: 2, maxDp: 2 })).toBe(
      '1,234,567.89',
    );
  });

  it('omits grouping when grouping=false', () => {
    expect(
      formatDecimal('1234567.89', { minDp: 2, maxDp: 2, grouping: false }),
    ).toBe('1234567.89');
  });

  it('handles negative values with grouping', () => {
    expect(formatDecimal('-1234567.89', { minDp: 2, maxDp: 2 })).toBe(
      '-1,234,567.89',
    );
  });
});

describe('formatDecimal — rounding', () => {
  it('rounds HALF_UP by default', () => {
    expect(formatDecimal('0.125', { minDp: 2, maxDp: 2 })).toBe('0.13');
    expect(formatDecimal('0.124', { minDp: 2, maxDp: 2 })).toBe('0.12');
  });

  it('respects an explicit rounding mode', () => {
    expect(
      formatDecimal('0.125', {
        minDp: 2,
        maxDp: 2,
        rounding: Decimal.ROUND_DOWN,
      }),
    ).toBe('0.12');
  });
});

describe('formatDecimal — showPositiveSign', () => {
  it('prepends + for positive non-zero values', () => {
    expect(formatDecimal('1.5', { showPositiveSign: true })).toBe('+1.5');
  });

  it('does not prepend + for zero', () => {
    expect(
      formatDecimal('0', { minDp: 2, maxDp: 2, showPositiveSign: true }),
    ).toBe('0.00');
  });

  it('does not touch negative values', () => {
    expect(formatDecimal('-1.5', { showPositiveSign: true })).toBe('-1.5');
  });
});

// ───────────────────────────────────────────────────────────────
// formatDecimal — abbreviation
// ───────────────────────────────────────────────────────────────

describe('formatDecimal — abbreviation', () => {
  it('default (empty abbreviate array) does not abbreviate', () => {
    expect(formatDecimal(1_500_000)).toBe('1,500,000');
    expect(formatDecimal(1_500_000, { abbreviate: [] })).toBe('1,500,000');
  });

  it('values below 1K pass through unabbreviated', () => {
    expect(formatDecimal(999, { abbreviate: ['K', 'M', 'B', 'T'] })).toBe(
      '999',
    );
    expect(formatDecimal(0, { abbreviate: ['K', 'M', 'B', 'T'] })).toBe('0');
  });

  it('picks the largest allowed unit whose threshold is met', () => {
    const units = ['K', 'M', 'B', 'T'] as const;
    expect(formatDecimal(1_500, { abbreviate: units, maxDp: 1 })).toBe('1.5K');
    expect(formatDecimal(1_500_000, { abbreviate: units, maxDp: 1 })).toBe(
      '1.5M',
    );
    expect(formatDecimal(2_500_000_000, { abbreviate: units, maxDp: 1 })).toBe(
      '2.5B',
    );
    expect(
      formatDecimal(1_200_000_000_000, { abbreviate: units, maxDp: 1 }),
    ).toBe('1.2T');
  });

  it('restricts to the units the caller allows (skips larger unit if excluded)', () => {
    expect(formatDecimal(1_500_000, { abbreviate: ['K'], maxDp: 0 })).toBe(
      '1,500K',
    );
    expect(formatDecimal(1_500_000, { abbreviate: ['M'], maxDp: 1 })).toBe(
      '1.5M',
    );
  });

  it('abbreviates by absolute value and preserves the sign', () => {
    expect(formatDecimal(-1_500_000, { abbreviate: ['M'], maxDp: 1 })).toBe(
      '-1.5M',
    );
  });

  it('respects minDp / maxDp on the scaled value', () => {
    expect(
      formatDecimal(1_234_567, { abbreviate: ['M'], minDp: 2, maxDp: 2 }),
    ).toBe('1.23M');
    expect(
      formatDecimal(1_500_000, { abbreviate: ['M'], minDp: 2, maxDp: 2 }),
    ).toBe('1.50M');
  });

  it('showPositiveSign prepends + after abbreviation', () => {
    expect(
      formatDecimal(1_500_000, {
        abbreviate: ['M'],
        maxDp: 1,
        showPositiveSign: true,
      }),
    ).toBe('+1.5M');
  });
});

// ───────────────────────────────────────────────────────────────
// formatCurrency
// ───────────────────────────────────────────────────────────────

describe('formatCurrency', () => {
  it("returns '--' for null / undefined", () => {
    expect(formatCurrency(null)).toBe('--');
    expect(formatCurrency(undefined)).toBe('--');
  });

  it('defaults to the ISO 4217 minor unit (USD/HKD = 2 dp)', () => {
    expect(formatCurrency('1234.5')).toBe('$1,234.50');
    expect(formatCurrency('1234.567')).toBe('$1,234.57');
    // HKD is also a 2-dp currency.
    expect(formatCurrency('1234.5', 'HKD')).toMatch(/^HK\$1,234\.50$/);
  });

  it('uses 0 dp for a zero-minor-unit currency (JPY)', () => {
    // 1234.5 rounds HALF_UP to 1235; no decimal point at all, ¥ symbol.
    expect(formatCurrency('1234.5', 'JPY')).toMatch(/^¥1,235$/);
  });

  it('honours an explicit dp override (e.g. a precise price)', () => {
    expect(formatCurrency('0.00001234', 'USD', { maxDp: 8 })).toBe(
      '$0.00001234',
    );
  });

  it('places the minus sign before the symbol for negatives', () => {
    expect(formatCurrency('-1234.56')).toBe('-$1,234.56');
  });

  it('places a positive sign before the symbol when requested', () => {
    expect(formatCurrency('1234.56', 'USD', { showPositiveSign: true })).toBe(
      '+$1,234.56',
    );
  });

  it('handles non-USD currencies (uses Intl for the symbol)', () => {
    // Symbol varies by engine/locale data; assert the shape rather than exact text.
    const formatted = formatCurrency('1234.56', 'HKD');
    expect(formatted).toMatch(/1,234\.56$/);
    expect(formatted).not.toBe('--');
  });

  it('passes abbreviation through to positive values', () => {
    expect(
      formatCurrency(1_500_000, 'USD', {
        abbreviate: ['M'],
        minDp: 1,
        maxDp: 1,
      }),
    ).toBe('$1.5M');
  });

  it('places the minus sign before the symbol on abbreviated negatives', () => {
    expect(
      formatCurrency(-1_500_000, 'USD', {
        abbreviate: ['M'],
        minDp: 1,
        maxDp: 1,
      }),
    ).toBe('-$1.5M');
  });
});

// ───────────────────────────────────────────────────────────────
// formatPercent
// ───────────────────────────────────────────────────────────────

describe('formatPercent', () => {
  it("returns '--' for null / undefined", () => {
    expect(formatPercent(null)).toBe('--');
    expect(formatPercent(undefined)).toBe('--');
  });

  it('defaults to minDp=2, maxDp=2, showPositiveSign=true', () => {
    expect(formatPercent('12.34')).toBe('+12.34%');
    expect(formatPercent('5')).toBe('+5.00%');
  });

  it('rounds to 2dp by default', () => {
    expect(formatPercent('12.3456')).toBe('+12.35%');
  });

  it('omits + for zero', () => {
    expect(formatPercent('0')).toBe('0.00%');
  });

  it('formats negatives with a minus (no + prefix)', () => {
    expect(formatPercent('-5')).toBe('-5.00%');
  });

  it('honours explicit showPositiveSign=false', () => {
    expect(formatPercent('12.34', { showPositiveSign: false })).toBe('12.34%');
  });

  it('honours explicit maxDp override', () => {
    expect(formatPercent('12.3456', { minDp: 4, maxDp: 4 })).toBe('+12.3456%');
  });
});

// The web must compute with the SAME class and setting as the backend: both
// come from packages/shared. A second decimal.js copy (one exists in
// node_modules for jsdom) would be a second class without the setting.
describe('the web Decimal', () => {
  it('is the shared package class', () => {
    expect(Decimal).toBe(SharedDecimal);
  });

  it('uses the shared setting (precision 50, half up)', () => {
    expect(Decimal.precision).toBe(50);
    expect(Decimal.rounding).toBe(Decimal.ROUND_HALF_UP);
    expect(new Decimal(1).div(3).toString()).toBe(`0.${'3'.repeat(50)}`);
  });
});
