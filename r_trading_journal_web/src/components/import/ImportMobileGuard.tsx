import { useTranslation } from 'react-i18next';
import { Upload } from 'lucide-react';

/**
 * Desktop-only notice for the import page. Reviewing tabular import rows on a
 * phone is cramped, so the import flow is intentionally desktop-only (user
 * decision). Rendered in place of the wizard below the mobile breakpoint —
 * kept in the normal content flow (not a full-screen overlay) so the app
 * header stays usable and the user can navigate away.
 */
export function ImportMobileGuard() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center gap-3 text-center min-h-[60vh] px-6">
      <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary-soft text-primary">
        <Upload className="w-5 h-5" />
      </span>
      <h2 className="text-lg font-bold text-fg">
        {t('import.mobileGuard.title')}
      </h2>
      <p className="text-sm text-fg-muted max-w-xs leading-relaxed">
        {t('import.mobileGuard.body')}
      </p>
    </div>
  );
}
