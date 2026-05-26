import { CheckCircle2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  OnboardingDispatch,
  OnboardingState,
} from '../useOnboarding';

interface SuccessScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
  onLogin: (accessToken: string) => void;
}

// Brief delay so the user actually sees the checkmark before the route
// flips away. 600ms is short enough to feel snappy and long enough to
// register.
const SUCCESS_HOLD_MS = 600;

/**
 * Brief checkmark screen rendered after a successful signup or login.
 * On mount, schedules `onLogin(pendingAccessToken)` after a short hold
 * so the user sees the success state instead of an instant redirect.
 * `onLogin` updates the auth context, after which the parent
 * `LoginRoute` will issue a `<Navigate to="/" replace />`.
 */
export function SuccessScreen({
  state,
  dispatch,
  onLogin,
}: SuccessScreenProps) {
  const { t } = useTranslation();
  // Stable ref so the effect doesn't list `t` in its deps — i18next
  // swaps function identity on language change.
  const tRef = useRef(t);
  tRef.current = t;
  const token = state.pendingAccessToken;

  useEffect(() => {
    if (!token) {
      // Defensive: if we land here without a token (hot-reload, manual
      // state poke, or a future flow bug), bounce back to email rather
      // than freezing on the checkmark forever. `backWithBanner` is
      // atomic so the banner survives the state reset.
      dispatch({
        type: 'backWithBanner',
        banner: {
          variant: 'error',
          msg: tRef.current('auth.onboarding.successMissingToken'),
        },
      });
      return;
    }
    const id = window.setTimeout(() => {
      onLogin(token);
    }, SUCCESS_HOLD_MS);
    return () => window.clearTimeout(id);
    // `t` is read via a ref to avoid re-running the effect when
    // i18next swaps the function identity on language change — a mid-
    // hold language switch would otherwise reset the 600ms timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, onLogin, dispatch]);

  return (
    <div
      data-screen="success"
      role="status"
      aria-live="polite"
      className="flex flex-col items-center gap-3 py-4 text-center"
    >
      <CheckCircle2 size={36} className="text-success" aria-hidden="true" />
      <div>
        <div className="text-base font-bold">
          {t('auth.onboarding.successTitle')}
        </div>
        <div className="mt-0.5 text-sm text-fg-muted">
          {t('auth.onboarding.successSub')}
        </div>
      </div>
    </div>
  );
}
