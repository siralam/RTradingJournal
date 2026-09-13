import type { AuthProfile } from '../../types';
import { apiClient } from './client';
import { getBrowserTimezone } from '../browserTimezone';

export function getAuthProfile(): Promise<AuthProfile> {
  return apiClient<AuthProfile>('/auth/profile');
}

interface ChangePasswordPayload {
  /** Required when the user already has a password. */
  currentPassword?: string;
  newPassword: string;
  /**
   * Fresh Google ID token. Required only when the user has no local password
   * yet (Google sign-up setting an initial password); acts as a sensitive-
   * action step-up since `currentPassword` is unavailable in that branch.
   */
  idToken?: string;
}

export function changePassword(payload: ChangePasswordPayload): Promise<void> {
  return apiClient<void>('/auth/change-password', {
    method: 'POST',
    body: payload,
  });
}

interface AuthUser {
  id: string;
  email: string;
  name: string;
}

interface AuthResponse {
  accessToken: string;
  user?: AuthUser;
}

/**
 * Sign in / sign up with a Google ID token (POST /auth/google). The browser
 * timezone is sent so a NEW account created via Google is seeded with it; the
 * backend ignores it for returning users (the sole sanctioned browser-tz use).
 */
export function googleSignIn(idToken: string): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/google', {
    method: 'POST',
    body: { idToken, timezone: getBrowserTimezone() },
    auth: false,
  });
}

/** Link a Google account to the current user (POST /auth/google/link, 204). */
export function googleLink(idToken: string): Promise<void> {
  return apiClient<void>('/auth/google/link', {
    method: 'POST',
    body: { idToken },
  });
}

/** Unlink the Google account from the current user (DELETE /auth/google/link, 204). */
export function googleUnlink(): Promise<void> {
  return apiClient<void>('/auth/google/link', {
    method: 'DELETE',
  });
}

/**
 * Revokes every other JWT for the acting user and returns a freshly minted
 * token for the calling session. Caller MUST atomically swap its stored
 * token with the returned one — a second call within seconds invalidates
 * the token returned by the first.
 */
export function signOutOtherSessions(
  currentPassword: string,
): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/sign-out-other-sessions', {
    method: 'POST',
    body: { currentPassword },
  });
}

/**
 * Sliding session: swaps the current (still valid) session token for a fresh
 * one with a new expiry. A revoked or expired token gets a 401, which the
 * apiClient turns into a normal sign-out. See ADR-34 amendment.
 */
export function refreshSession(): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/refresh', {
    method: 'POST',
    body: {},
  });
}

// ============================================================================
// Onboarding endpoints (Phase 12 — new card flow)
//
// Every endpoint here sends `credentials: 'include'` so the trusted-device
// cookie (`r_tj_td`, HttpOnly + SameSite=Lax) rides on the request. Without
// it the cookie never leaves the browser on a cross-site dev setup and the
// backend always routes through the OTP path.
// ============================================================================

export type EmailStatusPath = 'password' | 'otp';

export interface EmailStatusResponse {
  path: EmailStatusPath;
}

/**
 * Constant-time email routing. Backend returns 200 even when the email is
 * unknown or CAPTCHA failed — anti-enumeration. The SPA branches on
 * `path`: `'password'` shows the password-entry screen, `'otp'` shows the
 * OTP screen (with copy "We sent a 6-digit code to {email}" regardless of
 * whether a code was actually issued).
 */
export function emailStatus(payload: {
  email: string;
  captchaToken?: string | null;
}): Promise<EmailStatusResponse> {
  return apiClient<EmailStatusResponse>('/auth/email-status', {
    method: 'POST',
    body: {
      email: payload.email,
      captchaToken: payload.captchaToken ?? undefined,
    },
    auth: false,
    credentials: 'include',
  });
}

export type EmailOtpVerifyResponse =
  | { kind: 'signup'; signupToken: string }
  | { kind: 'login'; loginToken: string };

/**
 * Consumes a 6-digit OTP. Branches on whether a `User` row exists for the
 * email: returns a short-lived `signupToken` for new emails (next screen:
 * password-setup) or a `loginToken` for existing emails (next screen:
 * password-entry; the token is then forwarded to /auth/login as proof of
 * email control for the new device).
 *
 * Failure 401 carries one of `INVALID_OTP`, `OTP_EXPIRED`, `OTP_LOCKED`
 * plus optional `attemptsLeft` / `lockedUntil` — read off `ApiError.details`.
 */
