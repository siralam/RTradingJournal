import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Brief checkmark screen rendered after a successful signup or login.
 * Phase 12.8 wires the post-success redirect to `/`. Until then it just
 * sits showing the static handoff state.
 */
export function SuccessScreen() {
  const { t } = useTranslation();
  return (
    <div
      data-screen="success"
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
