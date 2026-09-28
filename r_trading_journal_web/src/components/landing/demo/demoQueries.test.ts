import { describe, it, expect, afterEach, vi } from 'vitest';
import i18n from '../../../i18n';
import { queryKeys } from '../../../hooks/queryKeys';
import { getDemoAccount } from './demoLedger';
import type { Tag } from '../../../types';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import {
  demoAnswer,
  getDemoQueryClient,
  resetDemoForTests,
} from './demoQueries';

describe('the demo query cache', () => {
  afterEach(async () => {
    resetDemoForTests();
    await i18n.changeLanguage('en');
  });

  it('answers every query the pictures make, and nothing else', () => {
    const to = todayUtcDay();
    const from = shiftDay(to, -30);
    expect(
      demoAnswer(queryKeys.portfolio.navHistory({ from, to })),
    ).toMatchObject({ pending: [] });
    expect(
      demoAnswer(
        queryKeys.portfolio.basketHistory({ from, to, tag: 'demo-tag-ai' }),
      ),
    ).toMatchObject({ pending: [] });
    expect(
      demoAnswer(
        queryKeys.benchmarkHistory.byWindow({
          symbols: ['QQQ', 'SPY'],
          from,
          to,
        }),
      ),
    ).toHaveLength(2);
    expect(demoAnswer(queryKeys.userSettings.all)).toMatchObject({
      currency: 'USD',
    });
    // Unknown: a tag that is not the demo's, or a query no picture makes.
    expect(
      demoAnswer(
        queryKeys.portfolio.basketHistory({ from, to, tag: 'someone-else' }),
      ),
    ).toBeUndefined();
    expect(demoAnswer(queryKeys.positions.open)).toBeUndefined();
    // A benchmark the demo has no prices for.
    expect(
      demoAnswer(
        queryKeys.benchmarkHistory.byWindow({
          symbols: ['IWM', 'SPY'],
          from,
          to,
        }),
      ),
    ).toBeUndefined();
  });

  it('works the account out again on a new day', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-09-28T23:59:00Z'));
      expect(getDemoAccount().today).toBe('2026-09-28');
      expect(getDemoAccount()).toBe(getDemoAccount());
      vi.setSystemTime(new Date('2026-09-29T00:01:00Z'));
      expect(getDemoAccount().today).toBe('2026-09-29');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is one cache, shared by every picture', () => {
    expect(getDemoQueryClient()).toBe(getDemoQueryClient());
  });

  it('puts the new language’s tag names into the cache', async () => {
    const client = getDemoQueryClient();
    await i18n.changeLanguage('en');
    const names = () =>
      client.getQueryData<Tag[]>(queryKeys.tags.all)?.map((t) => t.name);
    client.setQueryData(queryKeys.tags.all, demoAnswer(queryKeys.tags.all));
    expect(names()).toContain('AI infrastructure');
    await i18n.changeLanguage('zh-TW');
    expect(names()).toContain('AI 基建');
  });
});
