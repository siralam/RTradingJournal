import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  forgotPassword,
  googleSignIn,
  loginWithOptionalToken,
} from '../../../utils/api/auth';
import { ApiError } from '../../../utils/api/client';
import { Button } from '../../ds-primitives/button';
import { Label } from '../../ds-primitives/label';
import { GoogleSignInButton } from '../../GoogleSignInButton';
import { ObBanner, ObHelp, ObPasswordInput } from '../atoms';
import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';
import { useSecondsUntil } from '../useSecondsUntil';

/**
 * How long "Forgot password?" stays off. Matches the server's
 * `RESET_REQUEST_COOLDOWN_MS` (password-reset.service.ts), which is the real
 * limit: the server sends at most one reset email per account in this time.
 * This copy only stops the user from clicking a button that would do nothing.
 *
 * The countdown starts at the click and starts again when the server answers.
 * The server's window starts before it answers, so this one always ends
 * after the server's — a click the moment the link comes back is not
 * silently skipped. This only holds while this screen stays open: going
 * back to the email screen forgets the countdown, and the server (the real
 * limit) may then skip a click without the user knowing.
 */
const FORGOT_COOLDOWN_MS = 60_000;

interface PasswordEntryScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

/**
 * PasswordEntryScreen — returning user enters their password.
 *
 * Reached two ways:
 * 1. Trusted-device fast path: emailStatus returned `path: 'password'`,
 *    so the user has a valid cookie. `state.loginToken === null`.
 * 2. New-device step-up: user came through OTP and the verify response
 *    was `kind: 'login'`. `state.loginToken !== null`. Token is
 *    forwarded to `/auth/login` as proof of email control.
 *
 * 401 codes from `/auth/login`:
 * - `ACCOUNT_LOCKED` — surface lock banner with countdown
 * - `NEW_DEVICE_OTP_REQUIRED` — cookie/token race. Drop back to email
 *   so the user restarts the flow with a fresh OTP.
 * - `USE_GOOGLE_LOGIN` — account has no local password. Swap the CTA
 *   to "Continue with Google" and disable the password input.
 * - Bare 401 — wrong password. `attemptsLeft` displayed inline.
 *
 * Inline Forgot-password link calls `forgotPassword(email)` (always
 * 204) and shows an info banner regardless of whether the email is
 * registered. After a click it becomes a "Resend link in Ns" countdown
 * for `FORGOT_COOLDOWN_MS`.
 */
