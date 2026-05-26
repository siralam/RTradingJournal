/**
 * Google Identity Services (GIS) loader. Single source of truth for the
 * script load, the configured client ID, and a typed `google.accounts.id`
 * surface — every settings panel and onboarding screen that needs an ID token reads
 * through here.
 */

const GIS_SRC = 'https://accounts.google.com/gsi/client';

interface GsiCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GsiButtonOptions {
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'small' | 'medium' | 'large';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  width?: number | string;
  logo_alignment?: 'left' | 'center';
}

interface GsiInitializeOptions {
  client_id: string;
  callback: (response: GsiCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
}

export interface GsiAccountsId {
  initialize: (options: GsiInitializeOptions) => void;
  renderButton: (parent: HTMLElement, options: GsiButtonOptions) => void;
  prompt: () => void;
  cancel: () => void;
  disableAutoSelect: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: GsiAccountsId;
      };
    };
  }
}

let scriptPromise: Promise<void> | null = null;

export function getGoogleClientId(): string | null {
  const raw = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

export function isGoogleConfigured(): boolean {
  return getGoogleClientId() !== null;
}

/**
 * Loads the GIS script once per page. Subsequent calls return the same
 * promise. Resolves when `window.google.accounts.id` is ready to use.
 */
export function loadGoogleIdentityServices(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Document is not available'));
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SRC}"]`,
    );
    if (existing && window.google?.accounts?.id) {
      resolve();
      return;
    }
    const script = existing ?? document.createElement('script');
    if (!existing) {
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => reject(new Error('Failed to load Google Identity Services script')),
      { once: true },
    );
  });
  return scriptPromise;
}
