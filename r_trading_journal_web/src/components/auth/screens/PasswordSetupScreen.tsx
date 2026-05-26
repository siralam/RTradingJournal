import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface PasswordSetupScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
  onLogin: (accessToken: string) => void;
}

/**
 * Phase 12.3 — skeleton placeholder. Real layout + strength-meter
 * + confirm-match + `signupWithToken` call land in Phase 12.6.
 */
export function PasswordSetupScreen(_props: PasswordSetupScreenProps) {
  return <div data-screen="password-setup" />;
}
