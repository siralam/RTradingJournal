import { useEffect } from 'react';
import { ObBanner } from './atoms';
import {
  EmailScreen,
  OtpScreen,
  PasswordEntryScreen,
  PasswordSetupScreen,
  SuccessScreen,
} from './screens';
import {
  useOnboarding,
  type OnboardingDispatch,
  type OnboardingState,
  type Screen,
} from './useOnboarding';

export interface OnboardingCardProps {
  /**
   * Called once with the freshly minted JWT when any sub-flow completes
   * (signup, password login, Google sign-in). The caller hooks this up
   * to `useAuth.handleLogin` so the rest of the app sees the session.
   */
  onLogin: (accessToken: string) => void;
  /**
   * Told the current screen on every change. The front page's sign-in
   * dialog uses it to refuse to close on the success screen: that screen
   * hands the new token to `onLogin` after a short hold, and closing the
   * dialog then would unmount it and lose the login.
   */
  onScreenChange?: (screen: Screen) => void;
  /** Extra classes for the card (the dialog adds its own look). */
  className?: string;
}

function renderScreen(
  state: OnboardingState,
  dispatch: OnboardingDispatch,
  onLogin: (token: string) => void,
) {
  // Exhaustive switch keeps the renderer honest: adding a new Screen
  // literal in `useOnboarding.ts` triggers a compile error here until a
  // case is wired up.
  switch (state.screen) {
    case 'email':
      return <EmailScreen state={state} dispatch={dispatch} />;
    case 'otp':
      return <OtpScreen state={state} dispatch={dispatch} />;
    case 'password-setup':
      return <PasswordSetupScreen state={state} dispatch={dispatch} />;
    case 'password-entry':
      return <PasswordEntryScreen state={state} dispatch={dispatch} />;
    case 'success':
      // SuccessScreen owns the deferred onLogin call — it holds the
      // checkmark for ~600ms, then triggers the auth flip, after which the
      // router shows the dashboard in place of the front page.
      return (
        <SuccessScreen state={state} dispatch={dispatch} onLogin={onLogin} />
      );
    default: {
      const _exhaustive: never = state.screen;
      return _exhaustive;
    }
  }
}

/**
 * The single onboarding card — host for all five sub-screens. Owns the
 * state machine via `useOnboarding` and dispatches the right screen
 * based on `state.screen`. Side-effect-bearing actions (network calls)
 * live inside each screen component.
 *
 * It renders only the card: the public front page shows it inside its
 * sign-in dialog (`src/components/landing/AuthDialog.tsx`), which also
 * supplies the page around it.
 */
export function OnboardingCard({
  onLogin,
  onScreenChange,
  className = '',
}: OnboardingCardProps) {
  const { state, dispatch } = useOnboarding();
  useEffect(() => {
    onScreenChange?.(state.screen);
  }, [state.screen, onScreenChange]);
  return (
    <div
      className={`bg-surface ring-border w-full rounded-xl p-6 shadow-sm ring-1 ${className}`}
    >
      {state.banner && (
        <div className="mb-4">
          <ObBanner variant={state.banner.variant} title={state.banner.title}>
            {state.banner.msg}
          </ObBanner>
        </div>
      )}
      {renderScreen(state, dispatch, onLogin)}
    </div>
  );
}
