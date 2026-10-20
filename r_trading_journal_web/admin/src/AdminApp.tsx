import { useEffect } from 'react';
import {
  createBrowserRouter,
  Navigate,
  RouterProvider,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, LogOut, TrendingUp } from 'lucide-react';
import { BrandMark } from '@/components/ds';
import { OnboardingCard } from '@/components/auth/OnboardingCard';
import { DialogProvider } from '@/components/DialogProvider';
import { Button } from '@/components/ds-primitives/button';
import { useAuth, useUserSettings } from '@/hooks';
import { AuthContext, useAuthContext } from '@/auth-context';
import { MaskingProvider, useMasking } from '@/masking-context';
import { applyLanguagePreference } from '@/utils/language';
import { AdminPage } from './components/AdminPage';

/**
 * Admin console root (see vite.admin.config.ts). A deliberately thin shell: same
 * JWT auth flow as the user app (shared OnboardingCard + useAuth against the
 * same API; the token lives in THIS origin's localStorage), but its own
 * minimal header — the user app's AppHeader (nav, notifications, quick-add)
 * has no business here. The real access gate is server-side (AdminGuard,
 * 404 for non-admins) plus the Caddy knock-gate in production; everything
 * client-side is cosmetic.
 */

function MaskToggle() {
  const { t } = useTranslation();
  const { masked, toggleMasked } = useMasking();
  return (
    <button
      type="button"
      aria-label={t(masked ? 'header.showAmounts' : 'header.maskAmounts')}
      aria-pressed={masked}
      title={t(masked ? 'header.showAmounts' : 'header.maskAmounts')}
      onClick={toggleMasked}
      className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-surface transition-colors hover:bg-surface-sunken ${
        masked
          ? 'text-primary hover:text-primary'
          : 'text-fg-muted hover:text-fg'
      }`}
    >
      {masked ? (
        <EyeOff className="w-[18px] h-[18px]" />
      ) : (
        <Eye className="w-[18px] h-[18px]" />
      )}
    </button>
  );
}

function AdminShell() {
  const { isAuthenticated, handleLogout } = useAuthContext();
  const { t } = useTranslation();
  const settingsQuery = useUserSettings(isAuthenticated);

  const preferredLanguage = settingsQuery.data?.preferredLanguage ?? null;
  useEffect(() => {
    if (!isAuthenticated) return;
    applyLanguagePreference(preferredLanguage);
  }, [isAuthenticated, preferredLanguage]);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-40 bg-surface border-b border-border">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={20} className="text-primary shrink-0" />
            <span className="text-sm font-semibold text-fg truncate">
              {t('app.name')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <MaskToggle />
            <Button variant="neutral" size="sm" onClick={handleLogout}>
              <LogOut className="w-4 h-4 mr-1.5" />
              {t('auth.signOut')}
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8">
        <AdminPage />
      </main>
    </div>
  );
}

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

  return <OnboardingCard onLogin={handleLogin} />;
}

const router = createBrowserRouter([
  { path: '/login', element: <LoginRoute /> },
  { path: '/', element: <AdminShell /> },
  { path: '*', element: <Navigate to="/" replace /> },
]);

export default function AdminApp() {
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
      <MaskingProvider>
        <DialogProvider>
          <RouterProvider router={router} />
        </DialogProvider>
      </MaskingProvider>
    </AuthContext.Provider>
  );
}
