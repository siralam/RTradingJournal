/**
 * Cloudflare Turnstile loader. Single source of truth for the script load,
 * the configured site key, and a typed `window.turnstile` surface. Mirrors
 * `google.ts`.
 *
 * Used by the onboarding card to mint a fresh CAPTCHA token on every
 * Continue / Resend / Verify submit. Tokens are single-use and expire
 * (~300s), so callers should always execute the widget right before the
 * network call rather than caching tokens.
 *
 * When `VITE_TURNSTILE_SITE_KEY` is unset the loader returns `null` from
 * `getTurnstileSiteKey` so callers can degrade to "no captcha token" — the
 * backend `CaptchaService` is configured to accept missing tokens in dev
 * (no `TURNSTILE_SECRET`), so this preserves local-dev parity.
 */

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  'error-callback'?: (errorCode: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
  size?: 'normal' | 'compact' | 'invisible';
  theme?: 'light' | 'dark' | 'auto';
  appearance?: 'always' | 'execute' | 'interaction-only';
  action?: string;
  retry?: 'auto' | 'never';
}

export interface TurnstileApi {
  render: (
    container: HTMLElement | string,
    options: TurnstileRenderOptions,
  ) => string;
  execute: (widgetIdOrContainer: string | HTMLElement) => void;
  reset: (widgetIdOrContainer?: string | HTMLElement) => void;
  remove: (widgetIdOrContainer: string | HTMLElement) => void;
  getResponse: (
    widgetIdOrContainer?: string | HTMLElement,
  ) => string | undefined;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

export function getTurnstileSiteKey(): string | null {
  const raw = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

export function isTurnstileConfigured(): boolean {
  return getTurnstileSiteKey() !== null;
}

/**
 * Loads the Turnstile script once per page. Subsequent calls return the
 * same promise. Resolves when `window.turnstile` is ready to use.
 *
 * The script is loaded with `async defer` and Turnstile self-registers
 * widgets on script load via the `data-callback` attribute on each
 * widget container. We use the explicit `turnstile.render(...)` API so
 * the loader just needs to wait until `window.turnstile` is defined.
 */
export function loadTurnstile(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Document is not available'));
      return;
    }
    if (window.turnstile) {
      resolve();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="${TURNSTILE_SRC}"]`,
    );
    const isNewScript = !existing;
    const script = existing ?? document.createElement('script');
    if (isNewScript) {
      script.src = TURNSTILE_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    // Poll fallback: if the script tag already existed (e.g. HMR reload,
    // dual mount, or a sibling script appended Turnstile earlier in the
    // page lifecycle) its `load` event may have already fired before we
    // attached this listener — in which case neither `load` nor `error`
    // ever calls back and the promise hangs. Polling for
    // `window.turnstile` covers that case without races (a `load`
    // listener that does fire just races us harmlessly to resolve()).
    let pollHandle: number | null = null;
    let timeoutHandle: number | null = null;
    const cleanup = () => {
      if (pollHandle !== null) window.clearInterval(pollHandle);
      if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };
    const onLoad = () => {
      if (window.turnstile) {
        cleanup();
        resolve();
      }
      // If `window.turnstile` is not yet defined (Cloudflare's loader
      // sometimes assigns the global a tick after `load`), let the poll
      // continue — don't reject here.
    };
    const onError = () => {
      cleanup();
      // Critical: clear the cached promise on reject so a transient
      // network failure doesn't permanently brick the loader for the
      // rest of the page lifetime.
      scriptPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile script'));
    };
    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);

    // Poll every 50ms for up to 10s — generous because a slow network
    // can delay both `load` and the global-assignment.
    pollHandle = window.setInterval(() => {
      if (window.turnstile) {
        cleanup();
        resolve();
      }
    }, 50);
    timeoutHandle = window.setTimeout(() => {
      cleanup();
      scriptPromise = null;
      reject(new Error('Turnstile script load timed out'));
    }, 10_000);
  });
  return scriptPromise;
}

/**
 * Mounts an invisible Turnstile widget into `container` and returns a
 * function that triggers the challenge and resolves with the resulting
 * token. The returned `execute` is the only way callers should obtain a
 * token — never cache the token across calls (single-use + ~300s TTL).
 *
 * Resolves with `null` when Turnstile is not configured
 * (`VITE_TURNSTILE_SITE_KEY` unset), so the SPA preserves dev parity
 * with a backend that has no `TURNSTILE_SECRET`.
 *
 * Caller is responsible for calling `cleanup()` on unmount.
 */
export interface TurnstileWidget {
  execute: () => Promise<string | null>;
  reset: () => void;
  cleanup: () => void;
}

export async function mountInvisibleTurnstile(
  container: HTMLElement,
): Promise<TurnstileWidget> {
  const sitekey = getTurnstileSiteKey();
  if (!sitekey) {
    if (import.meta.env.DEV) {
      // Easy-to-miss footgun: if VITE_TURNSTILE_SITE_KEY isn't picked up
      // by Vite, this no-op widget returns null tokens. The backend then
      // rejects with "captcha-present=false" — without this warning the
      // failure is silent on the frontend side. Common causes: forgot
      // the VITE_ prefix in .env, didn't restart `npm run dev` after
      // editing .env, or .env file is at the wrong path.
      console.warn(
        '[turnstile] VITE_TURNSTILE_SITE_KEY is empty/undefined — mounting a no-op widget. ' +
          'Tokens will be null and any backend with TURNSTILE_SECRET set will reject all requests.',
      );
    }
    return {
      execute: () => Promise.resolve(null),
      reset: () => {},
      cleanup: () => {},
    };
  }
  await loadTurnstile();
  if (!window.turnstile) {
    throw new Error('Turnstile not available after load');
  }

  // Turnstile is one-token-at-a-time per widget. We track the in-flight
  // promise so overlapping `execute()` calls (double-click, Resend fired
  // while Verify is awaiting) all share the same pending challenge
  // rather than racing — the previous implementation overwrote
  // `pendingResolve` and orphaned the first caller's promise forever.
  let inflight: {
    promise: Promise<string | null>;
    settle: (token: string | null) => void;
  } | null = null;

  const settleInflight = (token: string | null) => {
    const cur = inflight;
    inflight = null;
    cur?.settle(token);
  };

  const widgetId = window.turnstile.render(container, {
    sitekey,
    size: 'invisible',
    appearance: 'interaction-only',
    retry: 'auto',
    callback: (token: string) => settleInflight(token),
    'error-callback': (code: string) => {
      // Resolve null on error — caller submits without a token and the
      // backend's constant-time orchestrator returns the generic 200
      // response. Don't reject: a bot/network blip should not crash the
      // form, just deny progress server-side. Log in dev so a
      // misconfigured site key surfaces somewhere visible.
      if (import.meta.env.DEV) {
        console.warn(`[turnstile] error-callback fired: ${code}`);
      }
      settleInflight(null);
    },
    'expired-callback': () => settleInflight(null),
    'timeout-callback': () => settleInflight(null),
  });

  const ts = window.turnstile;
  // Tracks "a real token was produced by Turnstile and is now
  // outstanding (single-use → spent on first submission)". Used to
  // decide whether the next execute() needs a pre-reset. Crucially
  // this is NOT just "settle was called" — error / expired / timeout
  // / external-reset paths all settle with `null` without producing a
  // token, and we don't want the next execute to do a redundant
  // reset in those cases.
  let hasOutstandingToken = false;
  return {
    execute: () => {
      if (inflight) return inflight.promise;
      // Reset before any subsequent execute so we get a fresh token.
      // First call doesn't need a reset (no prior token to invalidate).
      if (hasOutstandingToken) {
        ts.reset(widgetId);
        hasOutstandingToken = false;
      }
      let settle!: (token: string | null) => void;
      const promise = new Promise<string | null>((resolve) => {
        settle = resolve;
      });
      inflight = {
        promise,
        settle: (token) => {
          if (token !== null) hasOutstandingToken = true;
          settle(token);
        },
      };
      ts.execute(widgetId);
      return promise;
    },
    reset: () => {
      // If a challenge is in flight when reset is called, settle it as
      // null so awaiters don't hang forever.
      settleInflight(null);
      ts.reset(widgetId);
      // Widget is clean again — next execute() can skip the auto-reset
      // and avoid the "reset twice in quick succession" edge case the
      // Turnstile lib warns about on some builds.
      hasOutstandingToken = false;
    },
    cleanup: () => {
      settleInflight(null);
      try {
        ts.remove(widgetId);
      } catch {
        // Widget already removed; safe to ignore.
      }
    },
  };
}
