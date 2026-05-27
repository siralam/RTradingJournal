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

  // Always hold a ref to the latest blocker so the async dialog callback
  // always calls proceed/reset on the current blocker, not a stale closure.
  // DialogProvider creates new function references on every re-render
  // (isOpen state changes), which would cause the effect to clean up and
  // re-run mid-dialog if we used a plain closure. A ref is immune to this.
  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;

  // Track whether a confirm dialog is already in flight so we never stack
  // two dialogs over the same blocked transition.
  const promptingRef = useRef(false);

  useEffect(() => {
    if (blocker.state !== 'blocked') {
      promptingRef.current = false;
      return;
    }
    if (promptingRef.current) return;
    promptingRef.current = true;

    void dialog
      .confirm(
        t('settings.unsavedConfirmMessage'),
        t('settings.unsavedConfirmTitle'),
      )
      .then((ok) => {
        // Always reset the gate — the dialog has resolved, regardless of
        // whether the deps changed in the interim.  Without this reset the
        // ref would stay true after the promise resolves, silently swallowing
        // all future navigation attempts.
        promptingRef.current = false;
        // Use blockerRef.current so we act on the latest blocker, not the
        // one captured by the closure when the effect first ran.
        if (ok) blockerRef.current.proceed?.();
        else blockerRef.current.reset?.();
      });

    // No cleanup / cancelled-flag: promptingRef prevents stacking,
    // and blockerRef.current always points to the live blocker.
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
