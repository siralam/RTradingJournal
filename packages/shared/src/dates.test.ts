import { describe, it, expect } from 'vitest';
import {
  BENCHMARK_BASELINE_BUFFER_DAYS,
  shiftDay,
  todayUtcDay,
} from './dates.js';

describe('todayUtcDay', () => {
  it('uses UTC (not local) for today — east-of-Greenwich evenings must not produce a future day', () => {
    // 03:30 HKT on 12 Jun is 19:30 UTC on 11 JUN — the answer is the UTC day.
    expect(todayUtcDay(new Date('2026-06-11T19:30:00.000Z'))).toBe(
      '2026-06-11',
    );
  });
});

describe('shiftDay', () => {
  it('steps UTC days across month boundaries', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2026-01-01', -BENCHMARK_BASELINE_BUFFER_DAYS)).toBe(
      '2025-12-25',
    );
  });
});
