import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getGoogleClientId,
  isGoogleConfigured,
  loadGoogleIdentityServices,
} from '../utils/google';

interface GoogleSignInButtonProps {
  /**
   * Called with the ID token (a JWT) returned by GIS. The caller is
   * responsible for posting it to the backend (`/auth/google`,
   * `/auth/google/link`, or as part of `change-password`).
   */
  onToken: (idToken: string) => void;
  onError?: (err: Error) => void;
  /**
   * Pixel width of the rendered button. GIS clamps the actual rendered
   * width to a fixed set of values; this is a hint.
   */
  width?: number;
  /** GIS-supported button label variants. */
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
}

/**
 * Renders the official Google Sign-In button via `google.accounts.id`.
 * Re-mounting (e.g. swapping between onboarding screens or settings panels)
 * re-initializes the SDK with the latest callback. When `VITE_GOOGLE_CLIENT_ID`
 * is not set, renders a fallback notice instead of a broken-looking button.
 */
export function GoogleSignInButton({
  onToken,
  onError,
  width = 300,
  text = 'signin_with',
}: GoogleSignInButtonProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  // Stable refs so re-renders don't re-init GIS just because the parent's
  // callback identity changed.
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onTokenRef.current = onToken;
    onErrorRef.current = onError;
  }, [onToken, onError]);

  useEffect(() => {
    const clientId = getGoogleClientId();
    const parent = containerRef.current;
    if (!clientId || !parent) return;
    let cancelled = false;
    loadGoogleIdentityServices()
      .then(() => {
        if (cancelled || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp.credential) onTokenRef.current(resp.credential);
            else onErrorRef.current?.(new Error('No credential returned'));
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        // Clear any previous render before re-rendering — the SDK appends.
        parent.replaceChildren();
        window.google.accounts.id.renderButton(parent, {
          theme: 'outline',
          size: 'large',
          text,
          width,
          logo_alignment: 'center',
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onErrorRef.current?.(
          err instanceof Error ? err : new Error('Google sign-in failed'),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [text, width]);

  if (!isGoogleConfigured()) {
    return (
      <div className="text-xs text-fg-muted">
        {t('auth.googleSignInNotConfigured')}
      </div>
    );
  }

  // Keep the button's final height (40px — GIS `size: 'large'`) from the
  // first frame. Otherwise the box is 0px while the script loads, then GIS
  // briefly shows its own copy of the button AND the iframe stacked (80px)
  // before it removes the copy. Each step changed the height of whatever
  // holds the button, so a centred dialog jumped up and back down.
  // Clipping the height hides the stacked moment; the clip margin keeps the
  // iframe's own 2px edge (it uses `margin: -2px`) visible.
  return (
    <div
      ref={containerRef}
      className="h-10 overflow-y-clip [overflow-clip-margin:4px]"
    />
  );
}
