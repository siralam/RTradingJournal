import { useTranslation } from 'react-i18next';

import {
  ALLOWED_SPECIAL_CHARS,
  confirmMatches,
  MAX_PASSWORD_LENGTH,
  type PasswordStrength,
} from '../../utils/password-policy';
import { Label } from '../ds-primitives/label';
import { ObHelp, ObPasswordInput, ObStrengthMeter } from './atoms';

interface NewPasswordFieldsProps {
  /** Makes the element ids unique when two forms could share a page. */
  idPrefix: string;
  password: string;
  confirm: string;
  /** `scorePassword(password)` — the caller also needs it for its submit rule. */
  strength: PasswordStrength;
  onPasswordChange: (value: string) => void;
  onConfirmChange: (value: string) => void;
  disabled: boolean;
  /** An error from the server about the password, shown under the field. */
  serverError: string;
  labels: {
    password: string;
    passwordPlaceholder: string;
    confirm: string;
    confirmPlaceholder: string;
  };
}

/**
 * The "new password + confirm" field pair, with the strength meter and the
 * match check. Used by sign-up (PasswordSetupScreen) and by the reset
 * password card, so a change to how the password rules are shown happens in
 * one place.
 *
 * A too-long password or a character that is not allowed is a hard error:
 * it shows above the checklist, and `strength.valid` is false so the
 * caller's submit button stays off.
 */
export function NewPasswordFields({
  idPrefix,
  password,
  confirm,
  strength,
  onPasswordChange,
  onConfirmChange,
  disabled,
  serverError,
  labels,
}: NewPasswordFieldsProps) {
  const { t } = useTranslation();
  const confMatch = confirmMatches(password, confirm);
  const confMismatch = confirm.length > 0 && !confMatch;

  const hardError = strength.tooLong
    ? t('auth.onboarding.passwordSetup.tooLong', { max: MAX_PASSWORD_LENGTH })
    : strength.hasDisallowedChar
      ? t('auth.onboarding.passwordSetup.disallowedChar', {
          chars: ALLOWED_SPECIAL_CHARS,
        })
      : '';
  const fieldError = hardError || serverError;

  const ids = {
    password: `${idPrefix}-pw`,
    passwordError: `${idPrefix}-pw-error`,
    meter: `${idPrefix}-strength`,
    confirm: `${idPrefix}-confirm`,
    confirmError: `${idPrefix}-confirm-error`,
    confirmMatch: `${idPrefix}-confirm-match`,
  };

  return (
    <>
      <div>
        <Label htmlFor={ids.password} className="mb-1.5 block text-xs">
          {labels.password}
        </Label>
        <ObPasswordInput
          id={ids.password}
          autoComplete="new-password"
          autoFocus
          value={password}
          onChange={(e) => onPasswordChange(e.target.value)}
          placeholder={labels.passwordPlaceholder}
          disabled={disabled}
          hasError={!!fieldError}
          aria-describedby={
            // Both the error AND the meter describe the field when both
            // are present.
            [fieldError ? ids.passwordError : null, password ? ids.meter : null]
              .filter(Boolean)
              .join(' ') || undefined
          }
        />
        {fieldError && (
          <div id={ids.passwordError}>
            <ObHelp tone="error">{fieldError}</ObHelp>
          </div>
        )}
        {password && (
          <div id={ids.meter}>
            <ObStrengthMeter strength={strength} />
          </div>
        )}
      </div>

      <div>
        <Label htmlFor={ids.confirm} className="mb-1.5 block text-xs">
          {labels.confirm}
        </Label>
        <ObPasswordInput
          id={ids.confirm}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => onConfirmChange(e.target.value)}
          placeholder={labels.confirmPlaceholder}
          disabled={disabled}
          hasError={confMismatch}
          aria-describedby={
            confMismatch
              ? ids.confirmError
              : confMatch
                ? ids.confirmMatch
                : undefined
          }
        />
        {confMismatch && (
          <div id={ids.confirmError}>
            <ObHelp tone="error">
              {t('auth.onboarding.passwordSetup.confirmMismatch')}
            </ObHelp>
          </div>
        )}
        {confMatch && (
          <div id={ids.confirmMatch} role="status" aria-live="polite">
            <ObHelp tone="success">
              {t('auth.onboarding.passwordSetup.confirmMatch')}
            </ObHelp>
          </div>
        )}
      </div>
    </>
  );
}
