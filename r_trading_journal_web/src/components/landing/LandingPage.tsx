import {
  ArrowRight,
  EyeOff,
  Globe,
  Moon,
  Smartphone,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthContext } from '../../auth-context';
import {
  copyrightYears,
  FIRST_PUBLISHED_YEAR,
  getAppVersion,
} from '../../utils/appVersion';
import { applyTheme, useAppliedTheme } from '../../utils/theme';
import { BrandMark } from '../ds';
import { AuthDialog } from './AuthDialog';
import { ResetPasswordDialog } from './ResetPasswordDialog';
import type { LandingDialog } from './signedOutView';
import { LanguageMenu } from './LanguageMenu';
import { AssetsPreview } from './preview/AssetsPreview';
import { BenchmarksPreview } from './preview/BenchmarksPreview';
import { CurrenciesPreview } from './preview/CurrenciesPreview';
import { DashboardPreview } from './preview/DashboardPreview';
import { ImportPreview } from './preview/ImportPreview';
import { RiskPreview } from './preview/RiskPreview';
import { StrategiesPreview } from './preview/StrategiesPreview';
import { TagsPreview } from './preview/TagsPreview';
import './landing.css';

/**
 * The public front page — what a signed-out visitor sees at `/`.
 * Transcribed from the Claude Design project (`Front Page.html`).
 *
 * Every "Log in" / "Sign up" / "Get started" button goes to `/login`, which
 * is this same page with the sign-in dialog open (`dialog`). The dialog
 * state lives in the URL, so the Back button closes it and `/login` links
 * from elsewhere (sign-in expired, old bookmarks) keep working.
 * `/reset-password` (the link in the reset email) opens the "choose a new
 * password" dialog on this same page.
 */

// The seven highlights, in page order. Each shows its `Preview`: the real
// product UI on the demo account, as a picture. The box width comes from
// its key (`lp-f-<key>` in landing.css), so reordering needs no CSS change.
const FEATURES: ReadonlyArray<{ key: string; Preview: ComponentType }> = [
  { key: 'benchmarks', Preview: BenchmarksPreview },
  { key: 'tags', Preview: TagsPreview },
  { key: 'risk', Preview: RiskPreview },
  { key: 'assets', Preview: AssetsPreview },
  { key: 'strategies', Preview: StrategiesPreview },
  { key: 'currencies', Preview: CurrenciesPreview },
  { key: 'import', Preview: ImportPreview },
];

// `hideOnPhone` leaves a chip out of the phone layout, where it would
// only say the obvious.
const EXTRAS: ReadonlyArray<{
  key: string;
  icon: LucideIcon;
  hideOnPhone?: boolean;
}> = [
  { key: 'privacy', icon: EyeOff },
  { key: 'languages', icon: Globe },
  { key: 'phone', icon: Smartphone, hideOnPhone: true },
];

/**
 * Light/dark switch for a signed-out visitor. It only changes this device
 * (`applyTheme`), unlike the app header's toggle, which saves to the account.
 */
