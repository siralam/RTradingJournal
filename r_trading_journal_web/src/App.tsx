import { useEffect, useState } from 'react';
import {
  createBrowserRouter,
  RouterProvider,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LandingPage } from './components/landing/LandingPage';
import { PAGE_GUTTER } from './components/pageGutter';
import { signedOutView } from './components/landing/signedOutView';
import { Dashboard } from './components/dashboard/Dashboard';
import { FirstRunDashboard } from './components/dashboard/firstrun';
import { TransactionManager } from './components/transactions/TransactionManager';
import { CashflowManager } from './components/cashflows/CashflowManager';
import { FXConversionManager } from './components/fx-conversions/FXConversionManager';
import { PositionList } from './components/positions/PositionList';
import { SettingsPage } from './components/settings/SettingsPage';
import { CurrencyPanel } from './components/settings/panels/CurrencyPanel';
import { RUnitPanel } from './components/settings/panels/RUnitPanel';
import { LanguagePanel } from './components/settings/panels/LanguagePanel';
import { ProfilePanel } from './components/settings/panels/ProfilePanel';
import { PasswordPanel } from './components/settings/panels/PasswordPanel';
import { ConnectionsPanel } from './components/settings/panels/ConnectionsPanel';
import { TimezonePanel } from './components/settings/panels/TimezonePanel';
import { DeveloperToolsPage } from './components/DeveloperToolsPage';
import { DialogProvider } from './components/DialogProvider';
import { ImportPage } from './components/import/ImportPage';
import { SupportPage } from './components/support/SupportPage';
import { RoadmapPage } from './components/roadmap/RoadmapPage';
import { AppHeader } from './components/AppHeader';
import { AppFooter } from './components/AppFooter';
import { LegalPage } from './components/legal/LegalPage';
import { TrendingUp } from 'lucide-react';

const IS_DEV = import.meta.env.DEV;
import {
  useAuth,
  useOpenPositions,
  usePortfolioMetrics,
  useTags,
  useUserSettings,
} from './hooks';
import {
  AnnouncementBanners,
  type BannerItem,
} from './components/ds/AnnouncementBanner';
import type { TFunction } from 'i18next';
import { PortfolioMetrics } from './types';
import { ZERO } from './utils/decimal';
import {
  isFxRatesUnavailableError,
  isPriceDataUnavailableError,
  priceDataUnavailableTickers,
} from './utils/api';
import { useAccountPreferences } from './hooks/useAccountPreferences';

// ---------------------------------------------------------------------------
// Auth context — shared between layout and login route. The context value's
// type and consumer hook live in `./auth-context` to avoid a circular import
// between App.tsx and feature components that need to rotate the access
// token (settings/Password panel re-login, sign-out-other-sessions).
// ---------------------------------------------------------------------------

import { AuthContext, useAuthContext } from './auth-context';
import { MaskingProvider } from './masking-context';
import { mobileHeadingFor } from './components/mobilePageHeading';

// ---------------------------------------------------------------------------
// Layout — auth guard + app shell
// ---------------------------------------------------------------------------

/**
 * Stale-FX banner copy. `asOf` is the FX provider's own publication time (ADR-66)
 * — null when the vintage is unknown, in which case we say the weaker TRUE
 * thing rather than inventing a time.
 */
function formatStaleAsOf(
  asOf: string | null,
  language: string,
  t: TFunction,
): string {
  if (asOf === null) return t('dashboard.banners.fxStale');
  try {
    const time = new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(asOf));
    return t('dashboard.banners.fxStaleAsOf', { time });
  } catch {
    return t('dashboard.banners.fxStale');
  }
}

