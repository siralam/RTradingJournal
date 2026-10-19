import { Eye, EyeOff } from 'lucide-react';
import { useState, type ComponentPropsWithoutRef } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '../../ds-primitives/utils';

type InputProps = Omit<ComponentPropsWithoutRef<'input'>, 'type'>;

interface ObPasswordInputProps extends InputProps {
  /** When true, the input border is rendered in destructive chrome. */
  hasError?: boolean;
}

/**
 * Password input with a built-in show/hide eye toggle suffix. The toggle
 * lives inside the input's chrome so the field still looks like a single
 * unit. Uses Tailwind utilities + project's semantic tokens — no custom
 * CSS, no shadcn wrapper needed.
 *
 * Callers MUST pass an explicit `autoComplete` prop — `new-password` for
 * the signup / set-password screen, `current-password` for the
 * password-entry screen. Without it browsers offer the wrong saved
 * credential or autofill a setup field with an existing password.
 *
 * The eye toggle IS keyboard-tabbable. Keyboard-only users (especially
 * low-vision users who lean on the reveal to spot typos) need it in
 * tab order.
 */
export function ObPasswordInput({
  hasError,
  className,
  disabled,
  ...inputProps
}: ObPasswordInputProps) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        {...inputProps}
        type={show ? 'text' : 'password'}
        disabled={disabled}
        className={cn(
          'h-10 w-full rounded-md border bg-surface px-3 pr-10 text-sm',
          'transition-colors outline-none',
          'focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30',
          'placeholder:text-fg-muted',
          hasError ? 'border-destructive' : 'border-border',
          disabled && 'cursor-not-allowed opacity-60',
          className,
        )}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setShow((v) => !v)}
        aria-label={
          show
            ? t('auth.onboarding.passwordHide')
            : t('auth.onboarding.passwordShow')
        }
        aria-pressed={show}
        className={cn(
          'absolute top-1/2 right-2 -translate-y-1/2',
          'inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted',
          'hover:bg-surface-sunken hover:text-fg',
          'outline-none',
          'focus-visible:bg-surface-sunken focus-visible:text-fg focus-visible:ring-2 focus-visible:ring-primary/30',
          disabled && 'pointer-events-none opacity-60',
        )}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}
