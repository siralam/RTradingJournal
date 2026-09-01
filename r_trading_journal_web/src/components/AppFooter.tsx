import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  copyrightYears,
  FIRST_PUBLISHED_YEAR,
  getAppVersion,
} from '../utils/appVersion';

export function AppFooter() {
  const { t } = useTranslation();
  const version = getAppVersion();

  return (
    <footer className="mt-12 border-t border-border bg-surface">
      <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-3 px-4 py-6 text-sm text-fg-muted sm:px-6 md:flex-row md:justify-between md:gap-6 lg:px-8">
        <div className="flex flex-col items-center gap-1 sm:flex-row sm:gap-6">
          <span className="text-xs">{version.label}</span>
          <span>
            {t('app.copyright', {
              years: copyrightYears(FIRST_PUBLISHED_YEAR, version.buildYear),
            })}
          </span>
        </div>

        {/* Support sits OUTSIDE the legal landmark: a screen-reader user
            enumerating landmarks is told that region is legal pages, and
            would not look inside it for help. The generous padding matches
            the legal links — on a phone this footer is one of only two routes
            to the page. */}
        <div className="flex items-center">
          <Link
            to="/support"
            className="-my-2 px-3 py-2 transition-colors hover:text-primary"
          >
            {t('nav.support')}
          </Link>
        </div>

        <nav aria-label={t('nav.legalLinks')} className="flex items-center">
          {/* Generous vertical padding, negated by the matching margin so the
              row keeps its height: on a phone this footer is the ONLY route to
              these pages, and bare `text-sm` links are a ~20px target, under
              the 24px WCAG 2.5.8 minimum. */}
          <Link
            to="/legal#privacy"
            className="-my-2 px-3 py-2 transition-colors hover:text-primary"
          >
            {t('nav.privacy')}
          </Link>
          <Link
            to="/legal#terms"
            className="-my-2 px-3 py-2 transition-colors hover:text-primary"
          >
            {t('nav.terms')}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
