/**
 * bcrypt cost factor for PASSWORD hashes — the single source of truth
 * read by all three password hash sites: signup (`UsersService.create`),
 * change-password and reset-password (`PasswordResetService`), plus the
 * login timing pad (`AuthService.TIMING_PAD_HASH`).
 *
 * 12 per OWASP (2023+) guidance; raised from 10. ~250 ms per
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
 *
 * There is deliberately NO env var for the cost: it is a security invariant
 * reviewed in code, and an env var invites silent weakening and dev/prod
 * drift. Rejected: a batch re-hash (needs the plaintext, which only the user
 * has); forcing a reset for cost-10 users (bad UX, no gain); cost 12 for OTP
 * (4x attacker-driven CPU on unauthenticated endpoints).
 * Accepted: the per-IP bcrypt CPU of /auth/login (10/min/IP, ~2.5 s) and
 * /auth/signup (5/min/IP, ~1.25 s) grew about 4x; fine at the ~100-concurrent
 * target. The rehash-on-login write is guarded by the old hash so a stolen OLD
 * password cannot overwrite the hash of a password reset that ran meanwhile.
 */
export const BCRYPT_COST = 12;
