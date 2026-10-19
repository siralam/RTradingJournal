import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  composeEntitlements,
  ENTITLEMENT_KEYS,
  validateEntitlements,
} from './entitlements.catalog';

describe('composeEntitlements', () => {
  const cap = (m: Map<string, unknown>) =>
    (m.get(ENTITLEMENT_KEYS.AI_MONTHLY_USD_CAP) as Prisma.Decimal).toString();
  const admin = (m: Map<string, unknown>) =>
    m.get(ENTITLEMENT_KEYS.ACCESS_ADMIN) as boolean;
  const premium = (m: Map<string, unknown>) =>
    m.get(ENTITLEMENT_KEYS.FEATURES_PREMIUM) as boolean;

  it('returns the default floor when the user holds no roles', () => {
    const eff = composeEntitlements([]);
    expect(cap(eff)).toBe('0.2');
    expect(admin(eff)).toBe(false);
    expect(premium(eff)).toBe(false);
  });

  it('a no-op role (empty entitlements) keeps the floor', () => {
    const eff = composeEntitlements([{}]);
    expect(cap(eff)).toBe('0.2');
    expect(admin(eff)).toBe(false);
  });

  it('takes the MAX decimal cap across multiple roles', () => {
    const eff = composeEntitlements([
      { 'ai.monthlyUsdCap': '5' },
      { 'ai.monthlyUsdCap': '100' },
    ]);
    expect(cap(eff)).toBe('100');
  });

  it('a role below the floor never lowers the cap', () => {
    const eff = composeEntitlements([{ 'ai.monthlyUsdCap': '0.05' }]);
    expect(cap(eff)).toBe('0.2');
  });

  it('ORs boolean entitlements across roles', () => {
    const eff = composeEntitlements([
      { 'access.admin': false, 'features.premium': false },
      { 'access.admin': true },
    ]);
    expect(admin(eff)).toBe(true);
    expect(premium(eff)).toBe(false);
  });

  it('ignores malformed / non-decimal values (cannot lower the floor)', () => {
    const eff = composeEntitlements([
      { 'ai.monthlyUsdCap': 'not-a-number' },
      { 'ai.monthlyUsdCap': '-9' },
      { 'ai.monthlyUsdCap': null },
    ]);
    expect(cap(eff)).toBe('0.2');
  });

  it('tolerates a numeric (non-string) stored value defensively', () => {
    const eff = composeEntitlements([{ 'ai.monthlyUsdCap': 7 }]);
    expect(cap(eff)).toBe('7');
  });

  it('ignores unknown keys present in a role', () => {
    const eff = composeEntitlements([{ 'totally.unknown': '999' }]);
    expect(cap(eff)).toBe('0.2');
  });
});

describe('validateEntitlements', () => {
  it('accepts a valid mixed object and returns it normalized', () => {
    const out = validateEntitlements({
      'ai.monthlyUsdCap': '100',
      'access.admin': true,
    });
    expect(out).toEqual({ 'ai.monthlyUsdCap': '100', 'access.admin': true });
  });

  it('accepts an empty object (no-op role)', () => {
    expect(validateEntitlements({})).toEqual({});
  });

  it('rejects an unknown key', () => {
    expect(() => validateEntitlements({ 'ai.unlimited': true })).toThrow(
      BadRequestException,
    );
  });

  it('rejects a non-object', () => {
    expect(() => validateEntitlements([])).toThrow(BadRequestException);
    expect(() => validateEntitlements(null)).toThrow(BadRequestException);
    expect(() => validateEntitlements('x')).toThrow(BadRequestException);
  });

  it('rejects a decimal entitlement given as a number (contract = string)', () => {
    expect(() => validateEntitlements({ 'ai.monthlyUsdCap': 100 })).toThrow(
      BadRequestException,
    );
  });

  it('rejects a decimal entitlement in scientific notation', () => {
    expect(() => validateEntitlements({ 'ai.monthlyUsdCap': '1e2' })).toThrow(
      BadRequestException,
    );
  });

  it('rejects a negative cap', () => {
    expect(() => validateEntitlements({ 'ai.monthlyUsdCap': '-1' })).toThrow(
      BadRequestException,
    );
  });

  it('rejects a boolean entitlement given as a string', () => {
    expect(() => validateEntitlements({ 'access.admin': 'true' })).toThrow(
      BadRequestException,
    );
  });
});
