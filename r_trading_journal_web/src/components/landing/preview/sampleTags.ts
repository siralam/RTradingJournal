import type { Tag } from '../../../types';
import { queryKeys } from '../../../hooks/queryKeys';
import { Decimal, HUNDRED, ZERO } from '../../../utils/decimal';
import { fixedPrefStore } from '../../dashboard/dashboardPrefs';
import { PERF_CHART_PREF_KEYS } from '../../dashboard/performance/usePerformanceChartState';
import type { TagExposureInput } from '../../dashboard/tagExposure';
import { RETURN_METHOD_PREF_KEYS } from '../../dashboard/useReturnMethod';
import {
  sampleBasketHistory,
  sampleDashboardAnswer,
  sampleMetrics,
} from './sampleDashboard';
import { sameKey, type SampleAnswer } from './sampleQueryClient';
import {
  SAMPLE_STRATEGY_TAGS,
  sampleStrategyPositions,
} from './sampleStrategyPositions';

/**
 * Made-up tags for the front page's "exposure and returns by tag" preview.
 * Nothing here is a real account. It is the same portfolio as the other
 * pictures (NAV about 512k USD), and the three NVDA positions are the ones
 * in the "One ticker, many strategies" picture, each with its strategy tag.
 */

/**
 * The tags. Their names are translated, so the preview reads them from
 * `nameKey`. The colours are from the app's tag colour choices. Two idea
 * tags come first; then the strategy tags of the NVDA positions.
 */
export const SAMPLE_TAGS = [
  { id: 'sample-tag-ai', nameKey: 'landing.sampleTagAi', color: '#dc2626' },
  {
    id: 'sample-tag-crypto',
    nameKey: 'landing.sampleTagCrypto',
    color: '#0891b2',
  },
  ...SAMPLE_STRATEGY_TAGS,
] as const;

const AI = 'sample-tag-ai';
const CRYPTO = 'sample-tag-crypto';

/** The tag the chart compares with the whole portfolio. */
export const COMPARED_TAG_ID = AI;

/**
 * The open positions as the exposure card reads them: tags, value in USD,
 * and share of NAV, a percent like the API sends it (36.4 = 36.4%). The
 * NVDA positions are AI too, so they have two tags each and the tag rows
 * overlap, as they do in the app.
 */
export function sampleTagPositions(): TagExposureInput[] {
  const nav = sampleMetrics().nav;
  const other = (value: string, tags: string[]): TagExposureInput => {
    const inBase = new Decimal(value);
    return {
      tags,
      marketValueInBase: inBase,
      percentOfNav: inBase.div(nav).mul(HUNDRED),
    };
  };
  return [
    ...sampleStrategyPositions().map((nvda) => ({
      tags: [...nvda.tags, AI],
      marketValueInBase: nvda.marketValueInBase,
      percentOfNav: nvda.percentOfNav,
    })),
    other('48910', [AI]),
    other('41380', [CRYPTO]),
    other('17520', [CRYPTO]),
  ];
}

/** The compared tag's value today: what its chart line ends on. */
export function comparedTagExposure(): Decimal {
  return sampleTagPositions()
    .filter((p) => p.tags.includes(COMPARED_TAG_ID))
    .reduce((sum, p) => sum.plus(p.marketValueInBase!), ZERO);
}

/**
 * The chart's fixed picks: one year against SPY and QQQ, like the other
 * pictures, with the AI tag compared too.
 */
export const SAMPLE_TAG_CHART_PREFS = fixedPrefStore({
  [PERF_CHART_PREF_KEYS.range]: JSON.stringify({ timeframe: '1Y' }),
  [PERF_CHART_PREF_KEYS.benchmarks]: JSON.stringify(['SPY', 'QQQ']),
  [PERF_CHART_PREF_KEYS.tag]: JSON.stringify(COMPARED_TAG_ID),
  [RETURN_METHOD_PREF_KEYS.ytd]: 'xirr',
  [RETURN_METHOD_PREF_KEYS.inception]: 'xirr',
});

/**
 * The dashboard's sample answers, plus the tag list (with names in the
 * visitor's language) and the compared tag's basket line.
 */
export function sampleTagsAnswer(tags: Tag[]): SampleAnswer {
  const exposureToday = comparedTagExposure();
  return (key) => {
    if (sameKey(key, queryKeys.tags.all)) return tags;
    const params = key[key.length - 1] as Record<string, unknown> | undefined;
    if (typeof params === 'object' && params !== null) {
      const { from, to } = params;
      if (
        typeof from === 'string' &&
        typeof to === 'string' &&
        sameKey(
          key,
          queryKeys.portfolio.basketHistory({ from, to, tag: COMPARED_TAG_ID }),
        )
      ) {
        return sampleBasketHistory(from, to, exposureToday);
      }
    }
    return sampleDashboardAnswer(key);
  };
}
