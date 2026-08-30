import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { BrandMark } from '../ds';
import { LEGAL_NAMESPACE, loadLegalBundle } from '../../i18n/legal';
import {
  ATTRIBUTION_URL,
  LEGAL_LAST_UPDATED,
  PRIVACY_ANCHOR,
  TERMS_ANCHOR,
} from './legalMeta';
import { PrivacySection } from './PrivacySection';
import { TermsSection } from './TermsSection';

/**
 * The public legal page: privacy policy and terms of service as two anchored
 * sections of one document (`/legal#privacy`, `/legal#terms`).
 *
 * It sits OUTSIDE `AuthenticatedLayout` because it has to be readable by
 * someone who has not signed in — the signup screen links to it before an
 * account exists, and Google's OAuth verification needs a publicly reachable
 * privacy policy. That also means it gets neither the app header nor the app
 * footer, so it carries its own minimal bar; without one there would be no
 * way back for a signed-in reader who arrived from the footer.
 */
export function LegalPage() {
  const { t, i18n } = useTranslation(LEGAL_NAMESPACE);
  const { hash } = useLocation();
  const language = i18n.language;

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() =>
    i18n.hasResourceBundle(language, LEGAL_NAMESPACE) ? 'ready' : 'loading',
  );
  /** Bumped by the retry button to re-run the load effect. */
  const [reloadKey, setReloadKey] = useState(0);

  // The policy text is a separate lazily-loaded chunk. Until it lands, every
  // `t()` call would render its raw key, so the document is gated on the load
  // rather than shown half-built.
  useEffect(() => {
    let cancelled = false;
    setStatus(
      i18n.hasResourceBundle(language, LEGAL_NAMESPACE) ? 'ready' : 'loading',
    );
    loadLegalBundle(language)
      .then(() => {
        if (!cancelled) setStatus('ready');
      })
      .catch(() => {
        // A failed chunk fetch is not an empty policy: say the text could not
        // be loaded rather than render a page of translation keys.
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [i18n, language, reloadKey]);

  // React Router does not scroll to a `#hash` on navigation, so the footer's
  // `/legal#terms` link would otherwise land at the top of the privacy policy.
  // Waits for `status`: the target heading does not exist until the text does.
  useEffect(() => {
    if (status !== 'ready') return;
    const id = hash.replace('#', '');
    if (id === '') {
      window.scrollTo(0, 0);
      return;
    }
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [hash, status]);

  return (
    <div className="min-h-screen bg-bg-page">
      <header className="sticky top-0 z-40 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6 md:h-16">
          <Link
            to="/"
            className="flex items-center gap-2 transition-opacity hover:opacity-80"
          >
            <BrandMark />
            <span className="text-base font-bold tracking-tight text-fg">
              {t('app.portfolioName', { ns: 'translation' })}
            </span>
          </Link>
          <Link
            to="/"
            className="rounded-md px-3 py-2 text-sm text-fg-muted transition-colors hover:text-primary"
          >
            {t('meta.backToApp')}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 md:py-12">
        {/* Rendered in every state, so a screen reader never lands on a page
            with no heading while the policy chunk is in flight. Its text comes
            from the MAIN bundle deliberately: a page title that lives in the
            lazily-loaded chunk cannot be shown before that chunk arrives. */}
        <h1 className="text-3xl font-bold text-fg">
          {t('nav.legalLinks', { ns: 'translation' })}
        </h1>

        {status === 'loading' && (
          <p role="status" className="mt-4 text-sm text-fg-muted">
            {t('common.loading', { ns: 'translation' })}
          </p>
        )}

        {status === 'error' && (
          <div role="alert" className="mt-4 text-sm">
            <p className="text-destructive">
              {t('errors.loadFailedTitle', { ns: 'translation' })}
            </p>
            {/* The policy text is a separate chunk, so a transient network
                failure would otherwise blank this page until a full reload —
                and nothing on screen would say so. */}
            <button
              type="button"
              onClick={() => setReloadKey((n) => n + 1)}
              className="mt-2 rounded-md px-3 py-2 font-medium text-primary hover:underline"
            >
              {t('errors.tryAgain', { ns: 'translation' })}
            </button>
          </div>
        )}

        {status === 'ready' && (
          <>
            <p className="mt-2 text-sm text-fg-muted">
              {t('meta.lastUpdated', { date: LEGAL_LAST_UPDATED })}
            </p>

            <nav
              aria-label={t('meta.contents')}
              className="mt-6 flex flex-wrap gap-x-6 gap-y-2 border-y border-border py-3 text-sm"
            >
              {/* Router links, not bare `<a href="#...">`. A plain anchor
                  changes the fragment without notifying React Router, so
                  `useLocation().hash` would go stale and the scroll would be
                  the browser's doing rather than this page's — two mechanisms
                  for one behaviour. These route through the same effect the
                  footer's deep links use. */}
              <Link
                to={`/legal#${PRIVACY_ANCHOR}`}
                className="text-primary hover:underline"
              >
                {t('privacy.title')}
              </Link>
              <Link
                to={`/legal#${TERMS_ANCHOR}`}
                className="text-primary hover:underline"
              >
                {t('terms.title')}
              </Link>
            </nav>

            <div className="mt-8">
              <PrivacySection />
              <TermsSection />
            </div>

            {/* Required by the CC BY 4.0 licence of the policies this text was
                adapted from — not optional decoration. */}
            <p className="mt-16 border-t border-border pt-6 text-xs text-fg-muted">
              <Trans
                i18nKey="meta.attribution"
                ns={LEGAL_NAMESPACE}
                components={{
                  a: (
                    <a
                      href={ATTRIBUTION_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-fg"
                    />
                  ),
                }}
              />
            </p>
          </>
        )}
      </main>
    </div>
  );
}
