import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ResetPasswordCard } from '../auth/ResetPasswordCard';

/**
 * Where the reset token waits after it is taken out of the address bar.
 * sessionStorage belongs to this one tab and is emptied when the tab closes,
 * so a refresh still works but the token does not stay around.
 */
export const RESET_TOKEN_STORAGE_KEY = 'rtj.resetPasswordToken';

function readStoredToken(): string | null {
  try {
    const stored = sessionStorage.getItem(RESET_TOKEN_STORAGE_KEY);
    return stored === null || stored === '' ? null : stored;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null) {
  try {
    if (token === null) sessionStorage.removeItem(RESET_TOKEN_STORAGE_KEY);
    else sessionStorage.setItem(RESET_TOKEN_STORAGE_KEY, token);
  } catch {
    // Storage blocked (private mode, site data off): the form still works
    // until a refresh, because the token is also kept in memory.
  }
}

/**
 * The front page's "choose a new password" dialog, shown at
 * `/reset-password?token=…` — the link in the password-reset email.
 *
 * The token is a secret. Right after the first render it is moved from the
 * address bar into sessionStorage and the address becomes plain
 * `/reset-password`, so this tab's Back/Forward list and anyone looking at
 * the screen no longer see it. This is only partial protection: the full
 * link is already in the browser's global history and in the server's
 * access log (it arrived as a normal page request). What limits the damage
 * is the token itself: it works once, for 30 minutes, and a newer reset
 * request cancels it.
 *
 * Close, Esc, "Log in" and "Go to log in" forget the stored token. Leaving
 * with the browser's Back button does not: the token then stays in this
 * tab's sessionStorage until the tab closes or the token expires.
 * A click on the dim background does not close the dialog, so a stray click
 * cannot throw away a half-typed password.
 */
export function ResetPasswordDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const urlToken = searchParams.get('token');
  const hasUrlToken = urlToken !== null && urlToken !== '';
  const [token] = useState<string | null>(() =>
    hasUrlToken ? urlToken : readStoredToken(),
  );

  useEffect(() => {
    if (urlToken === null) return;
    if (urlToken !== '') writeStoredToken(urlToken);
    navigate('/reset-password', { replace: true });
  }, [urlToken, navigate]);

  const forgetToken = useCallback(() => writeStoredToken(null), []);
  const close = () => {
    forgetToken();
    navigate('/', { replace: true });
  };
  const goToLogin = () => {
    forgetToken();
    navigate('/login', { replace: true });
  };

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="lp-scrim">
          <DialogPrimitive.Content
            className="lp-dialog"
            aria-describedby={undefined}
            // The card focuses its own first field or button (autoFocus).
            onOpenAutoFocus={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => event.preventDefault()}
          >
            <DialogPrimitive.Title className="sr-only">
              {t('auth.onboarding.resetPassword.dialogTitle')}
            </DialogPrimitive.Title>
            <span className="lp-sheet-grip" aria-hidden="true" />
            <div className="bg-surface ring-border lp-ob-card w-full rounded-xl p-6 shadow-sm ring-1">
              <ResetPasswordCard
                token={token}
                onTokenSpent={forgetToken}
                onGoToLogin={goToLogin}
              />
            </div>
            <DialogPrimitive.Close
              className="lp-icobtn lp-dialog-x"
              aria-label={t('common.close')}
            >
              <X size={16} aria-hidden="true" />
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
