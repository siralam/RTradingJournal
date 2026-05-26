import type { OnboardingDispatch, OnboardingState } from '../useOnboarding';

interface EmailScreenProps {
  state: OnboardingState;
  dispatch: OnboardingDispatch;
}

/**
 * Phase 12.3 — skeleton placeholder. Real layout + i18n copy + Turnstile
 * mount + `/auth/email-status` call + Google sign-in land in Phase 12.4.
 * Renders empty rather than English placeholder text so the i18n review
 * pass doesn't have to clean it up.
 */
export function EmailScreen(_props: EmailScreenProps) {
  return <div data-screen="email" />;
}