function ThemeButton({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const isDark = useAppliedTheme() === 'dark';
  const label = t(
    isDark ? 'header.switchToLightMode' : 'header.switchToDarkMode',
  );
  return (
    <button
      type="button"
      className={`lp-icobtn ${className}`}
      aria-label={label}
      title={label}
      onClick={() => applyTheme(isDark ? 'light' : 'dark')}
    >
      {isDark ? (
        <Sun size={16} aria-hidden="true" />
      ) : (
        <Moon size={16} aria-hidden="true" />
      )}
    </button>
  );
}

export function LandingPage({ dialog }: { dialog: LandingDialog | null }) {
  const { t, i18n } = useTranslation();
  const { handleLogin } = useAuthContext();
  const navigate = useNavigate();
  const location = useLocation();
  // Opening pushes `/login`, so closing can step Back to the page the
  // visitor was on. A `/login` reached from outside (a link, a redirect)
  // has nothing of ours to go back to, so it is replaced by `/` instead.
  const openAuth = () =>
    navigate('/login', { state: { openedFromLanding: true } });
  const closeAuth = () => {
    const state = location.state as { openedFromLanding?: boolean } | null;
    if (state?.openedFromLanding) navigate(-1);
    else navigate('/', { replace: true });
  };
  const years = copyrightYears(FIRST_PUBLISHED_YEAR, getAppVersion().buildYear);
  const isChinese = i18n.language.startsWith('zh');

  return (
    <div className={`lp${isChinese ? ' lp-lang-zh' : ''}`}>
      <header className="lp-top">
        <div className="lp-wrap lp-top-in">
          <Link
            to="/"
            replace={location.pathname === '/'}
            className="lp-brand"
            aria-label={t('landing.brandHome')}
          >
            <BrandMark size={26} />
            <span>{t('app.name')}</span>
          </Link>
          <div className="lp-top-r">
            <LanguageMenu />
            <ThemeButton className="lp-theme" />
            <span className="lp-top-sep" aria-hidden="true" />
            <button
              type="button"
              className="lp-btn lp-btn-ghost"
              onClick={openAuth}
            >
              {t('landing.login')}
            </button>
            <button
              type="button"
              className="lp-btn lp-btn-primary lp-signup"
              onClick={openAuth}
            >
              {t('landing.signup')}
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-wrap">
            <div className="lp-hero-copy">
              <h1 className="lp-h1">
                {t('landing.heroTitle')
                  .split('\n')
                  // The space keeps the two parts apart for screen readers.
                  .map((line, i) => (
                    <span key={line}>
                      {i > 0 && ' '}
                      {line}
                    </span>
                  ))}
              </h1>
              <div>
                <p className="lp-lede">{t('landing.heroSub')}</p>
                <div className="lp-hero-cta">
                  <button
                    type="button"
                    className="lp-btn lp-btn-primary lp-btn-lg"
                    onClick={openAuth}
                  >
                    {t('landing.getStarted')}
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="lp-btn lp-btn-outline lp-btn-lg"
                    onClick={openAuth}
                  >
                    {t('landing.login')}
                  </button>
                </div>
                <p className="lp-aud">{t('landing.heroAudience')}</p>
              </div>
            </div>
          </div>
          <div className="lp-wrap lp-hero-shot">
            <DashboardPreview />
          </div>
        </section>

        <section className="lp-features">
          <div className="lp-wrap">
            <h2 className="lp-h2">{t('landing.featuresTitle')}</h2>
            <div className="lp-bento">
              {FEATURES.map(({ key, Preview }) => (
                <article className={`lp-f lp-f-${key}`} key={key}>
                  <div className="lp-f-copy">
                    <h3>{t(`landing.features.${key}.title`)}</h3>
                    <p>{t(`landing.features.${key}.line`)}</p>
                  </div>
                  <div className="lp-f-vis">
                    <Preview />
                  </div>
                </article>
              ))}
            </div>
            <ul className="lp-extras">
              {EXTRAS.map(({ key, icon: Icon, hideOnPhone }) => (
                <li
                  key={key}
                  className={hideOnPhone ? 'lp-hide-phone' : undefined}
                >
                  <span>
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  {t(`landing.extras.${key}`)}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-final">
          <div className="lp-wrap lp-final-in">
            <h2 className="lp-h2">{t('landing.ctaTitle')}</h2>
            <button
              type="button"
              className="lp-btn lp-btn-primary lp-btn-lg"
              onClick={openAuth}
            >
              {t('landing.getStarted')}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <nav aria-label={t('nav.legalLinks')} className="lp-foot-links">
            <Link to="/legal#privacy">{t('nav.privacy')}</Link>
            <Link to="/legal#terms">{t('nav.terms')}</Link>
          </nav>
          <div className="lp-foot-r">
            <ThemeButton />
            <span className="lp-dim">{t('landing.copyright', { years })}</span>
          </div>
        </div>
      </footer>

      <AuthDialog
        open={dialog === 'signIn'}
        onClose={closeAuth}
        onLogin={handleLogin}
      />
      {dialog === 'resetPassword' && <ResetPasswordDialog />}
    </div>
  );
}
