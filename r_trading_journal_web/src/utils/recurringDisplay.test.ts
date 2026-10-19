import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import {
  frequencyLabel,
  scheduleSubLabel,
  endConditionDisplay,
  type RecurringScheduleLike,
} from './recurringDisplay';

// Echo `t`: returns the key (with serialized options) so we can assert which
// branch ran and what was interpolated, without booting i18next.
const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as unknown as TFunction;

// The helpers take the structural `RecurringScheduleLike` (shared by recurring
// cashflows AND recurring FX conversions), so the test exercises that shape.
function rec(overrides: Partial<RecurringScheduleLike>): RecurringScheduleLike {
  return {
    frequency: 'MONTHLY',
    interval: 1,
    endType: 'NEVER',
    ...overrides,
  };
}

describe('frequencyLabel', () => {
  it('maps each frequency enum to its i18n key', () => {
    expect(frequencyLabel(rec({ frequency: 'DAILY' }), t)).toBe(
      'recurring.daily',
    );
    expect(frequencyLabel(rec({ frequency: 'WEEKLY' }), t)).toBe(
      'recurring.weekly',
    );
    expect(frequencyLabel(rec({ frequency: 'MONTHLY' }), t)).toBe(
      'recurring.monthly',
    );
    expect(frequencyLabel(rec({ frequency: 'YEARLY' }), t)).toBe(
      'recurring.yearly',
    );
  });
});

describe('scheduleSubLabel', () => {
  it('uses the singular key when interval is 1', () => {
    expect(
      scheduleSubLabel(rec({ frequency: 'MONTHLY', interval: 1 }), t),
    ).toBe('recurring.everyMonth');
  });

  it('uses the plural key with the interval count when interval > 1', () => {
    expect(
      scheduleSubLabel(rec({ frequency: 'MONTHLY', interval: 3 }), t),
    ).toBe('recurring.everyMonths:{"count":3}');
  });
});

describe('endConditionDisplay', () => {
  it('NEVER → neutral "never ends", no title', () => {
    const d = endConditionDisplay(rec({ endType: 'NEVER' }), t, 'UTC');
    expect(d.kind).toBe('never');
    expect(d.label).toBe('recurring.neverEnds');
    expect(d.title).toBeUndefined();
  });

  it('ON_DATE → date label (non-empty), not an em-dash', () => {
    const d = endConditionDisplay(
      rec({ endType: 'ON_DATE', endDate: '2027-03-15T00:00:00.000Z' }),
      t,
      'UTC',
    );
    expect(d.kind).toBe('date');
    expect(d.label).not.toBe('—');
    expect(d.label.length).toBeGreaterThan(0);
  });

  it('ON_DATE with no endDate → em-dash (no crash)', () => {
    const d = endConditionDisplay(rec({ endType: 'ON_DATE' }), t, 'UTC');
    expect(d.kind).toBe('date');
    expect(d.label).toBe('—');
  });

  it('AFTER_COUNT with remaining → "remaining / total" + full-phrase title', () => {
    const d = endConditionDisplay(
      rec({ endType: 'AFTER_COUNT', endCount: 12, remainingCount: 3 }),
      t,
      'UTC',
    );
    expect(d.kind).toBe('count');
    expect(d.label).toBe('3 / 12');
    expect(d.title).toContain('recurring.endsAfterCountWithRemaining');
    expect(d.title).toContain('"remaining":3');
    expect(d.title).toContain('"total":12');
  });

  it('AFTER_COUNT without remaining → "{count} times"', () => {
    const d = endConditionDisplay(
      rec({ endType: 'AFTER_COUNT', endCount: 12, remainingCount: null }),
      t,
      'UTC',
    );
    expect(d.kind).toBe('count');
    expect(d.label).toBe('recurring.timesCount:{"count":12}');
    expect(d.title).toBe('recurring.endsAfterCount:{"count":12}');
  });

  it('AFTER_COUNT missing endCount → em-dash guard (no empty interpolation)', () => {
    const d = endConditionDisplay(rec({ endType: 'AFTER_COUNT' }), t, 'UTC');
    expect(d.kind).toBe('count');
    expect(d.label).toBe('—');
  });
});
