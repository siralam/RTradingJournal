/**
 * bcrypt cost factor for PASSWORD hashes — the single source of truth
 * read by all three password hash sites: signup (`UsersService.create`),
 * change-password and reset-password (`PasswordResetService`), plus the
 * login timing pad (`AuthService.TIMING_PAD_HASH`).
 *
 * 12 per OWASP (2023+) guidance; raised from 10 (ADR-59). ~250 ms per
 * hash on modern x86 vs ~60 ms at cost 10 — acceptable at the project's
 * ~100-concurrent scale target because hashing only runs on signup,
 * password change/reset, and login.
 *
 * Rollout is lazy: existing cost-10 hashes stay valid (`bcrypt.compare`
 * reads the cost from the hash itself) and are transparently re-hashed
 * on the next successful login (`AuthService.validateUser`
 * rehash-on-login).
 *
 * Deliberately NOT used for email-OTP code hashes —
 * `email-otp/email-otp.service.ts` keeps its own cost 10. A 6-digit
 * code is defended by the 5-attempt row lock + 10-minute TTL, not by
 * hash cost, and those hashes are minted/compared on unauthenticated
 * endpoints whose per-IP CPU (denial-of-wallet) budgets in
 * `auth.controller.ts` are calibrated to ~60 ms per bcrypt operation.
 */
export const BCRYPT_COST = 12;
