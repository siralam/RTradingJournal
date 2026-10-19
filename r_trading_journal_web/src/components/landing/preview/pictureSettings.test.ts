import { describe, it, expect, vi, afterEach } from 'vitest';
import { isWeekend } from '../demo/demoPrices';
import { pinnedTooltipDay } from './pictureSettings';

describe('pinnedTooltipDay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    '2026-09-28',
    '2026-09-29',
    '2026-09-30',
    '2026-10-01',
    '2026-10-02',
    '2026-10-03',
    '2026-10-04',
  ])('is a weekday about 45 days before %s', (today) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${today}T12:00:00Z`));
    const day = pinnedTooltipDay();
    expect(isWeekend(day)).toBe(false);
    const daysBack =
      (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) /
      86_400_000;
    expect(daysBack).toBeGreaterThanOrEqual(45);
    expect(daysBack).toBeLessThanOrEqual(47);
  });
});
