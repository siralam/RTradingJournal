import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlwaysVisibleAmounts } from '../../../masking-context';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PerformanceChartCard } from '../../dashboard/performance/PerformanceChartCard';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { usePreviewScreenSize } from './previewScreenSize';
import {
  SAMPLE_CURRENCY,
  SAMPLE_DASHBOARD_PREFS,
  sampleDashboardAnswer,
  sampleMetrics,
  sampleTooltipDay,
} from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';

// A phone-sized screen gets the whole chart, drawn about phone wide and
// shrunk a little. Bigger screens zoom in: the chart is drawn as wide as
// on a desktop, at real size, and the box shows the part around the
// tooltip, so the tooltip reads 1:1.
const WIDTHS: PreviewWidths = {
  phone: 390,
  small: 720,
  tablet: 1100,
  desktop: 1100,
};

/**
 * The dashboard's performance chart with sample data: a year of the
 * portfolio against SPY and QQQ, one day's details shown as if hovered.
 * The same sample lines as the hero picture. On a tablet or desktop it is
 * a zoomed-in part of the chart (see `WIDTHS`).
 */
export function BenchmarksPreview() {
  const { t } = useTranslation();
  const [queryClient] = useState(() =>
    createSampleQueryClient(sampleDashboardAnswer),
  );
  const [metrics] = useState(() => sampleMetrics());
  const [tooltipDay] = useState(sampleTooltipDay);
  const screenSize = usePreviewScreenSize();
  const zoomIn = screenSize === 'tablet' || screenSize === 'desktop';

  return (
    <PreviewFrame
      label={t('landing.previewBenchmarks')}
      widths={WIDTHS}
      className="lp-bench-preview"
      focus={zoomIn ? '.recharts-tooltip-wrapper' : undefined}
    >
      <QueryClientProvider client={queryClient}>
        <DashboardPrefsContext value={SAMPLE_DASHBOARD_PREFS}>
          <AlwaysVisibleAmounts>
            <div className="bg-bg-page p-4">
              <PerformanceChartCard
                currentYear={metrics.currentYear}
                inceptionDate={metrics.inceptionDate}
                currency={SAMPLE_CURRENCY}
                liveNav={metrics.nav}
                pinnedTooltipDate={tooltipDay}
              />
            </div>
          </AlwaysVisibleAmounts>
        </DashboardPrefsContext>
      </QueryClientProvider>
    </PreviewFrame>
  );
}
