import { describe, it, expect } from 'vitest';
import { Decimal, ZERO } from '../decimal';
import {
  computePositionSizeInR,
  computeRiskInR,
  computeRValue,
} from './rCalculator';

const D = (v: string | number) => new Decimal(v);

describe('computeRValue', () => {
  it('= NAV × rPercentage / 100', () => {
    expect(computeRValue(D(100000), D(1)).toFixed()).toBe('1000');
    expect(computeRValue(D(50000), D(2.5)).toFixed()).toBe('1250');
  });

  it('zero NAV or rPercentage yields zero', () => {
    expect(computeRValue(ZERO, D(1)).toFixed()).toBe('0');
    expect(computeRValue(D(100000), ZERO).toFixed()).toBe('0');
  });
});

describe('computeRiskInR', () => {
  const rValue = D(1000);
  const fx = D(1);

  it('simple long risk: (price − stop) × quantity × fx / rValue', () => {
    // (100 - 90) * 10 * 1 / 1000 = 0.1
    expect(computeRiskInR(D(100), D(90), D(10), fx, rValue)!.toFixed()).toBe(
      '0.1',
    );
  });

  it('preserves negative sign when price has moved past stop', () => {
    // (80 - 90) * 10 * 1 / 1000 = -0.1
    expect(computeRiskInR(D(80), D(90), D(10), fx, rValue)!.toFixed()).toBe(
      '-0.1',
    );
  });

  it('applies fx rate', () => {
    // (100 - 90) * 10 * 0.8 / 1000 = 0.08
    expect(
      computeRiskInR(D(100), D(90), D(10), D('0.8'), rValue)!.toFixed(),
    ).toBe('0.08');
  });

  it('returns null when stopLoss is null', () => {
    expect(computeRiskInR(D(100), null, D(10), fx, rValue)).toBeNull();
  });

  it('returns null when currentPrice is null or non-positive', () => {
    expect(computeRiskInR(null, D(90), D(10), fx, rValue)).toBeNull();
    expect(computeRiskInR(ZERO, D(90), D(10), fx, rValue)).toBeNull();
  });

  it('returns null when quantity ≤ 0', () => {
    expect(computeRiskInR(D(100), D(90), ZERO, fx, rValue)).toBeNull();
  });

  it('returns null when rValue ≤ 0', () => {
    expect(computeRiskInR(D(100), D(90), D(10), fx, ZERO)).toBeNull();
  });
});

describe('computePositionSizeInR', () => {
  const rValue = D(1000);
  const fx = D(1);

  it('= (initialEntry − initialStopLoss) × quantity × fx / rValue', () => {
    expect(
      computePositionSizeInR(D(100), D(90), D(10), fx, rValue)!.toFixed(),
    ).toBe('0.1');
  });

  it('returns null when initialStopLoss is null', () => {
    expect(computePositionSizeInR(D(100), null, D(10), fx, rValue)).toBeNull();
  });

  it('returns null when initialEntry is null or ≤ 0', () => {
    expect(computePositionSizeInR(null, D(90), D(10), fx, rValue)).toBeNull();
    expect(computePositionSizeInR(ZERO, D(90), D(10), fx, rValue)).toBeNull();
  });

  it('returns null when quantity ≤ 0 or rValue ≤ 0', () => {
    expect(computePositionSizeInR(D(100), D(90), ZERO, fx, rValue)).toBeNull();
    expect(computePositionSizeInR(D(100), D(90), D(10), fx, ZERO)).toBeNull();
  });
});
