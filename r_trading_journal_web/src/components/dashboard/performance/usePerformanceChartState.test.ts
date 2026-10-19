import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePerformanceChartState } from './usePerformanceChartState';

const TAG_KEY = 'rp-dash-perf-tag';

beforeEach(() => {
  localStorage.clear();
});

describe('usePerformanceChartState — tag (compare by tag)', () => {
  it('defaults to no tag (whole portfolio)', () => {
    const { result } = renderHook(() => usePerformanceChartState());
    expect(result.current.tag).toBeNull();
  });

  it('persists a selected tag and restores it on a fresh mount', () => {
    const first = renderHook(() => usePerformanceChartState());
    act(() => first.result.current.setTag('tag-123'));
    expect(first.result.current.tag).toBe('tag-123');
    // The effect writes a JSON string id.
    expect(localStorage.getItem(TAG_KEY)).toBe(JSON.stringify('tag-123'));

    // A fresh hook (new dashboard visit) reads the persisted id.
    const second = renderHook(() => usePerformanceChartState());
    expect(second.result.current.tag).toBe('tag-123');
  });

  it('clears the tag back to whole-portfolio (null persists as null)', () => {
    const { result } = renderHook(() => usePerformanceChartState());
    act(() => result.current.setTag('tag-123'));
    act(() => result.current.setTag(null));
    expect(result.current.tag).toBeNull();

    const fresh = renderHook(() => usePerformanceChartState());
    expect(fresh.result.current.tag).toBeNull();
  });

  it('ignores a malformed stored value (non-string → null)', () => {
    localStorage.setItem(TAG_KEY, JSON.stringify({ not: 'a string' }));
    const { result } = renderHook(() => usePerformanceChartState());
    expect(result.current.tag).toBeNull();
  });

  it('ignores an empty-string stored id', () => {
    localStorage.setItem(TAG_KEY, JSON.stringify(''));
    const { result } = renderHook(() => usePerformanceChartState());
    expect(result.current.tag).toBeNull();
  });
});
