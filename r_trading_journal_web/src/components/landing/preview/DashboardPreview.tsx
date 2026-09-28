import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlwaysVisibleAmounts } from '../../../masking-context';
import { Dashboard } from '../../dashboard/Dashboard';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PAGE_GUTTER } from '../../pageGutter';
import { PreviewFrame } from './PreviewFrame';
import {
  SAMPLE_CURRENCY,
  SAMPLE_DASHBOARD_PREFS,
  sampleDashboardAnswer,
  sampleMetrics,
  sampleTooltipDay,
} from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';

/**
 * The front page's hero picture: the real dashboard (NAV, the four cards and
 * the performance chart) with sample data, the chart showing one day's
 * details as if hovered. It uses the app's own components,
 * so a change to the dashboard shows up here too.
 */
export function DashboardPreview() {
  const { t } = useTranslation();
  // One cache and one set of numbers for the life of the page.
  const [queryClient] = useState(() =>
    createSampleQueryClient(sampleDashboardAnswer),
  );
  const [metrics] = useState(() => sampleMetrics());
  const [tooltipDay] = useState(sampleTooltipDay);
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
        <DashboardPrefsContext value={SAMPLE_DASHBOARD_PREFS}>
          <AlwaysVisibleAmounts>
            {/* Extra room at the bottom on bigger screens, where the
                chart's pinned tooltip hangs down near the edge. */}
            <div className={`bg-bg-page ${PAGE_GUTTER} md:pb-14`}>
              <Dashboard
                metrics={metrics}
                currency={SAMPLE_CURRENCY}
                updatedAt={updatedAt}
                pinnedTooltipDate={tooltipDay}
              />
            </div>
          </AlwaysVisibleAmounts>
        </DashboardPrefsContext>
      </QueryClientProvider>
    </PreviewFrame>
  );
}
