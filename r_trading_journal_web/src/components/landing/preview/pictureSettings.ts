import { fixedPrefStore } from '../../dashboard/dashboardPrefs';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { PERF_CHART_PREF_KEYS } from '../../dashboard/performance/usePerformanceChartState';
import { RETURN_METHOD_PREF_KEYS } from '../../dashboard/useReturnMethod';
import type { DemoTagId } from '../demo/demoAccount';
import { isWeekend } from '../demo/demoPrices';

/**
 * How the pictures look at the demo account: the picks a viewer would make
 * on the dashboard (range, benchmarks, tag, XIRR or TWRR) and the day the
 * charts' tooltip rests on. These are view choices, not account data (that
 * is all in `../demo/`).
 */

/** One year against SPY and QQQ, money-weighted returns. */
export const DASHBOARD_PICKS = fixedPrefStore({
  [PERF_CHART_PREF_KEYS.range]: JSON.stringify({ timeframe: '1Y' }),
  [PERF_CHART_PREF_KEYS.benchmarks]: JSON.stringify(['SPY', 'QQQ']),
  [RETURN_METHOD_PREF_KEYS.ytd]: 'xirr',
  [RETURN_METHOD_PREF_KEYS.inception]: 'xirr',
});

/** The tag the tags picture's chart compares with the whole portfolio. */
export const COMPARED_TAG_ID: DemoTagId = 'demo-tag-ai';

/** The dashboard picks, with that tag compared too. */
export const TAG_CHART_PICKS = fixedPrefStore({
  [PERF_CHART_PREF_KEYS.range]: JSON.stringify({ timeframe: '1Y' }),
  [PERF_CHART_PREF_KEYS.benchmarks]: JSON.stringify(['SPY', 'QQQ']),
  [PERF_CHART_PREF_KEYS.tag]: JSON.stringify(COMPARED_TAG_ID),
  [RETURN_METHOD_PREF_KEYS.ytd]: 'xirr',
  [RETURN_METHOD_PREF_KEYS.inception]: 'xirr',
});

/** How far back the charts show their tooltip. */
const TOOLTIP_DAYS_AGO = 45;

/**
 * The day whose details the charts show, as if the pointer rested there:
 * about six weeks back, where the portfolio is well ahead of both
 * benchmarks. A weekend moves back to the Friday, so every line has a
 * price that day.
 */
export function pinnedTooltipDay(): string {
  let day = shiftDay(todayUtcDay(), -TOOLTIP_DAYS_AGO);
  while (isWeekend(day)) day = shiftDay(day, -1);
  return day;
}
