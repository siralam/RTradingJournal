import { QueryClientProvider } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tag } from '../../../types';
import { AlwaysVisibleAmounts } from '../../../masking-context';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PerformanceChartCard } from '../../dashboard/performance/PerformanceChartCard';
import { TagExposureCard } from '../../dashboard/TagExposureCard';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { usePreviewScreenSize } from './previewScreenSize';
import {
  SAMPLE_CURRENCY,
  sampleMetrics,
  sampleTooltipDay,
} from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';
import {
  SAMPLE_TAGS,
  SAMPLE_TAG_CHART_PREFS,
  sampleTagPositions,
  sampleTagsAnswer,
} from './sampleTags';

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
 * app's own dashboard components with sample data:
 * 1. the "Exposure by tag" card: how much each idea tag holds;
 * 2. the performance chart with one tag picked, so its line is drawn beside
 *    the whole portfolio's and the benchmarks', and the tooltip shows that
 *    tag's details. On a tablet or desktop it is zoomed in, like the
 *    benchmarks box. The tooltip is tall, so it starts at the chart's top.
 */
export function TagsPreview() {
  const { t } = useTranslation();
  const tags = useMemo<Tag[]>(
    () =>
      SAMPLE_TAGS.map(({ id, nameKey, color }) => ({
        id,
        name: t(nameKey),
        color,
        createdAt: '2024-01-01T00:00:00.000Z',
      })),
    [t],
  );
  // A new cache when the language changes, so the chart's tag picker and
  // legend show the tag names in the new language.
  const queryClient = useMemo(
    () => createSampleQueryClient(sampleTagsAnswer(tags)),
    [tags],
  );
  const [positions] = useState(sampleTagPositions);
  const [metrics] = useState(() => sampleMetrics());
  const [tooltipDay] = useState(sampleTooltipDay);
  const screenSize = usePreviewScreenSize();
  const zoomIn = screenSize === 'tablet' || screenSize === 'desktop';
  const [ai, crypto, strongHold, trend, swing] = tags.map((tag) => tag.name);

  return (
    <div className="lp-tags-preview">
      <PreviewFrame
        label={t('landing.previewTagExposure', {
          ai,
          crypto,
          strongHold,
          trend,
          swing,
        })}
        widths={CARD_WIDTHS}
      >
        <AlwaysVisibleAmounts>
          <div className="bg-bg-page p-4">
            <TagExposureCard
              positions={positions}
              tags={tags}
              currency={SAMPLE_CURRENCY}
            />
          </div>
        </AlwaysVisibleAmounts>
      </PreviewFrame>
      <PreviewFrame
        label={t('landing.previewTagChart', { tag: ai })}
        widths={CHART_WIDTHS}
        focus={zoomIn ? '.recharts-tooltip-wrapper' : undefined}
      >
        <QueryClientProvider client={queryClient}>
          <DashboardPrefsContext value={SAMPLE_TAG_CHART_PREFS}>
            <AlwaysVisibleAmounts>
              <div className="bg-bg-page p-4">
                <PerformanceChartCard
                  currentYear={metrics.currentYear}
                  inceptionDate={metrics.inceptionDate}
                  currency={SAMPLE_CURRENCY}
                  liveNav={metrics.nav}
                  pinnedTooltipDate={tooltipDay}
                  pinnedTooltipAtTop
                />
              </div>
            </AlwaysVisibleAmounts>
          </DashboardPrefsContext>
        </QueryClientProvider>
      </PreviewFrame>
    </div>
  );
}
