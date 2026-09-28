import { describe, it, expect } from 'vitest';
import { queryKeys } from '../../../hooks/queryKeys';
import { Decimal } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { sampleBasketHistory } from './sampleDashboard';
import {
  COMPARED_TAG_ID,
  comparedTagExposure,
  sampleTagPositions,
  sampleTagsAnswer,
} from './sampleTags';
import { SAMPLE_STRATEGY_TAGS } from './sampleStrategyPositions';

describe('sample tags', () => {
  it("the compared tag's chart line ends on its exposure card value", () => {
    const today = todayUtcDay();
    const answer = sampleTagsAnswer([]);
    const basket = answer(
      queryKeys.portfolio.basketHistory({
        from: shiftDay(today, -365),
        to: today,
        tag: COMPARED_TAG_ID,
      }),
    ) as ReturnType<typeof sampleBasketHistory>;
    const last = basket.data[basket.data.length - 1];
    expect(last.nav.toFixed(2)).toBe(comparedTagExposure().toFixed(2));
    // Three NVDA positions and one more.
    expect(comparedTagExposure().toFixed(2)).toBe('237208.00');
  });

  it('gives each NVDA position its strategy tag and the AI tag', () => {
    const strategyIds = new Set<string>(SAMPLE_STRATEGY_TAGS.map((t) => t.id));
    const nvda = sampleTagPositions().filter((p) =>
      p.tags.some((id) => strategyIds.has(id)),
    );
    expect(nvda).toHaveLength(3);
    for (const position of nvda) {
      expect(position.tags).toContain(COMPARED_TAG_ID);
    }
  });

  it('answers the basket only for the compared tag', () => {
    const answer = sampleTagsAnswer([]);
    const to = todayUtcDay();
    const from = shiftDay(to, -30);
    expect(
      answer(
        queryKeys.portfolio.basketHistory({ from, to, tag: COMPARED_TAG_ID }),
      ),
    ).toMatchObject({ pending: [] });
    expect(
      answer(queryKeys.portfolio.basketHistory({ from, to, tag: 'other' })),
    ).toBeUndefined();
  });

  it('keeps the basket P&L equal to its exposure minus the money put in', () => {
    const to = todayUtcDay();
    const exposure = comparedTagExposure();
    for (const point of sampleBasketHistory(shiftDay(to, -30), to, exposure)
      .data) {
      expect(point.nav.minus(point.openedExposureToDate).toFixed(2)).toBe(
        point.pnl.toFixed(2),
      );
      expect(point.nav.gt(new Decimal(0))).toBe(true);
    }
  });
});
