import { useTranslation } from 'react-i18next';

export function AppFooter() {
  const { t } = useTranslation();

  return (
    <footer className="hidden md:block bg-white border-t border-gray-200 mt-12">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex items-center justify-between text-sm text-gray-500">
          <div className="flex items-center gap-6">
            <span className="text-xs text-gray-400">{t('app.version')}</span>
            <span>{t('app.copyright')}</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="#" className="hover:text-primary transition-colors">
              {t('nav.help')}
            </a>
            <a href="#" className="hover:text-primary transition-colors">
              {t('nav.privacy')}
            </a>
            <a href="#" className="hover:text-primary transition-colors">
              {t('nav.terms')}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
