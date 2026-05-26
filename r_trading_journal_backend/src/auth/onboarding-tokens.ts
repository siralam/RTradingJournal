/**
 * Shared constants for the short-lived JWTs the onboarding flow mints
 * after a successful email-OTP verification (Phase 6) and consumes from
 * `/auth/signup` (Phase 8) and `/auth/login`'s new-device branch
 * (Phase 9). They sit in their own file so the issuing side and the
 * consuming side can't drift on audience names or TTL.
 *
 * Wire format: HS256 JWT signed with `JWT_SECRET` (the same key that
 * signs the user-session JWT). Audience values are namespaced under
 * `onboarding:` so a session JWT can never be substituted for a
 * signup/login-step-up token by an attacker, and vice versa — the
 * consumers MUST validate `aud` explicitly.
 *
 * The 10-minute TTL gives a user time to (a) read the code from email,
 * (b) type it, (c) walk through the password screen before the token
 * expires. Symmetric to `EmailOtpService.OTP_TTL_MINUTES` — keeping the
 * two windows the same means a user who waits past the OTP TTL also
 * loses the step-up token, avoiding a confusing "code expired but I
 * already typed it correctly" UX.
 */

export const ONBOARDING_AUDIENCE_SIGNUP = 'onboarding:signup' as const;
export const ONBOARDING_AUDIENCE_LOGIN_STEP_UP =
  'onboarding:login-step-up' as const;

/** Used as the `expiresIn` option to `jwtService.sign`. */
export const ONBOARDING_TOKEN_EXPIRES_IN = '10m';
