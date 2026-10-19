import { CheckCircle2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { resetPassword } from '../../utils/api/auth';
import { ApiError } from '../../utils/api/client';
import { confirmMatches, scorePassword } from '../../utils/password-policy';
import { Button } from '../ds-primitives/button';
import { ObBanner } from './atoms';
import { NewPasswordFields } from './NewPasswordFields';

/**
 * - `form`: ask for the new password.
 * - `done`: the password was saved.
 * - `expired`: the server refused the link (expired, used, or unknown).
 * - `missing`: the page was opened without a link token at all.
 */
export type ResetStatus = 'form' | 'done' | 'expired' | 'missing';

interface ResetPasswordCardProps {
  /** The token from the reset email, or null when there is none. */
  token: string | null;
  /** Called once when the token can no longer be used (saved or refused). */
  onTokenSpent: () => void;
  /** Sends the visitor to the sign-in dialog. */
  onGoToLogin: () => void;
}

/**
 * The "choose a new password" card, opened from the link in the reset email.
 *
 * It sends the token and the new password to `POST /auth/reset-password`.
 * The server signs the account out everywhere and removes trust from every
 * device, so there is no session to hand over: on success the card only says
 * "done" and offers the normal sign-in.
 */
export function ResetPasswordCard({
  token,
  onTokenSpent,
  onGoToLogin,
}: ResetPasswordCardProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ResetStatus>(
    token === null ? 'missing' : 'form',
  );
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const strength = useMemo(() => scorePassword(password), [password]);
  const confMatch = confirmMatches(password, confirm);

  const canSubmit = token !== null && strength.valid && confMatch && !loading;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    try {
      await resetPassword({ token, newPassword: password });
      onTokenSpent();
      setStatus('done');
    } catch (err) {
      setLoading(false);
      if (err instanceof ApiError && err.status === 401) {
        onTokenSpent();
        setStatus('expired');
        return;
      }
      const code =
        err instanceof ApiError &&
        err.details &&
        typeof err.details === 'object'
          ? (err.details as { code?: string }).code
          : undefined;
      setError(
        code === 'PASSWORD_REUSE'
          ? t('auth.onboarding.resetPassword.samePassword')
          : t('auth.onboarding.resetPassword.networkError'),
      );
    }
  };

  if (status === 'done') {
    return (
      <div
        data-screen="reset-done"
        role="status"
        aria-live="polite"
        className="flex flex-col items-center"
      >
        <CheckCircle2
          size={36}
          className="mb-3 text-success"
          aria-hidden="true"
        />
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.resetPassword.doneTitle')}
        </h1>
        <p className="mt-1 mb-5 text-center text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.resetPassword.doneBody')}
        </p>
        <Button
          type="button"
          variant="primary"
          className="w-full"
          autoFocus
          onClick={onGoToLogin}
        >
          {t('auth.onboarding.resetPassword.logIn')}
        </Button>
      </div>
    );
  }

  if (status === 'expired' || status === 'missing') {
    return (
      <div data-screen="reset-invalid" className="flex flex-col">
        <ObBanner
          variant="error"
          title={t('auth.onboarding.resetPassword.invalidLinkTitle')}
        >
          {status === 'expired'
            ? t('auth.onboarding.resetPassword.invalidLinkBody')
            : t('auth.onboarding.resetPassword.missingLinkBody')}
        </ObBanner>
        <Button
          type="button"
          variant="primary"
          className="mt-5 w-full"
          autoFocus
          onClick={onGoToLogin}
        >
          {t('auth.onboarding.resetPassword.goToLogin')}
        </Button>
      </div>
    );
  }

  return (
    <div data-screen="reset-form" className="flex flex-col">
      <div className="mb-5">
        <h1 className="text-lg font-bold leading-tight">
          {t('auth.onboarding.resetPassword.title')}
        </h1>
        <p className="mt-1 text-sm leading-snug text-fg-muted">
          {t('auth.onboarding.resetPassword.subtitle')}
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
      >
        <NewPasswordFields
          idPrefix="ob-reset"
          password={password}
          confirm={confirm}
          strength={strength}
          onPasswordChange={(value) => {
            setPassword(value);
            setError('');
          }}
          onConfirmChange={setConfirm}
          disabled={loading}
          serverError={error}
          labels={{
            password: t('auth.onboarding.resetPassword.passwordLabel'),
            passwordPlaceholder: t(
              'auth.onboarding.resetPassword.passwordPlaceholder',
            ),
            confirm: t('auth.onboarding.resetPassword.confirmLabel'),
            confirmPlaceholder: t(
              'auth.onboarding.resetPassword.confirmPlaceholder',
            ),
          }}
        />

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={!canSubmit}
        >
          {loading
            ? t('auth.onboarding.resetPassword.saving')
            : t('auth.onboarding.resetPassword.submit')}
        </Button>
      </form>
    </div>
  );
}
