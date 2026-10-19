import { Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SettingsSideNav } from './SettingsSideNav';
import { SettingsMobilePicker } from './SettingsMobilePicker';

/**
 * Universal settings shell. Side-nav on the left (desktop) or section picker
 * (mobile); the active panel renders into the right-hand column via Outlet.
 * The deep-link contract is the URL path itself — `/settings/<section>` —
 * which means each MemberMenu shortcut routes straight to the right panel and
 * the browser back-button "just works".
 */
export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-[1200px] mx-auto pb-20">
      <header className="hidden md:block mb-6">
        <h1 className="text-[22px] font-bold tracking-tight text-fg leading-tight m-0">
          {t('settings.title')}
        </h1>
      </header>

      <SettingsMobilePicker />

      <div className="md:grid md:grid-cols-[232px_minmax(0,1fr)] md:gap-8 md:items-start">
        <SettingsSideNav />
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
