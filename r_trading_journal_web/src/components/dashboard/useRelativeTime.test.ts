import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts && 'count' in opts ? `${k} ${String(opts.count)}` : k,
  }),
}));

import { useRelativeTime } from './useRelativeTime';

const NOW = new Date('2026-06-11T12:00:00.000Z').getTime();
const minutes = (n: number) => n * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useRelativeTime', () => {
  const renderAt = (timestamp: number | undefined) =>
    renderHook(() => useRelativeTime(timestamp)).result.current;

  it('returns null for an absent timestamp (0 = never fetched)', () => {
    expect(renderAt(0)).toBeNull();
    expect(renderAt(undefined)).toBeNull();
  });

  it('says "just now" under a minute, including negative elapsed (clock skew)', () => {
    expect(renderAt(NOW - 30_000)).toBe('dashboard.justNow');
    expect(renderAt(NOW + 30_000)).toBe('dashboard.justNow');
  });

  it('crosses the minute → hour → day thresholds', () => {
    expect(renderAt(NOW - minutes(3))).toBe('dashboard.minutesAgo 3');
    expect(renderAt(NOW - minutes(59))).toBe('dashboard.minutesAgo 59');
    expect(renderAt(NOW - minutes(60))).toBe('dashboard.hoursAgo 1');
    expect(renderAt(NOW - minutes(23 * 60))).toBe('dashboard.hoursAgo 23');
    expect(renderAt(NOW - minutes(24 * 60))).toBe('dashboard.daysAgo 1');
    expect(renderAt(NOW - minutes(5 * 24 * 60))).toBe('dashboard.daysAgo 5');
  });

  it('quantizes to the 30s tick (a fresh timestamp may read up to one tick old)', () => {
    // The snapshot floors Date.now() to 30s, so elapsed is computed from the
    // tick boundary — never more than one tick of error, always < 1 min.
    expect(renderAt(NOW - 29_999)).toBe('dashboard.justNow');
  });
});