export function PasswordEntryScreen({
  state,
  dispatch,
}: PasswordEntryScreenProps) {
  const { t } = useTranslation();
  const lockedSecondsLeft = useSecondsUntil(state.lockedUntilMs);
  const [forgotCooldownUntilMs, setForgotCooldownUntilMs] = useState<
    number | null
  >(null);
  const forgotSecondsLeft = useSecondsUntil(forgotCooldownUntilMs);

  const isLocked = lockedSecondsLeft > 0;
  const canSubmit =
    !state.loading && !!state.password && !isLocked && !state.mustUseGoogle;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    dispatch({ type: 'loading', value: true });
    try {
      const result = await loginWithOptionalToken({
        email: state.email,
        password: state.password,
        loginToken: state.loginToken ?? undefined,
      });
      if (!result.accessToken) {
        throw new Error(t('auth.onboarding.passwordEntry.networkError'));
      }
      // `onLogin` deferred to SuccessScreen — token rides through state.
      dispatch({ type: 'goToSuccess', accessToken: result.accessToken });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as {
                code?: string;
                attemptsLeft?: number;
                lockedUntil?: string;
              })
            : {};

        if (details.code === 'NEW_DEVICE_OTP_REQUIRED') {
          // Cookie/token race or expiry — restart the flow from email
          // so the user picks up a fresh OTP. `backWithBanner` is
          // atomic so the banner survives the state reset.
          dispatch({
            type: 'backWithBanner',
            banner: {
              variant: 'info',
              msg: t('auth.onboarding.passwordEntry.newDeviceBannerMsg'),
            },
          });
          return;
        }

        if (details.code === 'USE_GOOGLE_LOGIN') {
          dispatch({ type: 'setMustUseGoogle', value: true });
          dispatch({ type: 'setPassword', value: '' });
          dispatch({ type: 'loading', value: false });
          return;
        }

        let lockedUntilMs: number | null | undefined;
        if (details.lockedUntil) {
          const parsed = Date.parse(details.lockedUntil);
          if (!Number.isNaN(parsed)) lockedUntilMs = parsed;
        }
        // On ACCOUNT_LOCKED, leave the inline pwError empty and CLEAR
        // any stale attemptsLeft (pass `null`, not undefined — the
        // reducer treats undefined as "preserve previous"). The lock
        // banner above the form is the canonical surface; the lock
        // supersedes the per-attempt counter.
        const isLockedCode = details.code === 'ACCOUNT_LOCKED';
        const attemptsLeft = isLockedCode
          ? null
          : typeof details.attemptsLeft === 'number'
            ? details.attemptsLeft
            : undefined;
        const msg = isLockedCode
          ? ''
          : t('auth.onboarding.passwordEntry.incorrectPassword');
        dispatch({
          type: 'setPwError',
          msg,
          attemptsLeft,
          lockedUntilMs,
        });
        if (isLockedCode) {
          // Wipe the wrong-password value so the user can't one-keystroke
          // retry the same wrong credential when the lock elapses (and so
          // it doesn't linger in autofill / SR caches behind a disabled
          // field).
          dispatch({ type: 'setPassword', value: '' });
        }
        dispatch({ type: 'loading', value: false });
        return;
      }

      const fallback =
        err instanceof ApiError && err.message
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : t('auth.onboarding.passwordEntry.networkError');
      dispatch({ type: 'setPwError', msg: fallback });
      dispatch({ type: 'loading', value: false });
    }
  };

  const forgotCoolingDown = forgotSecondsLeft > 0;

  const handleForgotPassword = () => {
    // Reads the deadline itself: `forgotSecondsLeft` is one render late.
    if (
      !state.email ||
      (forgotCooldownUntilMs !== null && forgotCooldownUntilMs > Date.now())
    ) {
      return;
    }
    setForgotCooldownUntilMs(Date.now() + FORGOT_COOLDOWN_MS);
    // Show the banner FIRST so the SPA's response time isn't correlated
    // with backend processing — server returns 204 always (anti-
    // enumeration), but client-side awaiting the round-trip would
    // re-introduce a timing signal. Fire-and-forget the actual request.
    dispatch({
      type: 'setBanner',
      banner: {
        variant: 'info',
        msg: t('auth.onboarding.passwordEntry.forgotSent', {
          email: state.email,
        }),
      },
    });
    void forgotPassword(state.email)
      .then(() => setForgotCooldownUntilMs(Date.now() + FORGOT_COOLDOWN_MS))
      .catch(() => {});
  };

  const handleGoogleToken = async (idToken: string) => {
    dispatch({ type: 'loading', value: true });
    try {
      const result = await googleSignIn(idToken);
      if (!result.accessToken) {
        throw new Error(t('auth.onboarding.passwordEntry.networkError'));
      }
      // `onLogin` deferred to SuccessScreen — token rides through state.
      dispatch({ type: 'goToSuccess', accessToken: result.accessToken });
    } catch (err) {
      dispatch({ type: 'loading', value: false });
      const msg =
        err instanceof ApiError && err.message
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : t('auth.onboarding.passwordEntry.googleFailed');
      dispatch({ type: 'setBanner', banner: { variant: 'error', msg } });
    }
  };

  return (
    <div data-screen="password-entry" className="flex flex-col">
      <div className="mb-5">
        <button
          type="button"
          onClick={() => dispatch({ type: 'back' })}
          className="mb-2 inline-flex items-center gap-1 rounded text-xs text-fg-muted hover:text-fg focus-visible:text-fg focus-visible:outline-none"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {t('auth.onboarding.passwordEntry.back')}
        </button>
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.passwordEntry.title')}
        </h1>
        <p className="mt-1 text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.passwordEntry.subtitle', { email: state.email })}
        </p>
      </div>

      {isLocked && (
        <div className="mb-4">
          <ObBanner
            variant="lock"
            title={t('auth.onboarding.passwordEntry.lockBannerTitle')}
          >
            {t('auth.onboarding.passwordEntry.lockBannerBody', {
              seconds: lockedSecondsLeft,
            })}
          </ObBanner>
        </div>
      )}

      {state.mustUseGoogle ? (
        <div className="flex flex-col gap-3" role="status" aria-live="polite">
          <p className="text-sm leading-snug text-fg">
            {t('auth.onboarding.passwordEntry.mustUseGoogleBody', {
              email: state.email,
            })}
          </p>
          <div className="flex justify-center">
            <GoogleSignInButton
              onToken={(idToken) => void handleGoogleToken(idToken)}
              onError={(err) =>
                dispatch({
                  type: 'setBanner',
                  banner: {
                    variant: 'error',
                    msg:
                      err.message ||
                      t('auth.onboarding.passwordEntry.googleFailed'),
                  },
                })
              }
              text="continue_with"
            />
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4"
        >
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <Label htmlFor="ob-login-pw" className="text-xs">
                {t('auth.onboarding.passwordEntry.passwordLabel')}
              </Label>
              {/*
                While cooling down it stays the same button (so keyboard
                focus stays on it, and a phone keyboard does not pop up) but
                shows the countdown and does nothing. The countdown is not a
                live region: a screen reader would read it out every second,
                and the "sent" banner already said what happened.
              */}
              <button
                type="button"
                onClick={() => void handleForgotPassword()}
                disabled={state.loading}
                aria-disabled={forgotCoolingDown || undefined}
                className={`text-xs focus-visible:underline focus-visible:outline-none ${
                  forgotCoolingDown
                    ? 'cursor-default tabular-nums text-fg-muted'
                    : 'text-primary hover:underline'
                }`}
              >
                {forgotCoolingDown
                  ? t('auth.onboarding.passwordEntry.forgotCooldown', {
                      seconds: forgotSecondsLeft,
                    })
                  : t('auth.onboarding.passwordEntry.forgotPassword')}
              </button>
            </div>
            <ObPasswordInput
              id="ob-login-pw"
              autoComplete="current-password"
              autoFocus
              value={state.password}
              onChange={(e) =>
                dispatch({ type: 'setPassword', value: e.target.value })
              }
              placeholder={t(
                'auth.onboarding.passwordEntry.passwordPlaceholder',
              )}
              disabled={state.loading || isLocked}
              hasError={!!state.pwError}
              aria-describedby={state.pwError ? 'ob-login-pw-error' : undefined}
            />
            {state.pwError && (
              <div id="ob-login-pw-error">
                <ObHelp tone="error">
                  {state.pwError}
                  {typeof state.pwAttemptsLeft === 'number' &&
                    state.pwAttemptsLeft >= 0 &&
                    ` ${t('auth.onboarding.passwordEntry.attemptsLeft', { count: state.pwAttemptsLeft })}`}
                </ObHelp>
              </div>
            )}
          </div>

          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={!canSubmit}
          >
            {state.loading
              ? t('auth.onboarding.passwordEntry.signingIn')
              : t('auth.onboarding.passwordEntry.submit')}
          </Button>
        </form>
      )}
    </div>
  );
}
