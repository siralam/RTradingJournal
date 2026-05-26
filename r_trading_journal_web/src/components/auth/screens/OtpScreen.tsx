import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface OtpScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

/**
 * Phase 12.3 — skeleton placeholder. Real layout + `verifyOtp` /
 * `resendOtp` calls + cooldown UI + lock-countdown banner land in
 * Phase 12.5.
 */
export function OtpScreen(_props: OtpScreenProps) {
  return <div data-screen="otp" />;
}
