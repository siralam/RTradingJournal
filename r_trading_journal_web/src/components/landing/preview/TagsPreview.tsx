import { useTranslation } from 'react-i18next';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PerformanceChartCard } from '../../dashboard/performance/PerformanceChartCard';
import { TagExposureCard } from '../../dashboard/TagExposureCard';
import { DemoData } from '../demo/DemoData';
import type { DemoTagId } from '../demo/demoAccount';
import { useDemoTags } from '../demo/demoTags';
import { getDemoAccount } from '../demo/demoLedger';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { usePreviewScreenSize } from './previewScreenSize';
import {
  COMPARED_TAG_ID,
  pinnedTooltipDay,
  TAG_CHART_PICKS,
} from './pictureSettings';

// The exposure card is drawn a little wider than this half-width box. From
// a tablet up, the card's row gives fixed room to the name, count, value
// and percent, and the bar gets what is left; the extra width keeps the
// bars long enough to compare. (A tablet's box is narrower, so it gets
// less, or the text would be too small.)
const CARD_WIDTHS: PreviewWidths = {
  phone: 390,
  small: 560,
  tablet: 560,
  desktop: 700,
};

// Like the benchmarks box: a phone gets the whole chart, shrunk; bigger
// screens zoom in on the tooltip at real size. The phone drawing is wider
// than the benchmarks box's, because this tooltip also has the tag's part
// and is too wide for a 390-wide chart.
const CHART_WIDTHS: PreviewWidths = {
  phone: 480,
  small: 720,
  tablet: 1100,
  desktop: 1100,
};

/**
 * The "exposure and returns by tag" picture, in two parts, both from the
 * app's own dashboard components on the demo account:
 * 1. the "Exposure by tag" card: how much each idea tag holds;
 * 2. the performance chart with one tag picked, so its line is drawn beside
 *    the whole portfolio's and the benchmarks', and the tooltip shows that
 *    tag's details. On a tablet or desktop it is zoomed in, like the
 *    benchmarks box. The tooltip is tall, so it starts at the chart's top.
 */
export function TagsPreview() {
  const { t } = useTranslation();
  const { metrics, openPositions, baseCurrency } = getDemoAccount();
  const tags = useDemoTags();
  const screenSize = usePreviewScreenSize();
  const zoomIn = screenSize === 'tablet' || screenSize === 'desktop';
  const name = (id: DemoTagId) => tags.find((tag) => tag.id === id)!.name;

  return (
    <div className="lp-tags-preview">
      <PreviewFrame
        label={t('landing.previewTagExposure', {
          ai: name('demo-tag-ai'),
          crypto: name('demo-tag-crypto'),
          strongHold: name('demo-tag-strong-hold'),
          trend: name('demo-tag-trend'),
          swing: name('demo-tag-swing'),
        })}
        widths={CARD_WIDTHS}
      >
        <DemoData>
          <div className="bg-bg-page p-4">
            <TagExposureCard
              positions={openPositions}
              tags={tags}
              currency={baseCurrency}
            />
          </div>
        </DemoData>
      </PreviewFrame>
      <PreviewFrame
        label={t('landing.previewTagChart', { tag: name(COMPARED_TAG_ID) })}
        widths={CHART_WIDTHS}
        focus={zoomIn ? '.recharts-tooltip-wrapper' : undefined}
      >
        <DemoData>
          <DashboardPrefsContext value={TAG_CHART_PICKS}>
            <div className="bg-bg-page p-4">
              <PerformanceChartCard
                currentYear={metrics.currentYear}
                inceptionDate={metrics.inceptionDate}
                currency={baseCurrency}
                liveNav={metrics.nav}
                pinnedTooltipDate={pinnedTooltipDay()}
                pinnedTooltipAtTop
              />
            </div>
          </DashboardPrefsContext>
        </DemoData>
      </PreviewFrame>
    </div>
  );
}
