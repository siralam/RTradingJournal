/* eslint-disable no-restricted-syntax -- this spec checks Prisma's own Decimal on purpose */
import { Prisma } from '@prisma/client';
// Loaded for its side effect: PrismaService must give Prisma's copy our setting.
import '../prisma/prisma.service';
import { Decimal, isPlainDecimalString, serializeDecimal } from './decimal';

// One third written out to 50 significant digits.
const THIRD_50 = `0.${'3'.repeat(50)}`;

describe('the shared Decimal setting', () => {
  it('uses precision 50 and rounds half up', () => {
    expect(Decimal.precision).toBe(50);
    expect(Decimal.rounding).toBe(Decimal.ROUND_HALF_UP);
    expect(new Decimal(1).div(3).toString()).toBe(THIRD_50);
  });

  // A number read from the database is an instance of Prisma's own copy of
  // decimal.js. It must compute exactly like ours, whichever side of the
  // operation it is on.
  it("gives Prisma's copy the same setting once PrismaService is loaded", () => {
    expect(Prisma.Decimal.precision).toBe(50);
    expect(Prisma.Decimal.rounding).toBe(Decimal.ROUND_HALF_UP);
    const fromDb = new Prisma.Decimal(1);
    expect(fromDb.div(new Decimal(3)).toString()).toBe(THIRD_50);
    expect(new Decimal(1).div(new Prisma.Decimal(3)).toString()).toBe(THIRD_50);
  });
});

describe('serializeDecimal', () => {
  it('fills all 20 decimal places of a never-ending quotient', () => {
    // At precision 20, 1000/3 kept only 17 decimal places; this pins the
    // wire output of the precision-50 setting.
    expect(serializeDecimal(new Decimal(1000).div(3))).toBe(
      `333.${'3'.repeat(20)}`,
    );
  });

  it('never uses exponent notation', () => {
    for (const v of ['0.00000005', '0.00000001', '-0.0000001', '1e21']) {
      const out = serializeDecimal(new Decimal(v));
      expect(isPlainDecimalString(out)).toBe(true);
    }
    expect(serializeDecimal(new Decimal('0.00000005'))).toBe('0.00000005');
  });

  it('drops trailing zeros and rounds tiny dust to "0"', () => {
    expect(serializeDecimal(new Decimal('1.50000'))).toBe('1.5');
    expect(serializeDecimal(new Decimal('1e-25'))).toBe('0');
  });

  it('keeps null as null', () => {
    expect(serializeDecimal(null)).toBeNull();
  });
});
