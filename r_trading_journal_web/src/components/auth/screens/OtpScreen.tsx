import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { resendOtp, verifyOtp } from '../../../utils/api/auth';
import { ApiError } from '../../../utils/api/client';
import {
  mountInvisibleTurnstile,
  type TurnstileWidget,
} from '../../../utils/turnstile';
import { ObBanner, ObHelp, ObOtpInput } from '../atoms';
import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface OtpScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

const RESEND_COOLDOWN_SEC = 30;

/**
 * OtpScreen — 6-digit email verification. The single endpoint
 * `/auth/email-otp/verify` branches on whether the email exists:
 * - `kind: 'signup'` → goToPasswordSetup with signupToken
 * - `kind: 'login'` → goToPasswordEntryWithLoginToken with loginToken
 *
 * Resend (`/auth/email-otp/resend`) returns 204 always — anti-
 * enumeration. The client manages its own 30s cooldown timer and
 * displays a generic "code sent" info banner regardless of whether
 * the backend actually issued a code.
 *
 * Turnstile token is minted for resend only; verify doesn't require
 * captcha because email-control proof is the code itself.
 */
export function OtpScreen({ state, dispatch }: OtpScreenProps) {
  const { t } = useTranslation();
  const captchaContainerRef = useRef<HTMLDivElement>(null);
  const widgetPromiseRef = useRef<Promise<TurnstileWidget> | null>(null);
  // Locally-derived lock countdown — read `Date.now()` inside an effect
  // (React 19's `react-hooks/refs` rule flags impure reads during render).
  const [lockedSecondsLeft, setLockedSecondsLeft] = useState(0);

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

  // Compute the countdown once on mount/lockedUntil-change and every
  // second thereafter while the lock is active.
  useEffect(() => {
    const deadline = state.lockedUntilMs;
    if (deadline === null) {
      setLockedSecondsLeft(0);
      return;
    }
    const update = () => {
      setLockedSecondsLeft(
        Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
      );
    };
    update();
    const id = window.setInterval(update, 1_000);
    return () => window.clearInterval(id);
  }, [state.lockedUntilMs]);

  const isLocked = lockedSecondsLeft > 0;

  const handleVerify = async (code: string) => {
    if (state.loading || isLocked) return;
    dispatch({ type: 'loading', value: true });
    try {
      const result = await verifyOtp({ email: state.email, code });
      if (result.kind === 'signup') {
        dispatch({
          type: 'goToPasswordSetup',
          signupToken: result.signupToken,
        });
      } else {
        dispatch({
          type: 'goToPasswordEntryWithLoginToken',
          loginToken: result.loginToken,
        });
      }
    } catch (err) {
      let msg = t('auth.onboarding.otp.incorrectCode');
      let attemptsLeft: number | null | undefined;
      let lockedUntilMs: number | null | undefined;
      if (
        err instanceof ApiError &&
        err.details &&
        typeof err.details === 'object'
      ) {
        const details = err.details as {
          code?: string;
          attemptsLeft?: number;
          lockedUntil?: string;
        };
        if (details.code === 'OTP_EXPIRED') {
          msg = t('auth.onboarding.otp.expired');
        } else if (details.code === 'OTP_LOCKED') {
          msg = t('auth.onboarding.otp.tooManyAttempts');
        }
        if (typeof details.attemptsLeft === 'number') {
          attemptsLeft = details.attemptsLeft;
        }
        if (details.lockedUntil) {
          const parsed = Date.parse(details.lockedUntil);
          if (!Number.isNaN(parsed)) lockedUntilMs = parsed;
        }
      } else if (err instanceof ApiError && err.message) {
        msg = err.message;
      }
      dispatch({
        type: 'setOtpError',
        msg,
        attemptsLeft,
        lockedUntilMs,
      });
      dispatch({ type: 'loading', value: false });
    }
  };

  const handleResend = async () => {
    if (state.loading || isLocked || state.resendCooldownSec > 0) return;
    // Restart the cooldown timer immediately so a double-click doesn't
    // double-issue. Backend always returns 204 (anti-enumeration), so
    // any thrown error is a transport failure that doesn't change UX.
    dispatch({ type: 'setResendCooldown', value: RESEND_COOLDOWN_SEC });
    try {
      let captchaToken: string | null = null;
      if (widgetPromiseRef.current) {
        try {
          const widget = await widgetPromiseRef.current;
          captchaToken = await widget.execute();
        } catch {
          captchaToken = null;
        }
      }
      await resendOtp({ email: state.email, captchaToken });
    } catch {
      // Constant-time contract — show the banner anyway. A transport
      // failure here doesn't leak whether the server would have issued
      // a code.
    }
    dispatch({
      type: 'setBanner',
      banner: {
        variant: 'info',
        title: t('auth.onboarding.otp.resendBannerTitle'),
        msg: t('auth.onboarding.otp.resendBannerMsg', { email: state.email }),
      },
    });
  };

  return (
    <div data-screen="otp" className="flex flex-col">
      <div className="mb-5">
        <button
          type="button"
          onClick={() => dispatch({ type: 'back' })}
          className="mb-2 inline-flex items-center gap-1 rounded text-xs text-fg-muted hover:text-fg focus-visible:text-fg focus-visible:outline-none"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {t('auth.onboarding.otp.back')}
        </button>
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.otp.title')}
        </h1>
        <p className="mt-1 text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.otp.subtitle', { email: state.email })}
        </p>
      </div>

      {isLocked && (
        <div className="mb-4">
          <ObBanner
            variant="lock"
            title={t('auth.onboarding.otp.lockBannerTitle')}
          >
            {t('auth.onboarding.otp.lockBannerBody', {
              seconds: lockedSecondsLeft,
            })}
          </ObBanner>
        </div>
      )}

      <ObOtpInput
        value={state.otp}
        onChange={(v) => dispatch({ type: 'setOtp', value: v })}
        onComplete={(v) => void handleVerify(v)}
        disabled={state.loading}
        hasError={!!state.otpError}
        locked={isLocked}
      />

      {state.otpError && !isLocked && (
        // When locked, the lock banner above is the canonical surface;
        // suppress the inline row to avoid duplicating the "too many
        // attempts" message.
        <ObHelp tone="error">
          {state.otpError}
          {typeof state.otpAttemptsLeft === 'number' &&
            state.otpAttemptsLeft >= 0 &&
            ` ${t('auth.onboarding.otp.attemptsLeft', { count: state.otpAttemptsLeft })}`}
        </ObHelp>
      )}
      {state.loading && !state.otpError && (
        <div role="status" aria-live="polite">
          <ObHelp tone="neutral">{t('auth.onboarding.otp.verifying')}</ObHelp>
        </div>
      )}

      <div className="mt-4 flex items-center justify-center gap-1.5 text-xs text-fg-muted">
        <span>{t('auth.onboarding.otp.resendQuestion')}</span>
        {state.resendCooldownSec > 0 ? (
          <span>
            {t('auth.onboarding.otp.resendIn', {
              seconds: state.resendCooldownSec,
            })}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={isLocked || state.loading}
            className="text-primary hover:underline focus-visible:underline focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('auth.onboarding.otp.resendButton')}
          </button>
        )}
      </div>

      <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-fg-muted">
        <span>{t('auth.onboarding.otp.wrongEmailQuestion')}</span>
        <button
          type="button"
          onClick={() => dispatch({ type: 'back' })}
          className="text-primary hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {t('auth.onboarding.otp.changeEmail')}
        </button>
      </div>

      {/* Invisible Turnstile container — see EmailScreen for the
          accessibility / Cloudflare modal-fallback rationale. */}
      <div ref={captchaContainerRef} aria-hidden="true" />
    </div>
  );
}
