/**
 * Single source of truth for the JWT signing/verification key.
 *
 * Both consumers — token signing (auth.module.ts JwtModule factory) and
 * token verification (strategies/jwt.strategy.ts) — MUST resolve the key
 * through this function so they can never drift apart. The onboarding
 * OTP / step-up tokens (onboarding-tokens.ts) are signed with the same
 * key via JwtService, so they are covered too.
 *
 * Production fail-fast lives HERE (not only in main.ts) so that ANY
 * entrypoint that instantiates AuthModule — the normal bootstrap, a
 * future CLI script, a misconfigured `docker run` that bypasses the
 * compose `${JWT_SECRET:?}` guard — hits the same wall. A missing key
 * must never silently degrade to a repo-visible constant: that would let
 * anyone forge a session JWT for any userId (total auth bypass).
 *
 * In dev/test we fall back to a placeholder so the server still boots
 * without configuration — same pattern as COOKIE_SECRET in main.ts.
 */
const DEV_JWT_SECRET_PLACEHOLDER = 'dev-only-jwt-secret-change-in-production';

export function resolveJwtSecret(raw: string | undefined): string {
  if (process.env.NODE_ENV === 'production') {
    if (
      raw === undefined ||
      raw.length === 0 ||
      raw === DEV_JWT_SECRET_PLACEHOLDER ||
      // The pre-hardening fallback constant; reject it in case an
      // operator copied it into the environment verbatim.
      raw === 'default-secret'
    ) {
      throw new Error(
        'JWT_SECRET must be set to a strong random value in production ' +
          '(unset, empty, or a known placeholder → every session token ' +
          'would be forgeable). Generate with `openssl rand -base64 48` ' +
          'and set in your environment.',
      );
    }
    return raw;
  }
  return raw !== undefined && raw.length > 0 ? raw : DEV_JWT_SECRET_PLACEHOLDER;
}
