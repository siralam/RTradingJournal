import { TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The whole-screen "loading" view: while the session is checked, and while
 * a page's file is still downloading on a screen that has nothing to show
 * yet. One look for both, so the first load never flickers between two.
 */
export function AppLoadingScreen() {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen flex items-center justify-center bg-bg-page">
      <div className="text-center">
        <TrendingUp className="w-12 h-12 text-primary mx-auto mb-4 animate-pulse" />
        <p className="text-fg-muted">{t('common.loading')}</p>
      </div>
    </div>
  );
}
