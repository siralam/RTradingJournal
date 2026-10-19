import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSecondsUntil } from './useSecondsUntil';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-29T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useSecondsUntil', () => {
  it('is 0 without a deadline', () => {
    const { result } = renderHook(() => useSecondsUntil(null));
    expect(result.current).toBe(0);
  });

  it('counts down in whole seconds, rounding up, and stops at 0', () => {
    const { result } = renderHook(() =>
      useSecondsUntil(Date.parse('2026-09-29T12:00:02.500Z')),
    );
    expect(result.current).toBe(3);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(2);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(result.current).toBe(0);
  });

  it('follows the real clock, not the number of ticks', () => {
    const { result } = renderHook(() =>
      useSecondsUntil(Date.parse('2026-09-29T12:01:00.000Z')),
    );
    // A background tab can skip ticks: jump the clock with no timer firing,
    // then let one tick run.
    act(() => {
      vi.setSystemTime(new Date('2026-09-29T12:00:45.000Z'));
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(14);
  });

  it('goes back to 0 when the deadline is removed', () => {
    const { result, rerender } = renderHook(
      ({ deadline }: { deadline: number | null }) => useSecondsUntil(deadline),
      {
        initialProps: {
          deadline: Date.parse('2026-09-29T12:01:00.000Z') as number | null,
        },
      },
    );
    expect(result.current).toBe(60);
    rerender({ deadline: null });
    expect(result.current).toBe(0);
  });
});
