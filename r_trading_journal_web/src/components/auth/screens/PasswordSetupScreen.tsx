import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { signupWithToken } from '../../../utils/api/auth';
import { ApiError } from '../../../utils/api/client';
import {
  ALLOWED_SPECIAL_CHARS,
  MAX_PASSWORD_LENGTH,
  scorePassword,
} from '../../../utils/password-policy';
import { Button } from '../../ds-primitives/button';
import { Label } from '../../ds-primitives/label';
import { ObHelp, ObPasswordInput, ObStrengthMeter } from '../atoms';
import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface PasswordSetupScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

/**
 * PasswordSetupScreen — new user picks a password after OTP verification.
 *
 * Composes ObPasswordInput (×2 — password + confirm), ObStrengthMeter,
 * and a confirm-match live indicator. Hard-fail conditions (too long,
 * disallowed character) surface as inline ObHelp errors above the
 * checklist; the meter still renders but `valid` will be false so the
 * submit button stays disabled.
 *
 * On submit: `signupWithToken({email, password, signupToken})` →
 * `onLogin(accessToken)` → `goToSuccess`. Errors:
 * - 401 `INVALID_SIGNUP_TOKEN` / `SIGNUP_TOKEN_EMAIL_MISMATCH` — token
 *   expired or doesn't match. Bounce back to email screen.
 * - 409 — email taken between OTP and signup (rare race). Bounce back.
 * - Anything else — surface message inline.
 */
export function PasswordSetupScreen({
  state,
  dispatch,
}: PasswordSetupScreenProps) {
  const { t } = useTranslation();

  // Defensive: if the screen is somehow mounted without a signupToken
  // (hot-reload, manual state poke, route bug), bounce back to email
  // with an explanatory banner rather than letting the user fill the
  // form and find an inert submit button.
  useEffect(() => {
    if (state.signupToken === null) {
      dispatch({ type: 'back' });
      dispatch({
        type: 'setBanner',
        banner: {
          variant: 'error',
          msg: t('auth.onboarding.passwordSetup.invalidSignupToken'),
        },
      });
    }
    // Token presence checked on mount only — the token never appears
    // mid-flow, only on entry via goToPasswordSetup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const strength = useMemo(
    () => scorePassword(state.password),
    [state.password],
  );
  const confMatch =
    state.confirm.length > 0 && state.confirm === state.password;
  const confMismatch =
    state.confirm.length > 0 && state.confirm !== state.password;

  const hardError = strength.tooLong
    ? t('auth.onboarding.passwordSetup.tooLong', { max: MAX_PASSWORD_LENGTH })
    : strength.hasDisallowedChar
      ? t('auth.onboarding.passwordSetup.disallowedChar', {
          chars: ALLOWED_SPECIAL_CHARS,
        })
      : '';

  const canSubmit =
    strength.valid && confMatch && !state.loading && !!state.signupToken;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (!state.signupToken) return; // type-guard; canSubmit covers this
    dispatch({ type: 'loading', value: true });
    try {
      const result = await signupWithToken({
        email: state.email,
        password: state.password,
        signupToken: state.signupToken,
      });
      if (!result.accessToken) {
        throw new Error(t('auth.onboarding.passwordSetup.networkError'));
      }
      // `onLogin` deferred to SuccessScreen — token rides through state.
      dispatch({ type: 'goToSuccess', accessToken: result.accessToken });
    } catch (err) {
      // Token-expiry / email-mismatch / email-taken — these mean we
      // can't recover on this screen. Drop the user back to email so
      // they restart the flow with a fresh OTP.
      //
      // Note on the two-dispatch pattern below: `back` resets to
      // initialOnboardingState (preserving email), wiping
      // `loading`, `signupToken`, `pwError`, AND any prior `banner`.
      // The subsequent `setBanner` then sets the explanatory banner
      // on the email screen. Order matters — banner must be last.
      if (err instanceof ApiError) {
        const details =
          err.details && typeof err.details === 'object'
            ? (err.details as { code?: string })
            : {};
        if (
          err.status === 401 &&
          (details.code === 'INVALID_SIGNUP_TOKEN' ||
            details.code === 'SIGNUP_TOKEN_EMAIL_MISMATCH')
        ) {
          dispatch({ type: 'back' });
          dispatch({
            type: 'setBanner',
            banner: {
              variant: 'error',
              msg: t('auth.onboarding.passwordSetup.invalidSignupToken'),
            },
          });
          return;
        }
        if (err.status === 409) {
          dispatch({ type: 'back' });
          dispatch({
            type: 'setBanner',
            banner: {
              variant: 'error',
              msg: t('auth.onboarding.passwordSetup.emailTaken'),
            },
          });
          return;
        }
      }
      const msg =
        err instanceof ApiError && err.message
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : t('auth.onboarding.passwordSetup.networkError');
      dispatch({ type: 'setPwError', msg });
      dispatch({ type: 'loading', value: false });
    }
  };

  return (
    <div data-screen="password-setup" className="flex flex-col">
      <div className="mb-5">
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.passwordSetup.title')}
        </h1>
        <p className="mt-1 text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.passwordSetup.subtitle', { email: state.email })}
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
      >
        <div>
          <Label htmlFor="ob-new-pw" className="mb-1.5 block text-xs">
            {t('auth.onboarding.passwordSetup.passwordLabel')}
          </Label>
          <ObPasswordInput
            id="ob-new-pw"
            autoComplete="new-password"
            autoFocus
            value={state.password}
            onChange={(e) =>
              dispatch({ type: 'setPassword', value: e.target.value })
            }
            placeholder={t('auth.onboarding.passwordSetup.passwordPlaceholder')}
            disabled={state.loading}
            hasError={!!hardError || !!state.pwError}
            aria-describedby={
              // Multi-id describedby — both the error AND the meter
              // describe the field when both are present.
              [
                hardError || state.pwError ? 'ob-new-pw-error' : null,
                state.password ? 'ob-strength-meter' : null,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
          {(hardError || state.pwError) && (
            <div id="ob-new-pw-error">
              <ObHelp tone="error">{hardError || state.pwError}</ObHelp>
            </div>
          )}
          {state.password && (
            <div id="ob-strength-meter">
              <ObStrengthMeter strength={strength} />
            </div>
          )}
        </div>

        <div>
          <Label htmlFor="ob-confirm-pw" className="mb-1.5 block text-xs">
            {t('auth.onboarding.passwordSetup.confirmLabel')}
          </Label>
          <ObPasswordInput
            id="ob-confirm-pw"
            autoComplete="new-password"
            value={state.confirm}
            onChange={(e) =>
              dispatch({ type: 'setConfirm', value: e.target.value })
            }
            placeholder={t('auth.onboarding.passwordSetup.confirmPlaceholder')}
            disabled={state.loading}
            hasError={confMismatch}
            aria-describedby={
              confMismatch
                ? 'ob-confirm-error'
                : confMatch
                  ? 'ob-confirm-match'
                  : undefined
            }
          />
          {confMismatch && (
            <div id="ob-confirm-error">
              <ObHelp tone="error">
                {t('auth.onboarding.passwordSetup.confirmMismatch')}
              </ObHelp>
            </div>
          )}
          {confMatch && (
            <div id="ob-confirm-match" role="status" aria-live="polite">
              <ObHelp tone="success">
                {t('auth.onboarding.passwordSetup.confirmMatch')}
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
            ? t('auth.onboarding.passwordSetup.creatingAccount')
            : t('auth.onboarding.passwordSetup.submit')}
        </Button>
      </form>
    </div>
  );
}