function AuthenticatedLayout() {
  const { isAuthenticated, handleLogout } = useAuthContext();
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const settingsQuery = useUserSettings(isAuthenticated);
  // FX banner is driven solely by the metrics query: the server already
  // decides whether FX is needed and only returns 503 / FX_RATES_UNAVAILABLE
  // when it both needs FX and can't reach the provider. No client-side
  // `needsFXRates` heuristic anymore.
  const metricsQuery = usePortfolioMetrics(isAuthenticated);
  const fxRatesMissing = isFxRatesUnavailableError(metricsQuery.error);
  // Price twin of the FX banner: the metrics endpoint refuses to serve a NAV
  // computed with a missing live price (503 PRICE_DATA_UNAVAILABLE, names the
  // tickers). The positions list stays up — it serves the gap as `--` rows.
  const priceDataMissing = isPriceDataUnavailableError(metricsQuery.error);
  const missingPriceTickers = priceDataUnavailableTickers(metricsQuery.error);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const navigate = useNavigate();

  // `?action=import` navigates to the dedicated import page from anywhere (e.g.
  // the open-positions empty-state CTA), mirroring the `?action=add` trigger.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('action') === 'import') {
      setSearchParams({}, { replace: true });
      navigate('/import');
    }
  }, [searchParams, setSearchParams, navigate]);

  // Theme + language: the account's saved values, or (right after login)
  // the picks made on the signed-out front page.
  useAccountPreferences(
    isAuthenticated,
    settingsQuery.isSuccess ? settingsQuery.data : undefined,
  );

  // A sign-out the user asked for (set together with it, so the first
  // signed-out render sees both). It only steers that one redirect: it is
  // forgotten once the front page shows, or at the next sign-in.
  const view = signedOutView(location.pathname);
  if (signingOut && (isAuthenticated || view.kind === 'landing')) {
    setSigningOut(false);
  }

  if (!isAuthenticated) {
    // Signed out: `/` is the public front page and `/login` is the same page
    // with the sign-in dialog open — one element for both paths, so opening
    // and closing the dialog does not rebuild the page. Any other page sends
    // the visitor to sign in (an expired session, an old bookmark) — except
    // after a deliberate sign-out, which shows the front page itself.
    if (view.kind === 'landing') {
      return <LandingPage dialogOpen={view.dialogOpen} />;
    }
    return <Navigate to={signingOut ? '/' : '/login'} replace />;
  }

  // The generic mobile heading, or null when the route heads itself (or
  // deliberately shows no title). Table + rule both live in
  // `mobilePageHeading.tsx`, where they can be tested together.
  const mobileHeading = mobileHeadingFor(location.pathname);

  // App-wide announcements (every route, not just the dashboard) — both
  // describe a degraded backend, which affects any page showing money.
  // Assembled as a list so several can show at once.
  const layoutBanners: BannerItem[] = [];
  if (fxRatesMissing) {
    layoutBanners.push({
      id: 'fx-unavailable',
      message: t('errors.fxRatesUnavailable'),
    });
  }
  if (priceDataMissing) {
    layoutBanners.push({
      id: 'price-unavailable',
      message:
        missingPriceTickers.length > 0
          ? t('errors.priceDataUnavailableFor', {
              tickers: missingPriceTickers.join(', '),
            })
          : t('errors.priceDataUnavailable'),
    });
  }
  // Stale FX lives here rather than inside DashboardPage so the app has ONE
  // announcement stack with one ordering — two independent stacks would render
  // as two identical groups on the dashboard, separated by the first one's
  // margin. It also means the positions list, which spends the same degraded
  // rates, says so too.
  if (metricsQuery.data?.fxRatesStale === true) {
    const asOf = metricsQuery.data.fxRatesAsOf;
    layoutBanners.push({
      id: 'fx-stale',
      // A bad locale tag or unparseable instant would throw a RangeError from
      // inside the layout's render and take down every authenticated route for
      // one banner. Degrade to the time-less wording instead.
      message: formatStaleAsOf(asOf, i18n.language, t),
    });
  }

  return (
    // Column flex so the footer sits at the bottom of short pages. Without it
    // the page colour shows below the footer — invisible in light mode, a
    // clear band in dark mode.
    <div className="min-h-screen flex flex-col bg-bg-page">
      <AppHeader
        mobileMenuOpen={mobileMenuOpen}
        onMobileMenuOpenChange={setMobileMenuOpen}
        onShowImport={() => navigate('/import')}
        onLogout={() => {
          setSigningOut(true);
          handleLogout();
        }}
      />

      <main className={`flex-1 w-full max-w-[1440px] mx-auto ${PAGE_GUTTER}`}>
        <AnnouncementBanners
          banners={layoutBanners}
          toneLabels={{
            warning: t('a11y.bannerTone.warning'),
            info: t('a11y.bannerTone.info'),
            danger: t('a11y.bannerTone.danger'),
          }}
        />

        {mobileHeading && (
          <div className="md:hidden mb-4">
            <h2 className="text-xl font-semibold text-fg flex items-center gap-2">
              {mobileHeading.icon}
              {t(mobileHeading.labelKey)}
            </h2>
          </div>
        )}

        <Outlet />
      </main>

      <AppFooter />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page wrappers — each fetches its own data
// ---------------------------------------------------------------------------

/**
 * Converts a `?action=add` search param into a local boolean state trigger.
 * This avoids a timing race: child components call `onAddDialogClose` on mount
 * (when their internal dialog state is still `false`), which must be a plain
 * React setState — not a router `setSearchParams` call — so it batches
 * correctly with the child's own `setIsDialogOpen(true)`.
 */
function useAddDialogTrigger() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [trigger, setTrigger] = useState(false);

  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      setTrigger(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  return { openAddDialog: trigger, onAddDialogClose: () => setTrigger(false) };
}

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

function DashboardPage() {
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

function PositionsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  return (
    <PositionList
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
    />
  );
}

function TransactionsPage() {
  // Open positions feed the edit-transaction dialog's position dropdown. Adding
  // a transaction is initiated from a position (PositionList → closed-row "add
  // transaction" affordance / position detail), not from this page.
  const openPositionsQuery = useOpenPositions(true);
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <TransactionManager
      positions={openPositionsQuery.data ?? []}
      tags={tagsQuery.data ?? []}
      isLoading={
        openPositionsQuery.isLoading ||
        tagsQuery.isLoading ||
        settingsQuery.isLoading
      }
    />
  );
}

function CashflowsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <CashflowManager
      tags={tagsQuery.data ?? []}
      currency={settingsQuery.data?.currency ?? 'USD'}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={tagsQuery.isLoading || settingsQuery.isLoading}
    />
  );
}

function FXConversionsPage() {
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <FXConversionManager
      tags={tagsQuery.data ?? []}
      currency={settingsQuery.data?.currency ?? 'USD'}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={tagsQuery.isLoading || settingsQuery.isLoading}
    />
  );
}

// ---------------------------------------------------------------------------
// Router (data router API — recommended in react-router v7)
// ---------------------------------------------------------------------------

const router = createBrowserRouter([
  // Public on purpose, and OUTSIDE AuthenticatedLayout: the signup screen
  // links here before an account exists, and Google's OAuth verification
  // needs a privacy policy that is reachable without signing in. It must stay
  // above the `*` catch-all below, which would otherwise swallow it.
  { path: '/legal', element: <LegalPage /> },
  // The obvious URLs. External consumers type or configure these — Google's
  // OAuth console field, app-store listings, anyone guessing — and without
  // them the `*` catch-all below sends a signed-out visitor to the front page,
  // which looks like the policy does not exist.
  { path: '/privacy', element: <Navigate to="/legal#privacy" replace /> },
  { path: '/terms', element: <Navigate to="/legal#terms" replace /> },
  {
    element: <AuthenticatedLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      // Signed out, the layout itself shows the front page with the sign-in
      // dialog open here. Signed in, there is nothing to sign in to.
      { path: 'login', element: <Navigate to="/" replace /> },
      { path: 'positions', element: <PositionsPage /> },
      { path: 'transactions', element: <TransactionsPage /> },
      { path: 'cashflows', element: <CashflowsPage /> },
      { path: 'fx-conversions', element: <FXConversionsPage /> },
      { path: 'import', element: <ImportPage /> },
      { path: 'roadmap', element: <RoadmapPage /> },
      { path: 'support', element: <SupportPage /> },
      {
        path: 'settings',
        element: <SettingsPage />,
        children: [
          { index: true, element: <Navigate to="profile" replace /> },
          { path: 'profile', element: <ProfilePanel /> },
          { path: 'password', element: <PasswordPanel /> },
          { path: 'connections', element: <ConnectionsPanel /> },
          { path: 'currency', element: <CurrencyPanel /> },
          { path: 'r-unit', element: <RUnitPanel /> },
          { path: 'language', element: <LanguagePanel /> },
          { path: 'timezone', element: <TimezonePanel /> },
        ],
      },
      ...(IS_DEV
        ? [{ path: 'developer-tools', element: <DeveloperToolsPage /> }]
        : []),
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export default function App() {
  const { t } = useTranslation();
  const auth = useAuth();

  if (auth.isCheckingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-bg-page">
        <div className="text-center">
          <TrendingUp className="w-12 h-12 text-primary mx-auto mb-4 animate-pulse" />
          <p className="text-fg-muted">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={auth}>
      <MaskingProvider>
        <DialogProvider>
          <RouterProvider router={router} />
        </DialogProvider>
      </MaskingProvider>
    </AuthContext.Provider>
  );
}
