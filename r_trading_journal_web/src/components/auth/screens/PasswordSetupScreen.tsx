import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { signupWithToken } from '../../../utils/api/auth';
import { ApiError } from '../../../utils/api/client';
import { confirmMatches, scorePassword } from '../../../utils/password-policy';
import { Button } from '../../ds-primitives/button';
import { NewPasswordFields } from '../NewPasswordFields';
import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface PasswordSetupScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

/**
 * PasswordSetupScreen — new user picks a password after OTP verification.
 *
 * The fields (password + confirm, strength meter, match check) come from
 * `NewPasswordFields`, shared with the reset-password card. The submit
 * button stays off until the password is valid and both fields match.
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
      dispatch({
        type: 'backWithBanner',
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
  const confMatch = confirmMatches(state.password, state.confirm);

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
      // they restart the flow with a fresh OTP. `backWithBanner` is
      // atomic so the banner survives the state reset.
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
          dispatch({
            type: 'backWithBanner',
            banner: {
              variant: 'error',
              msg: t('auth.onboarding.passwordSetup.invalidSignupToken'),
            },
          });
          return;
        }
        if (err.status === 409) {
          dispatch({
            type: 'backWithBanner',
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
        <NewPasswordFields
          idPrefix="ob-new"
          password={state.password}
          confirm={state.confirm}
          strength={strength}
          onPasswordChange={(value) => dispatch({ type: 'setPassword', value })}
          onConfirmChange={(value) => dispatch({ type: 'setConfirm', value })}
          disabled={state.loading}
          serverError={state.pwError}
          labels={{
            password: t('auth.onboarding.passwordSetup.passwordLabel'),
            passwordPlaceholder: t(
              'auth.onboarding.passwordSetup.passwordPlaceholder',
            ),
            confirm: t('auth.onboarding.passwordSetup.confirmLabel'),
            confirmPlaceholder: t(
              'auth.onboarding.passwordSetup.confirmPlaceholder',
            ),
          }}
        />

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
