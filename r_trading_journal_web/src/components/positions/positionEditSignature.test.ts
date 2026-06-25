import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import {
  positionEditSignature,
  type PositionEditableFields,
} from './positionEditSignature';

const base: PositionEditableFields = {
  entryDateTime: new Date('2026-03-15T00:00:00.000Z'),
  tags: ['t-b', 't-a'],
  initialStopLoss: new Decimal('140'),
  currentStopLoss: new Decimal('150'),
  benchmark: 'SPY',
  targetNavPercent: new Decimal('12.34'),
  remarks: 'note',
};

describe('positionEditSignature', () => {
  it('is stable for identical inputs', () => {
    expect(positionEditSignature(base)).toBe(
      positionEditSignature({ ...base }),
    );
  });

  it('is order-independent in tags (set equality)', () => {
    expect(positionEditSignature({ ...base, tags: ['t-a', 't-b'] })).toBe(
      positionEditSignature({ ...base, tags: ['t-b', 't-a'] }),
    );
  });

  it('does not mutate the caller’s tags array', () => {
    const tags = ['t-b', 't-a'];
    positionEditSignature({ ...base, tags });
    expect(tags).toEqual(['t-b', 't-a']);
  });

  it('changes when any single field changes', () => {
    const sig = positionEditSignature(base);
    expect(positionEditSignature({ ...base, remarks: 'changed' })).not.toBe(
      sig,
    );
    expect(positionEditSignature({ ...base, benchmark: 'QQQ' })).not.toBe(sig);
    expect(
      positionEditSignature({ ...base, targetNavPercent: new Decimal('20') }),
    ).not.toBe(sig);
    expect(positionEditSignature({ ...base, tags: ['t-a'] })).not.toBe(sig);
    expect(
      positionEditSignature({
        ...base,
        entryDateTime: new Date('2026-03-16T00:00:00.000Z'),
      }),
    ).not.toBe(sig);
    expect(
      positionEditSignature({ ...base, initialStopLoss: new Decimal('141') }),
    ).not.toBe(sig);
    expect(
      positionEditSignature({ ...base, currentStopLoss: new Decimal('151') }),
    ).not.toBe(sig);
  });

  it('treats decimally-equal stop losses as equal (1.50 == 1.5)', () => {
    expect(
      positionEditSignature({ ...base, initialStopLoss: new Decimal('1.50') }),
    ).toBe(
      positionEditSignature({ ...base, initialStopLoss: new Decimal('1.5') }),
    );
  });

  it('distinguishes null from a value (never collapses to 0)', () => {
    const withNulls = positionEditSignature({
      ...base,
      entryDateTime: null,
      initialStopLoss: null,
      currentStopLoss: null,
      benchmark: null,
      targetNavPercent: null,
    });
    const withZero = positionEditSignature({
      ...base,
      initialStopLoss: new Decimal('0'),
    });
    expect(withNulls).not.toBe(positionEditSignature(base));
    // A genuine "0" stop loss must NOT match a null one.
    expect(withZero).not.toBe(
      positionEditSignature({ ...base, initialStopLoss: null }),
    );
  });
});
