import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface PasswordEntryScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
  onLogin: (accessToken: string) => void;
}

/**
 * Phase 12.3 — skeleton placeholder. Real layout + `loginWithOptionalToken`
 * call + 401-code branching (`ACCOUNT_LOCKED` / `NEW_DEVICE_OTP_REQUIRED`
 * / `USE_GOOGLE_LOGIN`) + attempts-left banner + Forgot-password link
 * land in Phase 12.7.
 */
export function PasswordEntryScreen(_props: PasswordEntryScreenProps) {
  return <div data-screen="password-entry" />;
}
