import { useEffect, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { ApiError } from '../../../utils/api/client';
import { emailStatus, googleSignIn } from '../../../utils/api/auth';
import {
  mountInvisibleTurnstile,
  type TurnstileWidget,
} from '../../../utils/turnstile';
import { Button } from '../../ds-primitives/button';
import { Input } from '../../ds-primitives/input';
import { Label } from '../../ds-primitives/label';
import { GoogleSignInButton } from '../../GoogleSignInButton';
import { ObHelp } from '../atoms';
import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface EmailScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

// Lightweight RFC-ish email validation. Server is the real authority; the
// client just blocks the obviously-malformed entries so the constant-time
// `/auth/email-status` endpoint isn't pinged with `foo` or empty strings.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * EmailScreen — single email field that decides the path:
 * - Backend response `path: 'password'` → returning-user fast path (12.7 wires).
 * - Backend response `path: 'otp'` → unknown email or new device (12.5 wires).
 *
 * Also hosts the "Continue with Google" sign-in flow. Google success
 * skips the OTP/password screens entirely — `/auth/google` verification
 * IS the email-control proof — and flows straight to the success screen.
 *
 * Turnstile widget mounts on first render in an invisible container and
 * is executed per Continue click to mint a fresh CAPTCHA token.
 */
export function EmailScreen({ state, dispatch }: EmailScreenProps) {
  const { t } = useTranslation();
  const captchaContainerRef = useRef<HTMLDivElement>(null);
  // Hold the mount-promise (not the resolved widget) so submit can
  // `await` it. A user who clicks Continue before the script has loaded
  // would otherwise mint a null token in prod, which the backend
  // rejects → user transitions to OTP without an email actually sent.
  const widgetPromiseRef = useRef<Promise<TurnstileWidget> | null>(null);

  // Mount Turnstile on the first render. Cleanup on unmount so the
  // widget's hidden iframe doesn't leak across screen transitions.
  // When VITE_TURNSTILE_SITE_KEY is unset (dev), the helper returns a
  // no-op widget — no script load, execute() resolves to null, and
  // the backend accepts the missing token in dev mode.
  useEffect(() => {
    const container = captchaContainerRef.current;
    if (!container) return;
    const promise = mountInvisibleTurnstile(container);
    widgetPromiseRef.current = promise;
    promise.catch((err: unknown) => {
      if (import.meta.env.DEV) {
        console.warn('[onboarding] Turnstile mount failed', err);
      }
    });
    return () => {
      void promise.then((widget) => widget.cleanup()).catch(() => {});
      widgetPromiseRef.current = null;
    };
  }, []);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = state.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      dispatch({
        type: 'setEmailError',
        msg: t('auth.onboarding.email.invalidFormat'),
      });
      return;
    }
    dispatch({ type: 'loading', value: true });
    try {
      // Wait for the widget to mount before executing — see the
      // widgetPromiseRef declaration above for the early-click rationale.
      let captchaToken: string | null = null;
      if (widgetPromiseRef.current) {
        try {
          const widget = await widgetPromiseRef.current;
          captchaToken = await widget.execute();
        } catch {
          // Mount failed — fall through with null token. Backend's
          // CaptchaService no-ops in dev (no TURNSTILE_SECRET) and
          // rejects in prod; either way the constant-time orchestrator
          // routes the user through the OTP path with a generic
          // response (no leaked failure surface).
          captchaToken = null;
        }
      }
      const result = await emailStatus({ email, captchaToken });
      if (result.path === 'password') {
        dispatch({ type: 'goToPasswordEntry' });
      } else if (result.path === 'otp') {
        // 'otp' path is the default for new emails AND for known emails
        // on untrusted devices — UI copy treats both identically per
        // anti-enumeration rule.
        dispatch({ type: 'goToOtp', cooldownSec: 30 });
      } else {
        // Backend contract drift — log in dev so the new branch is
        // surfaced. Default to the OTP path: constant-time, anti-
        // enumeration-safe, and never silently authenticates.
        if (import.meta.env.DEV) {
          console.warn(
            '[onboarding] Unknown email-status path:',
            (result as { path?: unknown }).path,
          );
        }
        dispatch({ type: 'goToOtp', cooldownSec: 30 });
      }
    } catch (err) {
      dispatch({ type: 'loading', value: false });
      const msg =
        err instanceof ApiError && err.message
          ? err.message
          : t('auth.onboarding.email.networkError');
      dispatch({ type: 'setEmailError', msg });
    }
  };

  const handleGoogleToken = async (idToken: string) => {
    dispatch({ type: 'loading', value: true });
    try {
      const result = await googleSignIn(idToken);
      if (!result.accessToken) {
        throw new Error(t('auth.onboarding.email.googleNoToken'));
      }
      // `onLogin` is deferred to SuccessScreen so the user sees the
      // checkmark before the route flips. Token rides through state.
      dispatch({ type: 'goToSuccess', accessToken: result.accessToken });
    } catch (err) {
      dispatch({ type: 'loading', value: false });
      const msg =
        err instanceof ApiError && err.message
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : t('auth.onboarding.email.googleFailed');
      dispatch({
        type: 'setBanner',
        banner: { variant: 'error', msg },
      });
    }
  };

  const handleGoogleError = (err: Error) => {
    dispatch({
      type: 'setBanner',
      banner: {
        variant: 'error',
        msg: err.message || t('auth.onboarding.email.googleFailed'),
      },
    });
  };

  return (
    <div data-screen="email" className="flex flex-col">
      <div className="mb-5">
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.email.title')}
        </h1>
        <p className="mt-1 text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.email.subtitle')}
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleEmailSubmit(e);
        }}
        className="space-y-4"
      >
        <div>
          <Label htmlFor="ob-email" className="mb-1.5 block text-xs">
            {t('auth.onboarding.email.label')}
          </Label>
          <Input
            id="ob-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoFocus
            value={state.email}
            onChange={(e) =>
              dispatch({ type: 'setEmail', value: e.target.value })
            }
            placeholder={t('auth.onboarding.email.placeholder')}
            disabled={state.loading}
            aria-invalid={state.emailError ? true : undefined}
            aria-describedby={state.emailError ? 'ob-email-error' : undefined}
            className={state.emailError ? 'border-destructive' : undefined}
          />
          {state.emailError && (
            <div id="ob-email-error">
              <ObHelp tone="error">{state.emailError}</ObHelp>
            </div>
          )}
        </div>

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={state.loading || !state.email.trim()}
        >
          {state.loading
            ? t('auth.onboarding.email.checking')
            : t('auth.onboarding.email.continueButton')}
        </Button>
      </form>

      <div className="my-4 flex items-center gap-3 text-xs text-fg-muted">
        <span className="bg-border h-px flex-1" aria-hidden="true" />
        <span>{t('auth.onboarding.email.or')}</span>
        <span className="bg-border h-px flex-1" aria-hidden="true" />
      </div>

      <div className="flex justify-center">
        <GoogleSignInButton
          onToken={(idToken) => void handleGoogleToken(idToken)}
          onError={handleGoogleError}
          text="continue_with"
        />
      </div>

      <p className="mt-5 text-center text-xs leading-snug text-fg-muted">
        {/* Both links open a new tab (see below), which WCAG 3.2.5 asks us to
            signal. Announced once for the pair rather than repeated inside
            each link, so the sentence stays readable. */}
        <span className="sr-only">{t('a11y.opensInNewTab')}</span>
        <Trans
          i18nKey="auth.onboarding.email.legal"
          components={{
            // Plain anchors opening a new tab, NOT in-app <Link>s. This
            // component owns the invisible Turnstile widget below and holds
            // the typed email in local state: navigating away unmounts both,
            // burning the single-use captcha token and emptying the form. The
            // reader comes back to the tab they left, mid-signup.
            terms: (
              <a
                href="/legal#terms"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-fg"
              />
            ),
            privacy: (
              <a
                href="/legal#privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-fg"
              />
            ),
          }}
        />
      </p>

      {/* Invisible Turnstile widget container. The widget renders a 0×0
          iframe inside this div — no visual impact. Avoided `sr-only`
          (clip-path-based hiding could break a managed-challenge
          fallback that Cloudflare may inject into the same container).
          Plain `aria-hidden` keeps it out of the accessibility tree
          while staying layout-compatible. */}
      <div ref={captchaContainerRef} aria-hidden="true" />
    </div>
  );
}
