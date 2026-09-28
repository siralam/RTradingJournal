import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlwaysVisibleAmounts } from '../../../masking-context';
import { Dashboard } from '../../dashboard/Dashboard';
import {
  DashboardPrefsContext,
  fixedPrefStore,
} from '../../dashboard/dashboardPrefs';
import { PERF_CHART_PREF_KEYS } from '../../dashboard/performance/usePerformanceChartState';
import { RETURN_METHOD_PREF_KEYS } from '../../dashboard/useReturnMethod';
import { PAGE_GUTTER } from '../../pageGutter';
import { PreviewFrame } from './PreviewFrame';
import {
  SAMPLE_CURRENCY,
  sampleDashboardAnswer,
  sampleMetrics,
} from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';

// The preview's fixed picks: one year against SPY and QQQ, money-weighted
// returns. Written in the same format the chart and cards store them in.
const PREVIEW_PREFS = fixedPrefStore({
  [PERF_CHART_PREF_KEYS.range]: JSON.stringify({ timeframe: '1Y' }),
  [PERF_CHART_PREF_KEYS.benchmarks]: JSON.stringify(['SPY', 'QQQ']),
  [RETURN_METHOD_PREF_KEYS.ytd]: 'xirr',
  [RETURN_METHOD_PREF_KEYS.inception]: 'xirr',
});

/**
 * The front page's hero picture: the real dashboard (NAV, the four cards and
 * the performance chart) with sample data. It uses the app's own components,
 * so a change to the dashboard shows up here too.
 */
export function DashboardPreview() {
  const { t } = useTranslation();
  // One cache and one set of numbers for the life of the page.
  const [queryClient] = useState(() =>
    createSampleQueryClient(sampleDashboardAnswer),
  );
  const [metrics] = useState(() => sampleMetrics());
  // The "last fetched" chip should always read "just now": a picture that
  // says "2 h ago" looks stale. The chip counts in minutes, so a fresh time
  // every 30 seconds is enough.
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setUpdatedAt(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <PreviewFrame label={t('landing.previewDashboard')} className="is-hero">
      <QueryClientProvider client={queryClient}>
        <DashboardPrefsContext value={PREVIEW_PREFS}>
          <AlwaysVisibleAmounts>
            <div className={`bg-bg-page ${PAGE_GUTTER}`}>
              <Dashboard
                metrics={metrics}
                currency={SAMPLE_CURRENCY}
                updatedAt={updatedAt}
              />
            </div>
          </AlwaysVisibleAmounts>
        </DashboardPrefsContext>
      </QueryClientProvider>
    </PreviewFrame>
  );
}
