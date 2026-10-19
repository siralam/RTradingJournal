import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dashboard } from '../../dashboard/Dashboard';
import { DashboardPrefsContext } from '../../dashboard/dashboardPrefs';
import { PAGE_GUTTER } from '../../pageGutter';
import { DemoData } from '../demo/DemoData';
import { getDemoAccount } from '../demo/demoLedger';
import { PreviewFrame } from './PreviewFrame';
import { DASHBOARD_PICKS, pinnedTooltipDay } from './pictureSettings';

/**
 * The front page's hero picture: the real dashboard (NAV, the four cards and
 * the performance chart) on the demo account, the chart showing one day's
 * details as if hovered. It uses the app's own components, so a change to
 * the dashboard shows up here too.
 */
export function DashboardPreview() {
  const { t } = useTranslation();
  const account = getDemoAccount();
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
      <DemoData>
        <DashboardPrefsContext value={DASHBOARD_PICKS}>
          {/* Extra room at the bottom on bigger screens, where the chart's
              pinned tooltip hangs down near the edge. */}
          <div className={`bg-bg-page ${PAGE_GUTTER} md:pb-14`}>
            <Dashboard
              metrics={account.metrics}
              currency={account.baseCurrency}
              updatedAt={updatedAt}
              pinnedTooltipDate={pinnedTooltipDay()}
            />
          </div>
        </DashboardPrefsContext>
      </DemoData>
    </PreviewFrame>
  );
}
