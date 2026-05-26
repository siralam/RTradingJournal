import { ObBanner, ObBrand } from './atoms';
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
} from './useOnboarding';

export interface OnboardingCardProps {
  /**
   * Called once with the freshly minted JWT when any sub-flow completes
   * (signup, password login, Google sign-in). The caller hooks this up
   * to `useAuth.handleLogin` so the rest of the app sees the session.
   * Phase 12.8 wires the route-level integration.
   */
  onLogin: (accessToken: string) => void;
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
      // checkmark for ~600ms, then triggers the auth flip so the
      // parent's LoginRoute can `<Navigate />` away.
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
 * live inside each screen component starting in Phase 12.4.
 *
 * Layout: a flex column wrapper with `my-auto` on the centred card.
 * Flex auto-margins consume free space when there is any and clamp to
 * 0 when there isn't — so on tall viewports the card centres vertically
 * AND on short mobile-keyboard viewports the top of the card stays
 * reachable (no negative offset that `items-center` would compute).
 * Single `min-h-screen` on the outer wrapper avoids the 200vh inflation
 * that nested min-heights would cause.
 */
export function OnboardingCard({ onLogin }: OnboardingCardProps) {
  const { state, dispatch } = useOnboarding();
  return (
    <div className="bg-bg-page flex min-h-screen w-full flex-col overflow-y-auto px-5 py-8">
      <div className="bg-surface ring-border mx-auto my-auto w-full max-w-[400px] rounded-xl p-6 shadow-sm ring-1">
        <ObBrand />
        {state.banner && (
          <div className="mb-4">
            <ObBanner variant={state.banner.variant} title={state.banner.title}>
              {state.banner.msg}
            </ObBanner>
          </div>
        )}
        {renderScreen(state, dispatch, onLogin)}
      </div>
    </div>
  );
}
