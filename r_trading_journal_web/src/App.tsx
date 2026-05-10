import { createContext, useContext, useEffect, useState } from 'react';
import {
  createBrowserRouter,
  RouterProvider,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
  useOutletContext,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LoginPage } from './components/LoginPage';
import { Dashboard } from './components/Dashboard';
import { TransactionManager } from './components/transactions/TransactionManager';
import { CashflowManager } from './components/cashflows/CashflowManager';
import { FXConversionManager } from './components/fx-conversions/FXConversionManager';
import { PositionList } from './components/positions/PositionList';
import { SettingsPage } from './components/SettingsPage';
import { DialogProvider } from './components/DialogProvider';
import { ImportDataDialog } from './components/ImportDataDialog';
import { AppHeader } from './components/AppHeader';
import { AppFooter } from './components/AppFooter';
import {
  TrendingUp,
  LayoutDashboard,
  ArrowLeftRight,
  Briefcase,
  DollarSign,
  Repeat,
  Settings,
  AlertTriangle,
} from 'lucide-react';
import {
  useAuth,
  usePortfolioData,
  useOpenPositions,
  usePortfolioMetrics,
  useTags,
  useUserSettings,
} from './hooks';
import { DateFilter, PortfolioMetrics } from './types';
import { ZERO } from './utils/decimal';
import { applyLanguagePreference } from './utils/language';

// ---------------------------------------------------------------------------
// Auth context — shared between layout and login route
// ---------------------------------------------------------------------------

