import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../DialogProvider';

/**
 * Blocks navigation away from a settings panel while the panel has unsaved
 * changes. Covers two surfaces:
 *
 *   - In-app navigation — React Router's `useBlocker`, with a DialogProvider
 *     confirm prompt. Allowed by default if the user only changes the search
 *     string or hash on the same panel.
 *   - Tab close / reload / external nav — the browser-native `beforeunload`
 *     prompt. The browser does not let us customise the message, so the
 *     wording differs from the in-app confirm; that's expected.
 *
 * Call this from a panel component with its current dirty flag.
 */
export function useUnsavedGuard(dirty: boolean): void {
  const dialog = useDialog();
  const { t } = useTranslation();

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );

  // Track whether a confirm dialog is already in flight for the current
  // blocked transition. Without this, the effect can stack a second dialog if
  // it re-runs (dialog open/close changes elsewhere, dep churn) before the
  // user answers — leaving two confirms over the same transition.
  const promptingRef = useRef(false);
  useEffect(() => {
    if (blocker.state !== 'blocked') {
      promptingRef.current = false;
      return;
    }
    if (promptingRef.current) return;
    promptingRef.current = true;
    let cancelled = false;
    void dialog
      .confirm(
        t('settings.unsavedConfirmMessage'),
        t('settings.unsavedConfirmTitle'),
      )
      .then((ok) => {
        if (cancelled) return;
        promptingRef.current = false;
        if (ok) blocker.proceed?.();
        else blocker.reset?.();
      });
    return () => {
      cancelled = true;
    };
  }, [blocker, dialog, t]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}
