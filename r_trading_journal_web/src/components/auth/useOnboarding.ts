import { useCallback, useEffect, useReducer, useRef } from 'react';

/**
 * Onboarding state machine — owns every field the 5 screens need to
 * render. Pure reducer; the side-effect-bearing actions (network calls)
 * land in screens 12.4–12.8 alongside the wiring. This file is what
 * Phase 12.3 ships: shape + transitions + a hook surface the screens
 * import.
 */

export type Screen =
  | 'email'
  | 'otp'
  | 'password-setup'
  | 'password-entry'
  | 'success';

export type BannerVariant = 'info' | 'error' | 'lock';

export interface OnboardingBanner {
  variant: BannerVariant;
  title?: string;
  msg: string;
}

export interface OnboardingState {
  screen: Screen;
  email: string;
  password: string;
  confirm: string;
  otp: string;
  /** Issued by `/auth/email-otp/verify` when the email is new. */
  signupToken: string | null;
  /** Issued by `/auth/email-otp/verify` when the email is known. */
  loginToken: string | null;
  /** A network call is in flight — disable inputs / show spinner. */
  loading: boolean;
  /** Client-side OTP resend cooldown timer in seconds. */
  resendCooldownSec: number;
  /**
   * Server-supplied unlock deadline (ms epoch). UI derives the
   * countdown seconds from `(lockedUntilMs - now) / 1000`. Null when not
   * locked.
   */
  lockedUntilMs: number | null;
  emailError: string;
  otpError: string;
  pwError: string;
  /** Server-supplied "you have N attempts left" for the OTP screen. */
  otpAttemptsLeft: number | null;
  /** Server-supplied "you have N attempts left" for the password screen. */
  pwAttemptsLeft: number | null;
  /** Top-of-card banner — info / error / lock. Auto-cleared after 6s. */
  banner: OnboardingBanner | null;
  /**
   * Set to true when the backend returns 401 `USE_GOOGLE_LOGIN` on the
   * password-entry screen — the account has no local password and must
   * sign in via Google. The screen reacts by swapping the primary CTA
   * to "Continue with Google" and disabling the password input.
   */
  mustUseGoogle: boolean;
  /**
   * JWT held briefly between the auth-completion screen (Email Google
   * branch, PasswordSetup, PasswordEntry) and the SuccessScreen. The
   * Success screen reads this and calls `onLogin` after a short delay
   * so the user sees the checkmark instead of an instant redirect.
   * Cleared on every other transition.
   */
  pendingAccessToken: string | null;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type OnboardingAction =
  | { type: 'setEmail'; value: string }
  | { type: 'setOtp'; value: string }
  | { type: 'setPassword'; value: string }
  | { type: 'setConfirm'; value: string }
  | { type: 'loading'; value: boolean }
  | { type: 'setBanner'; banner: OnboardingBanner | null }
  | { type: 'setEmailError'; msg: string }
  | { type: 'setMustUseGoogle'; value: boolean }
  | {
      type: 'setOtpError';
      msg: string;
      attemptsLeft?: number | null;
      lockedUntilMs?: number | null;
    }
  | {
      type: 'setPwError';
      msg: string;
      attemptsLeft?: number | null;
      lockedUntilMs?: number | null;
    }
  | { type: 'tickCooldown' }
  | { type: 'setResendCooldown'; value: number }
  | {
      type: 'goToOtp';
      // Reset OTP state and start the resend cooldown.
      cooldownSec: number;
    }
  | { type: 'goToPasswordEntry' }
  | {
      type: 'goToPasswordSetup';
      signupToken: string;
    }
  | {
      type: 'goToPasswordEntryWithLoginToken';
      loginToken: string;
    }
  | { type: 'goToSuccess'; accessToken: string }
  | { type: 'back' }
  /**
   * Atomically equivalent to `back` followed by `setBanner` — eliminates
   * the fragile two-dispatch pattern where the order matters (`back`
   * resets state to `initialOnboardingState`, which wipes the banner;
   * the banner must come last). Used by error-recovery flows that drop
   * the user back to the email screen with an explanatory message.
   */
  | { type: 'backWithBanner'; banner: OnboardingBanner };

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export const initialOnboardingState: OnboardingState = {
  screen: 'email',
  email: '',
  password: '',
  confirm: '',
  otp: '',
  signupToken: null,
  loginToken: null,
  loading: false,
  resendCooldownSec: 0,
  lockedUntilMs: null,
  emailError: '',
  otpError: '',
  pwError: '',
  otpAttemptsLeft: null,
  pwAttemptsLeft: null,
  banner: null,
  mustUseGoogle: false,
  pendingAccessToken: null,
};

export function onboardingReducer(
  state: OnboardingState,
  action: OnboardingAction,
): OnboardingState {
  switch (action.type) {
    case 'setEmail':
      return { ...state, email: action.value, emailError: '' };
    case 'setOtp':
      return { ...state, otp: action.value, otpError: '' };
    case 'setPassword':
      return { ...state, password: action.value, pwError: '' };
    case 'setConfirm':
      return { ...state, confirm: action.value };
    case 'loading':
      return { ...state, loading: action.value };
    case 'setBanner':
      return { ...state, banner: action.banner };
    case 'setEmailError':
      return { ...state, emailError: action.msg };
    case 'setMustUseGoogle':
      return { ...state, mustUseGoogle: action.value };
    case 'setOtpError':
      // Clear the entered OTP on error: typed codes are short (6 digits)
      // so re-typing is fast, and an OTP input with stale digits would
      // require the user to backspace each box. Asymmetric with
      // `setPwError` below by design — password re-typing is slower so
      // we leave the value in place for the user to correct.
      return {
        ...state,
        otpError: action.msg,
        otpAttemptsLeft:
          action.attemptsLeft !== undefined
            ? action.attemptsLeft
            : state.otpAttemptsLeft,
        lockedUntilMs:
          action.lockedUntilMs !== undefined
            ? action.lockedUntilMs
            : state.lockedUntilMs,
        otp: '',
      };
    case 'setPwError':
      // Preserve `password` so the user can correct a typo without
      // retyping the whole thing — see the asymmetry note on
      // `setOtpError` above.
      return {
        ...state,
        pwError: action.msg,
        pwAttemptsLeft:
          action.attemptsLeft !== undefined
            ? action.attemptsLeft
            : state.pwAttemptsLeft,
        lockedUntilMs:
          action.lockedUntilMs !== undefined
            ? action.lockedUntilMs
            : state.lockedUntilMs,
      };
    case 'setResendCooldown':
      return { ...state, resendCooldownSec: action.value };
    case 'tickCooldown': {
      const next: Partial<OnboardingState> = {};
      if (state.resendCooldownSec > 0) {
        next.resendCooldownSec = state.resendCooldownSec - 1;
      }
      // lockedUntilMs is an absolute deadline — clear it when it elapses.
      if (state.lockedUntilMs !== null && state.lockedUntilMs <= Date.now()) {
        next.lockedUntilMs = null;
      }
      return Object.keys(next).length ? { ...state, ...next } : state;
    }
    case 'goToOtp':
      // Banner cleared on every screen transition so a stale "Google
      // sign-in failed" or similar from the previous screen doesn't
      // follow the user. Each screen owns its own contextual banners.
      return {
        ...state,
        screen: 'otp',
        otp: '',
        otpError: '',
        otpAttemptsLeft: null,
        signupToken: null,
        loginToken: null,
        resendCooldownSec: action.cooldownSec,
        loading: false,
        mustUseGoogle: false,
        banner: null,
        pendingAccessToken: null,
      };
    case 'goToPasswordEntry':
      return {
        ...state,
        screen: 'password-entry',
        password: '',
        pwError: '',
        pwAttemptsLeft: null,
        loading: false,
        mustUseGoogle: false,
        banner: null,
        pendingAccessToken: null,
      };
    case 'goToPasswordSetup':
      return {
        ...state,
        screen: 'password-setup',
        password: '',
        confirm: '',
        signupToken: action.signupToken,
        loginToken: null,
        loading: false,
        mustUseGoogle: false,
        banner: null,
        pendingAccessToken: null,
      };
    case 'goToPasswordEntryWithLoginToken':
      return {
        ...state,
        screen: 'password-entry',
        password: '',
        pwError: '',
        pwAttemptsLeft: null,
        loginToken: action.loginToken,
        signupToken: null,
        loading: false,
        mustUseGoogle: false,
        banner: null,
        pendingAccessToken: null,
      };
    case 'goToSuccess':
      return {
        ...state,
        screen: 'success',
        loading: false,
        banner: null,
        pendingAccessToken: action.accessToken,
      };
    case 'back':
      // Return to the email screen and clear every secondary field so
      // the user enters a fresh flow.
      return {
        ...initialOnboardingState,
        email: state.email,
      };
    case 'backWithBanner':
      // Atomic equivalent of `back` + `setBanner` — single reducer
      // step, no ordering dependency.
      return {
        ...initialOnboardingState,
        email: state.email,
        banner: action.banner,
      };
    default: {
      // Exhaustiveness check — TypeScript flags missing action types.
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

const BANNER_AUTO_CLEAR_MS = 6_000;

/**
 * Hook entry point. Owns the reducer, a one-second cooldown / lock
 * ticker, and a banner auto-clear timer. Returns the state plus the
 * dispatch function — screens own their own submit handlers and call
 * dispatch directly. Side-effect-bearing actions (network calls) live
 * in the screen components, not here.
 */
export function useOnboarding() {
  const [state, dispatch] = useReducer(
    onboardingReducer,
    initialOnboardingState,
  );

  // One-second ticker for resend cooldown + lock countdown.
  useEffect(() => {
    const id = window.setInterval(() => {
      dispatch({ type: 'tickCooldown' });
    }, 1_000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-clear banner after BANNER_AUTO_CLEAR_MS. Re-arms on every
  // banner change so a fresh banner gets the full window.
  const bannerKeyRef = useRef(0);
  useEffect(() => {
    if (!state.banner) return;
    bannerKeyRef.current += 1;
    const myKey = bannerKeyRef.current;
    const id = window.setTimeout(() => {
      // Only clear if no newer banner replaced ours.
      if (bannerKeyRef.current === myKey) {
        dispatch({ type: 'setBanner', banner: null });
      }
    }, BANNER_AUTO_CLEAR_MS);
    return () => window.clearTimeout(id);
  }, [state.banner]);

  // Convenience callbacks bound to dispatch — screens import these
  // instead of writing dispatch({ type: '...' }) inline.
  const setEmail = useCallback(
    (value: string) => dispatch({ type: 'setEmail', value }),
    [],
  );
  const setOtp = useCallback(
    (value: string) => dispatch({ type: 'setOtp', value }),
    [],
  );
  const setPassword = useCallback(
    (value: string) => dispatch({ type: 'setPassword', value }),
    [],
  );
  const setConfirm = useCallback(
    (value: string) => dispatch({ type: 'setConfirm', value }),
    [],
  );
  const back = useCallback(() => dispatch({ type: 'back' }), []);

  return {
    state,
    dispatch,
    setEmail,
    setOtp,
    setPassword,
    setConfirm,
    back,
  };
}

export type OnboardingDispatch = (action: OnboardingAction) => void;