interface AuthContextType {
  isAuthenticated: boolean;
  handleLogin: (token: string) => void;
  handleLogout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

function useAuthContext() {
  const ctx = useContext(AuthContext);
  if (!ctx)
    throw new Error('useAuthContext must be used within AuthContext.Provider');
  return ctx;
}

// ---------------------------------------------------------------------------
// Portfolio context — passed via Outlet
// ---------------------------------------------------------------------------

type PortfolioContext = ReturnType<typeof usePortfolioData>;

function usePortfolioContext() {
  return useOutletContext<PortfolioContext>();
}

// ---------------------------------------------------------------------------
// Route metadata for mobile page title
// ---------------------------------------------------------------------------

const ROUTE_META: Record<string, { icon: React.ReactNode; labelKey: string }> =
  {
    '/': {
      icon: <LayoutDashboard className="w-5 h-5" />,
      labelKey: 'nav.dashboard',
    },
    '/positions': {
      icon: <Briefcase className="w-5 h-5" />,
      labelKey: 'nav.positions',
    },
    '/transactions': {
      icon: <ArrowLeftRight className="w-5 h-5" />,
      labelKey: 'nav.transactions',
    },
    '/cashflows': {
      icon: <DollarSign className="w-5 h-5" />,
      labelKey: 'nav.cashflows',
    },
    '/fx-conversions': {
      icon: <Repeat className="w-5 h-5" />,
      labelKey: 'nav.fxConversions',
    },
    '/settings': {
      icon: <Settings className="w-5 h-5" />,
      labelKey: 'nav.settings',
    },
  };

// ---------------------------------------------------------------------------
// Layout — auth guard + app shell
// ---------------------------------------------------------------------------

function AuthenticatedLayout() {
  const { isAuthenticated, handleLogout } = useAuthContext();
  const { t } = useTranslation();
  const location = useLocation();
  const portfolioData = usePortfolioData(isAuthenticated);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const preferredLanguage = portfolioData.settings.preferredLanguage ?? null;
  useEffect(() => {
    if (!isAuthenticated) return;
    applyLanguagePreference(preferredLanguage);
  }, [isAuthenticated, preferredLanguage]);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  const meta = ROUTE_META[location.pathname] ?? ROUTE_META['/'];

  return (
    <div className="min-h-screen bg-gray-50">
      <AppHeader
        currency={portfolioData.settings.currency}
        mobileMenuOpen={mobileMenuOpen}
        onMobileMenuOpenChange={setMobileMenuOpen}
        onShowImport={() => setShowImportDialog(true)}
        onLogout={handleLogout}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8">
        {portfolioData.needsFXRates && portfolioData.fxRatesError && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{t('errors.fxRatesUnavailable')}</span>
          </div>
        )}

        <div className="md:hidden mb-4">
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            {meta.icon}
            {t(meta.labelKey)}
          </h2>
        </div>

        <Outlet context={portfolioData} />
      </main>

      <AppFooter />
      <ImportDataDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Login route
// ---------------------------------------------------------------------------

function LoginRoute() {
  const { isAuthenticated, handleLogin } = useAuthContext();

  useEffect(() => {
    if (!isAuthenticated) {
      applyLanguagePreference(null);
    }
  }, [isAuthenticated]);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <LoginPage onLogin={handleLogin} />;
}

// ---------------------------------------------------------------------------
// Page wrappers — bridge router context to existing component props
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
  twrr: ZERO,
  marketExposure: ZERO,
  cashBalance: ZERO,
};

/**
 * DashboardPage is self-sufficient: it reads server-aggregated metrics +
 * open positions directly via dedicated hooks, no longer relying on the
 * legacy `usePortfolioContext` pipeline. Date filter + tag filter are
 * UI-only state (the date filter does not yet drive any server query —
 * historical/period metrics are a future feature; today only the mocked
 * benchmark chart consumes the value).
 */
function DashboardPage() {
  const navigate = useNavigate();

  const metricsQuery = usePortfolioMetrics(true);
  const openPositionsQuery = useOpenPositions(true);
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL');
  const [selectedTagFilter, setSelectedTagFilter] = useState<string[]>([]);

  const toggleTagFilter = (tagId: string) => {
    setSelectedTagFilter((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
  };
  const clearTagFilters = () => setSelectedTagFilter([]);

  const metrics = metricsQuery.data ?? EMPTY_METRICS;
  const allOpenPositions = openPositionsQuery.data ?? [];
  const tags = tagsQuery.data ?? [];
  const currency = settingsQuery.data?.currency ?? 'USD';

  // Tag filter is applied here so the Dashboard's exposure-by-tag chart and
  // any future per-position widgets see only the selected slice.
  const positions =
    selectedTagFilter.length > 0
      ? allOpenPositions.filter((p) =>
          selectedTagFilter.some((tagId) => p.tags.includes(tagId)),
        )
      : allOpenPositions;

  const isLoading =
    metricsQuery.isLoading ||
    openPositionsQuery.isLoading ||
    tagsQuery.isLoading ||
    settingsQuery.isLoading;

  return (
    <Dashboard
      metrics={metrics}
      positions={positions}
      dateFilter={dateFilter}
      onDateFilterChange={setDateFilter}
      tags={tags}
      selectedTags={selectedTagFilter}
      currency={currency}
      onToggleTagFilter={toggleTagFilter}
      onClearTagFilters={clearTagFilters}
      isLoading={isLoading}
      onAddPosition={() => navigate('/positions?action=add')}
      fxRatesMissing={metricsQuery.isError}
    />
  );
}

function PositionsPage() {
  // PositionList is now self-sufficient (reads server-aggregated data via
  // useOpenPositions / useClosedPositions / useUserSettings / useTags) — no
  // longer needs the legacy `usePortfolioContext` aggregation pipe.
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();

  return (
    <PositionList
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
    />
  );
}

function TransactionsPage() {
  const ctx = usePortfolioContext();
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();

  return (
    <TransactionManager
      transactions={ctx.transactions}
      positions={ctx.positions}
      tags={ctx.tags}
      currency={ctx.settings.currency}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={ctx.isLoading}
    />
  );
}

function CashflowsPage() {
  const ctx = usePortfolioContext();
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();

  return (
    <CashflowManager
      cashflows={ctx.cashflows}
      tags={ctx.tags}
      currency={ctx.settings.currency}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={ctx.isLoading}
    />
  );
}

function FXConversionsPage() {
  const ctx = usePortfolioContext();
  const { openAddDialog, onAddDialogClose } = useAddDialogTrigger();

  return (
    <FXConversionManager
      fxConversions={ctx.fxConversions}
      tags={ctx.tags}
      currency={ctx.settings.currency}
      openAddDialog={openAddDialog}
      onAddDialogClose={onAddDialogClose}
      isLoading={ctx.isLoading}
    />
  );
}

function SettingsRoute() {
  const ctx = usePortfolioContext();

  return (
    <SettingsPage
      tags={ctx.tags}
      nav={ctx.metrics.nav}
      isLoading={ctx.isLoading}
    />
  );
}

// ---------------------------------------------------------------------------
// Router (data router API — recommended in react-router v7)
// ---------------------------------------------------------------------------

const router = createBrowserRouter([
  { path: '/login', element: <LoginRoute /> },
  {
    element: <AuthenticatedLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'positions', element: <PositionsPage /> },
      { path: 'transactions', element: <TransactionsPage /> },
      { path: 'cashflows', element: <CashflowsPage /> },
      { path: 'fx-conversions', element: <FXConversionsPage /> },
      { path: 'settings', element: <SettingsRoute /> },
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
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <TrendingUp className="w-12 h-12 text-primary mx-auto mb-4 animate-pulse" />
          <p className="text-gray-600">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={auth}>
      <DialogProvider>
        <RouterProvider router={router} />
      </DialogProvider>
    </AuthContext.Provider>
  );
}
