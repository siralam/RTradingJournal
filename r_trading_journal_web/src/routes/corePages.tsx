import { Dashboard } from '../components/dashboard/Dashboard';
import { FirstRunDashboard } from '../components/dashboard/firstrun';
import { PositionList } from '../components/positions/PositionList';
import {
  useOpenPositions,
  usePortfolioMetrics,
  useTags,
  useUserSettings,
} from '../hooks';
import type { PortfolioMetrics } from '../types';
import {
  isFxRatesUnavailableError,
  isPriceDataUnavailableError,
} from '../utils/api';
import { ZERO } from '../utils/decimal';
import { useAddDialogTrigger } from './useAddDialogTrigger';

// The core pages: Dashboard and Positions, in ONE file (`loadCorePages`),
// because most visits go between the two. Each page fetches its own data.

const EMPTY_METRICS: PortfolioMetrics = {
  nav: ZERO,
  totalPnl: ZERO,
  xirr: ZERO,
  projectedAnnualReturn: ZERO,
  // Return rates are null (→ `--`) until data loads — never a fabricated 0%.
  ytdReturn: null,
  ytdReturnTwr: null,
  ytdPnl: ZERO,
  pnlSinceInceptionReturn: null,
  pnlSinceInceptionReturnTwr: null,
  dayPnl: null,
  dayPnlReturn: null,
  inceptionDate: null,
  marketExposure: ZERO,
  exposurePercent: ZERO,
  cashBalance: ZERO,
  // Placeholder only — never drives the first-run branch, which gates on the
  // real metrics query's success (below), not on this loading fallback.
  hasTransactions: false,
  // No FX provenance until the real response lands. `null`/`false` is the
  // honest placeholder: an unknown vintage is not a timestamp, and the stale
  // banner must never flash on a loading state.
  fxRatesAsOf: null,
  fxRatesStale: false,
  // Loading-state placeholder only (shown until the metrics query resolves).
  // Mirrors the parser's UTC-year fallback; the real value arrives with data.
  currentYear: new Date().getUTCFullYear(),
};

export function DashboardPage() {
  const metricsQuery = usePortfolioMetrics(true);
  const settingsQuery = useUserSettings(true);
  // Exposure-by-tag section. Loading/error (incl. FX 503) → null → hidden;
  // the KPI row never waits on these. The explicit isError gate matters:
  // TanStack keeps the last-good `data` across refetch errors, so without it
  // a mid-session FX outage would leave stale tag rows next to KPIs that
  // already degraded to `--`.
  const openPositionsQuery = useOpenPositions(true);
  const tagsQuery = useTags(true);

  // First-run / onboarding takeover: a brand-new user with no transactions yet.
  // Gate on a SUCCESSFUL metrics fetch so onboarding never flashes over a
  // loading / transient-error state; `hasTransactions` is the server's raw fact
  // (a cash-only portfolio with deposits but no trades still counts as empty).
  // Timing note: usePortfolioMetrics keeps previous data across refetches, so
  // after the user adds their first position the takeover lingers for the
  // refetch latency (stale hasTransactions:false) then swaps in one frame —
  // intentional, it avoids a loading-skeleton flash on the way out.
  if (metricsQuery.isSuccess && !metricsQuery.data.hasTransactions) {
    return <FirstRunDashboard />;
  }

  return (
    <Dashboard
      metrics={metricsQuery.data ?? EMPTY_METRICS}
      currency={settingsQuery.data?.currency ?? 'USD'}
      isLoading={metricsQuery.isLoading || settingsQuery.isLoading}
      updatedAt={metricsQuery.dataUpdatedAt}
      fxRatesMissing={isFxRatesUnavailableError(metricsQuery.error)}
      priceDataMissing={isPriceDataUnavailableError(metricsQuery.error)}
      openPositions={
        openPositionsQuery.isError ? null : (openPositionsQuery.data ?? null)
      }
      tags={tagsQuery.data ?? []}
    />
  );
}

export function PositionsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  return (
    <PositionList
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
    />
  );
}