export function verifyOtp(payload: {
  email: string;
  code: string;
}): Promise<EmailOtpVerifyResponse> {
  return apiClient<EmailOtpVerifyResponse>('/auth/email-otp/verify', {
    method: 'POST',
    body: payload,
    auth: false,
    credentials: 'include',
  });
}

/**
 * Re-issues an OTP for the given email. Returns 204 regardless of whether
 * a code was actually sent (constant-time / anti-enumeration). The SPA
 * manages its own 30s resend cooldown timer client-side.
 */
export function resendOtp(payload: {
  email: string;
  captchaToken?: string | null;
}): Promise<void> {
  return apiClient<void>('/auth/email-otp/resend', {
    method: 'POST',
    body: {
      email: payload.email,
      captchaToken: payload.captchaToken ?? undefined,
    },
    auth: false,
    credentials: 'include',
  });
}

/**
 * Creates a new account from a verified-OTP `signupToken` (audience
 * `onboarding:signup`, ~10 min TTL). Backend mints the trusted-device
 * cookie on success.
 *
 * Replaces the legacy `POST /users/signup` flow. Failure 401 carries
 * `code: 'INVALID_SIGNUP_TOKEN' | 'SIGNUP_TOKEN_EMAIL_MISMATCH'`; 409
 * means the email was taken between OTP verification and signup
 * (concurrent race — rare).
 */
export function signupWithToken(payload: {
  email: string;
  password: string;
  signupToken: string;
}): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/signup', {
    method: 'POST',
    // Seed the new account's journal timezone from the browser tz (the one
    // sanctioned browser-tz use; backend canonicalises + falls back to UTC).
    body: { ...payload, timezone: getBrowserTimezone() },
    auth: false,
    credentials: 'include',
  });
}

/**
 * Sign-in with optional `loginToken` (audience `onboarding:login-step-up`,
 * ~10 min TTL). Without a trusted-device cookie AND without a `loginToken`
 * the backend rejects with `code: 'NEW_DEVICE_OTP_REQUIRED'` so the SPA
 * can bounce back to the OTP screen.
 *
 * Other 401 codes: `ACCOUNT_LOCKED` (`lockedUntil` carried in details),
 * `USE_GOOGLE_LOGIN` (account is Google-only and has no local password).
 * Bare 401 without `code` may carry `attemptsLeft` for the count-down
 * banner.
 */
export function loginWithOptionalToken(payload: {
  email: string;
  password: string;
  loginToken?: string;
}): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/login', {
    method: 'POST',
    body: {
      email: payload.email,
      password: payload.password,
      loginToken: payload.loginToken ?? undefined,
    },
    auth: false,
    credentials: 'include',
  });
}

/**
 * Revokes the calling session's trusted-device cookie row + clears the
 * cookie server-side. Requires a valid JWT. After this call the SPA
 * should drop its local access token and route to /login.
 */
export function logout(): Promise<void> {
  // Empty `{}` body so the apiClient emits `Content-Type: application/json`.
  // Some Fastify body-parser configurations reject `POST` without a
  // content-type as `text/plain`; an explicit empty JSON body avoids that
  // cliff.
  return apiClient<void>('/auth/logout', {
    method: 'POST',
    body: {},
    credentials: 'include',
  });
}

/**
 * Issues a password-reset email if the address matches an account.
 * Returns 204 in all cases (anti-enumeration).
 */
export function forgotPassword(email: string): Promise<void> {
  return apiClient<void>('/auth/forgot-password', {
    method: 'POST',
    body: { email },
    auth: false,
  });
}

/**
 * Consumes a password-reset token and sets a new password. Backend bumps
 * `passwordChangedAt` so every existing JWT for the user is invalidated,
 * and revokes every trusted-device row.
 */
export function resetPassword(payload: {
  token: string;
  newPassword: string;
}): Promise<void> {
  return apiClient<void>('/auth/reset-password', {
    method: 'POST',
    body: payload,
    auth: false,
  });
}
