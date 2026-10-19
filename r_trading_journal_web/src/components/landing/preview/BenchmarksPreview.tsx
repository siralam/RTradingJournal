import { useTranslation } from 'react-i18next';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PerformanceChartCard } from '../../dashboard/performance/PerformanceChartCard';
import { DemoData } from '../demo/DemoData';
import { getDemoAccount } from '../demo/demoLedger';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { usePreviewScreenSize } from './previewScreenSize';
import { DASHBOARD_PICKS, pinnedTooltipDay } from './pictureSettings';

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
 * The dashboard's performance chart on the demo account: a year of the
 * portfolio against SPY and QQQ, one day's details shown as if hovered.
 * The same lines as the hero picture. On a tablet or desktop it is
 * a zoomed-in part of the chart (see `WIDTHS`).
 */
export function BenchmarksPreview() {
  const { t } = useTranslation();
  const { metrics, baseCurrency } = getDemoAccount();
  const screenSize = usePreviewScreenSize();
  const zoomIn = screenSize === 'tablet' || screenSize === 'desktop';

  return (
    <PreviewFrame
      label={t('landing.previewBenchmarks')}
      widths={WIDTHS}
      className="lp-bench-preview"
      focus={zoomIn ? '.recharts-tooltip-wrapper' : undefined}
    >
      <DemoData>
        <DashboardPrefsContext value={DASHBOARD_PICKS}>
          <div className="bg-bg-page p-4">
            <PerformanceChartCard
              currentYear={metrics.currentYear}
              inceptionDate={metrics.inceptionDate}
              currency={baseCurrency}
              liveNav={metrics.nav}
              pinnedTooltipDate={pinnedTooltipDay()}
            />
          </div>
        </DashboardPrefsContext>
      </DemoData>
    </PreviewFrame>
  );
}
