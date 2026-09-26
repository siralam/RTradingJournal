import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OnboardingCard } from '../auth/OnboardingCard';
import type { Screen } from '../auth/useOnboarding';

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  onLogin: (accessToken: string) => void;
}

/**
 * The sign-in / sign-up dialog of the front page: the existing onboarding
 * card in a centred dialog, or a bottom sheet on a phone (≤640px, CSS only).
 *
 * Closing rules:
 * - On the success screen it cannot close at all — not even by Back, which
 *   changes the URL the `open` prop comes from. That screen hands the new
 *   token to `onLogin` after a short hold; closing would unmount it first
 *   and the login would be lost.
 * - Past the first (email) screen, a click on the dim background does not
 *   close it — a stray click must not throw away a code or a password
 *   half-way through. Esc and the close button still work.
 */
export function AuthDialog({ open, onClose, onLogin }: AuthDialogProps) {
  const { t } = useTranslation();
  const [screen, setScreen] = useState<Screen>('email');
  const canClose = screen !== 'success';
  const onScreenChange = useCallback((next: Screen) => setScreen(next), []);
  // `open` comes from the URL, so Back / forward can also close the dialog.
  // On the success screen it stays open anyway, for the reason above.
  const isOpen = open || !canClose;
  // A closed dialog starts again on the email screen next time (the card
  // itself remounts; this keeps the closing rules in step from the start).
  if (!isOpen && screen !== 'email') setScreen('email');

  return (
    <DialogPrimitive.Root
      open={isOpen}
      onOpenChange={(next) => {
        if (!next && canClose) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="lp-scrim">
          <DialogPrimitive.Content
            className="lp-dialog"
            aria-describedby={undefined}
            // The email field focuses itself (autoFocus); do not let the
            // dialog move focus to its first button instead.
            onOpenAutoFocus={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => {
              if (screen !== 'email') event.preventDefault();
            }}
          >
            <DialogPrimitive.Title className="sr-only">
              {t('landing.dialogTitle')}
            </DialogPrimitive.Title>
            <span className="lp-sheet-grip" aria-hidden="true" />
            <OnboardingCard
              onLogin={onLogin}
              onScreenChange={onScreenChange}
              className="lp-ob-card"
            />
            {canClose && (
              <DialogPrimitive.Close
                className="lp-icobtn lp-dialog-x"
                aria-label={t('common.close')}
              >
                <X size={16} aria-hidden="true" />
              </DialogPrimitive.Close>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
