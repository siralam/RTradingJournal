import { Suspense, useEffect, useRef, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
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
import { PAGE_GUTTER } from './components/pageGutter';
import { signedOutView } from './components/landing/signedOutView';
import { DialogProvider } from './components/DialogProvider';
import { AppHeader } from './components/AppHeader';
import { AppFooter } from './components/AppFooter';
import { AppLoadingScreen } from './components/AppLoadingScreen';
import { PageLoadingBar, ShownLocation } from './components/PageLoadingBar';
import { MOBILE_BREAKPOINT } from './components/ds-primitives/use-mobile';
import { RouteErrorScreen } from './components/RouteErrorScreen';
// Every page is its own file, downloaded when first needed (`routes/`).
import {
  BrokerSyncPage,
  CashflowsPage,
  ConnectionsPanel,
  CurrencyPanel,
  DashboardPage,
  DeveloperToolsPage,
  FXConversionsPage,
  ImportPage,
  LandingPage,
  LanguagePanel,
  LegalPage,
  PasswordPanel,
  PositionsPage,
  ProfilePanel,
  RoadmapPage,
  ExportPage,
  RUnitPanel,
  SettingsPage,
  SupportPage,
  ToolsPage,
  TimezonePanel,
  DisplayPanel,
  TransactionsPage,
} from './routes/pages';
import { loadCorePages, pagesToPrefetch } from './routes/pageLoaders';
import { prefetch, prefetchWhenIdle } from './routes/pageLoading';
import { useAuth, usePortfolioMetrics, useUserSettings } from './hooks';
import {
  AnnouncementBanners,
  type BannerItem,
} from './components/ds/AnnouncementBanner';
import type { TFunction } from 'i18next';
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
 * Stale-FX banner copy. `asOf` is the FX provider's own publication time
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

  // The sign-in dialog is open: download the dashboard's file while the
  // visitor types, so signing in shows it at once (no loading screen). A
  // short wait first, so a visitor who lands on /login directly gets the
  // front page's own files first; typing takes longer than that anyway.
  const signingIn =
    !isAuthenticated && view.kind === 'landing' && view.dialog === 'signIn';
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setTimeout(
      () => prefetch(loadCorePages),
      SIGN_IN_PREFETCH_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [signingIn]);

  // Signed in: once the first data has arrived and the screen is idle,
  // quietly download the other pages, so a later click on one does not
  // wait (skipped when saving data). Started once per sign-in.
  //
  // "Arrived" = requests were seen and have all finished. A query only
  // counts as fetching after the first draw, so "nothing fetching" at mount
  // does NOT mean the data is here. If no request is ever seen, it starts
  // anyway after PREFETCH_FALLBACK_MS.
  const fetching = useIsFetching() > 0;
  const sawFetching = useRef(false);
  const stopPrefetch = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!isAuthenticated || stopPrefetch.current) return;
    const start = () => {
      const isPhone = window.innerWidth < MOBILE_BREAKPOINT;
      stopPrefetch.current = prefetchWhenIdle(pagesToPrefetch(isPhone));
    };
    if (fetching) {
      sawFetching.current = true;
      return;
    }
    if (sawFetching.current) {
      start();
      return;
    }
    const timer = window.setTimeout(start, PREFETCH_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated, fetching]);
  useEffect(() => {
    const stop = () => {
      stopPrefetch.current?.();
      stopPrefetch.current = null;
      sawFetching.current = false;
    };
    if (!isAuthenticated) stop();
    return stop;
  }, [isAuthenticated]);

  if (!isAuthenticated) {
    // Signed out: `/` is the public front page and `/login` is the same page
    // with the sign-in dialog open — one element for both paths, so opening
    // and closing the dialog does not rebuild the page. Any other page sends
    // the visitor to sign in (an expired session, an old bookmark) — except
    // after a deliberate sign-out, which shows the front page itself.
    if (view.kind === 'landing') {
      return <LandingPage dialog={view.dialog} />;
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
// Router (data router API — recommended in react-router v7)
// ---------------------------------------------------------------------------

/** See the sign-in prefetch in `AuthenticatedLayout`. */
const SIGN_IN_PREFETCH_DELAY_MS = 1_500;
/** See the idle prefetch in `AuthenticatedLayout`. */
const PREFETCH_FALLBACK_MS = 10_000;

const router = createBrowserRouter([
  {
    // Every page, with `ShownLocation` telling the loading bar which page
    // is on screen.
    element: (
      <>
        <ShownLocation />
        <Outlet />
      </>
    ),
    // A page that fails to draw, or whose file cannot be downloaded, shows
    // this instead of the router's built-in developer error screen.
    errorElement: (
      <>
        <ShownLocation />
        <RouteErrorScreen />
      </>
    ),
    children: [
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
          // The reset-email link. Signed out, the layout shows it as a dialog
          // on the front page; a signed-in visitor goes to the dashboard.
          { path: 'reset-password', element: <Navigate to="/" replace /> },
          { path: 'positions', element: <PositionsPage /> },
          { path: 'transactions', element: <TransactionsPage /> },
          { path: 'cashflows', element: <CashflowsPage /> },
          { path: 'fx-conversions', element: <FXConversionsPage /> },
          { path: 'broker-sync', element: <BrokerSyncPage /> },
          { path: 'tools', element: <ToolsPage /> },
          { path: 'import', element: <ImportPage /> },
          { path: 'export', element: <ExportPage /> },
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
              { path: 'display', element: <DisplayPanel /> },
              { path: 'timezone', element: <TimezonePanel /> },
            ],
          },
          ...(DeveloperToolsPage
            ? [{ path: 'developer-tools', element: <DeveloperToolsPage /> }]
            : []),
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export default function App() {
  const auth = useAuth();

  if (auth.isCheckingSession) return <AppLoadingScreen />;

  return (
    <AuthContext.Provider value={auth}>
      <MaskingProvider>
        <DialogProvider>
          {/* The one wait for a page's file. The first screen's files are
              downloaded before the app draws (`main.tsx`), and a link keeps
              the current page on screen while the next one downloads, so
              this shows only when nothing else can (e.g. after signing out,
              before the front page's file is here). */}
          <Suspense fallback={<AppLoadingScreen />}>
            <RouterProvider router={router} />
          </Suspense>
          <PageLoadingBar router={router} />
        </DialogProvider>
      </MaskingProvider>
    </AuthContext.Provider>
  );
}
