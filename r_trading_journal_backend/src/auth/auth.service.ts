import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  sessionStartedAtSec,
  type JwtPayload,
} from './strategies/jwt.strategy';
import { UsersService } from '../users/users.service';
import * as bcrypt from 'bcrypt';
import { AuthResponseDto } from './dto/auth-response.dto';
import { ProfileResponseDto } from './dto/profile-response.dto';
import { EmailStatusResponseDto } from './dto/email-status.dto';
import { EmailOtpVerifyResponseDto } from './dto/email-otp-verify.dto';
import {
  ONBOARDING_AUDIENCE_LOGIN_STEP_UP,
  ONBOARDING_AUDIENCE_SIGNUP,
  ONBOARDING_TOKEN_EXPIRES_IN,
} from './onboarding-tokens';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, type TrustedDevice, User } from '@prisma/client';
import { BCRYPT_COST } from './bcrypt.constants';
import { CaptchaService } from './captcha/captcha.service';
import { GoogleAuthService } from './google-auth.service';
import { TrustedDeviceService } from './trusted-device/trusted-device.service';
import {
  EmailOtpService,
  OTP_TTL_MINUTES,
} from './email-otp/email-otp.service';
import { MailService } from '../mail/mail.service';
import { resolveLocale, type Locale } from '../mail/templates/locale';

/**
 * Outcome of an email+password login attempt.
 *
 *   - 'ok'         : credentials valid, return the user.
 *   - 'invalid'    : email not found OR password mismatch (collapsed into one
 *                    outcome so the controller cannot accidentally leak which
 *                    of the two it was). `attemptsLeft` is set when the user
 *                    is known and not locked — the frontend renders the
 *                    "n attempts remaining" banner from it.
 *   - 'locked'     : the account is currently in a 120s lockout window after
 *                    5 consecutive wrong passwords. `lockedUntil` carries
 *                    the wall-clock when the window ends; the frontend
 *                    renders a countdown.
 *   - 'use_google' : the account exists but has no local password — the user
 *                    must sign in via Google. This deliberately discloses
 *                    account existence; the trade-off is required by the UX
 *                    requirement that the frontend show a "use Google"
 *                    prompt. Same trade-off Google / GitHub make.
 *                    Rejected: a generic 401 (user is stuck, no path forward);
 *                    a device cookie that shows the hint only on browsers that
 *                    used Google before (breaks on a new device). Revisit the
 *                    cookie if the app holds higher-value data or credential
 *                    stuffing shows in the logs. Enumeration is bounded by the
 *                    per-IP login throttle. Any new endpoint on this surface
 *                    must make the same explicit decision.
 */
export type LoginResult =
  | { kind: 'ok'; user: User }
  | { kind: 'invalid'; attemptsLeft?: number }
  | { kind: 'locked'; lockedUntil: Date }
  | { kind: 'use_google' };

/**
 * Per-account login lockout parameters (Decision §4). 5 failures →
 * 120 s lock. After the lock window the counter is back at 0 so the
 * user gets a fresh 5-strike budget.
 */
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCK_DURATION_MS = 120 * 1000;

/**
 * Pre-baked bcrypt hash used to equalise login wall-clock between the
 * "user exists" branch (real bcrypt compare, ~250ms at BCRYPT_COST 12)
 * and the "user not found / locked" branches (would otherwise return
 * before any bcrypt cost). Without this pad, an attacker timing
 * `/auth/login` against random emails can split "exists, not locked"
 * (slow) from "doesn't exist OR locked" (fast). This closes the
 * cross-phase review #5 timing side-channel.
 *
 * Generated once at module load via `bcrypt.hashSync` so the format
 * is guaranteed canonical (a hand-built hash string might be
 * format-fragile against future bcrypt library version tightening,
 * silently re-opening the side-channel). The plaintext is irrelevant
 * — we never check the result, only that the BCRYPT_COST work happens
 * on every `bcrypt.compare`.
 *
 * Migration residual: a user whose stored hash is still cost 10
 * (minted before the cost-12 bump, not yet upgraded by rehash-on-login) compares faster
 * (~60ms) than this cost-12 pad, so "exists with a stale hash" is
 * transiently distinguishable from "doesn't exist". Accepted: the
 * population converges to cost 12 on each user's next successful
 * login, and the pad must match the terminal state, not the shrinking
 * legacy one.
 */
const TIMING_PAD_HASH = bcrypt.hashSync(
  'timing-pad-never-compared',
  BCRYPT_COST,
);

/**
 * Pseudo-userId used when the orchestrator runs `trustedDevices.validate`
 * for an email that resolves to no user. The all-zero UUID can never be
 * a real `TrustedDevice.userId` (every real one comes from `@default(uuid())`),
 * so the userId-match step always fails and validate returns null. The
 * point is keeping the call's wall-clock identical to the user-exists
 * branch (see emailStatus() for the threat model).
 */
const TRUSTED_DEVICE_NO_USER_SENTINEL = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private prisma: PrismaService,
    private captcha: CaptchaService,
    private googleAuth: GoogleAuthService,
    private trustedDevices: TrustedDeviceService,
    private emailOtp: EmailOtpService,
    private mail: MailService,
  ) {}

  /**
   * Build the response for GET /auth/profile, including the list of linked
   * external identities and whether a local password is set.
   */
  async getProfile(user: User): Promise<ProfileResponseDto> {
    const identities = await this.prisma.userIdentity.findMany({
      where: { userId: user.id },
      select: { provider: true, email: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      hasPassword: user.password !== null,
      linkedProviders: identities.map((i) => ({
        provider: i.provider,
        email: i.email,
        linkedAt: i.createdAt,
      })),
    };
  }

  /**
   * Credentials check with per-account lockout. The state machine:
   *
   *   - Unknown email → `invalid` (no attemptsLeft — we don't know
   *     which account to attribute the failure to).
   *   - Google-only user → `use_google` (existing behaviour; the
   *     lockout doesn't apply to a user who has no local password).
   *   - User locked (lockedUntil > now) → `locked` with the timestamp.
   *     bcrypt is NOT run — saves CPU and removes a side-channel.
   *   - Correct password → reset `failedLoginAttempts` and clear
   *     `lockedUntil` if either was set (a no-op DB write is fine
   *     here, but the conditional saves the round-trip on the
   *     common case). Returns `ok`.
   *   - Wrong password, attempts now ≥ MAX → set `lockedUntil` AND
   *     reset counter to 0 (so the post-lock window starts fresh).
   *     Returns `locked`.
   *   - Wrong password, attempts < MAX → increment, return `invalid`
   *     with `attemptsLeft`.
   *
   * The counter increment + lock-set are non-atomic with the bcrypt
   * compare. Under concurrent failed attempts the counter can clamp
   * (both racers read N, both write N+1 → user gets effectively one
   * extra attempt before the lock kicks in). Acceptable trade-off:
   * the lock branch uses `>=` so all racers correctly trigger it once
   * they cross the threshold, and the attack budget is bounded by
   * the per-IP throttle on the controller anyway.
   */
  async validateUser(email: string, password: string): Promise<LoginResult> {
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      // Timing-pad: equalise wall-clock with the wrong-password branch
      // (which does a real bcrypt compare). Without this, an attacker
      // can split "user exists" (~250ms) from "user doesn't exist"
      // (~1ms) by request timing. Discard the result — we never want
      // the dummy hash to authenticate anyone.
      await bcrypt.compare(password, TIMING_PAD_HASH);
      return { kind: 'invalid' };
    }
    if (user.password === null) {
      return { kind: 'use_google' };
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      // Same pad on the locked branch — without this the lock-window
      // 401s come back instantly, signalling existence-plus-locked
      // versus existence-plus-correct-password.
      await bcrypt.compare(password, TIMING_PAD_HASH);
      return { kind: 'locked', lockedUntil: user.lockedUntil };
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (isPasswordValid) {
      const data: Prisma.UserUpdateManyMutationInput = {};
      // Reset failure state only when something was set — the common
      // case (zero failures, no lock) needs no DB write.
      if (user.failedLoginAttempts > 0 || user.lockedUntil) {
        data.failedLoginAttempts = 0;
        data.lockedUntil = null;
      }
      // Rehash-on-login: transparently upgrade hashes minted
      // before the BCRYPT_COST bump (cost 10) using the just-verified
      // plaintext. Deliberately does NOT bump passwordChangedAt — the
      // secret is unchanged, and bumping the watermark would invalidate
      // every session of a user who merely logged in (JwtStrategy
      // rejects tokens whose iat predates it).
      if (bcrypt.getRounds(user.password) < BCRYPT_COST) {
        data.password = await bcrypt.hash(password, BCRYPT_COST);
      }
      if (Object.keys(data).length > 0) {
        // Guarded write, not a blind update: two bcrypt ops (~500ms)
        // sit between the findByEmail read and this write, so a
        // concurrent password change/reset can commit inside the
        // window — a blind update would then clobber the NEW hash
        // with a re-hash of the OLD plaintext, silently reverting the
        // change while its passwordChangedAt bump survives. Matching
        // on the exact hash we verified turns that race into a 0-row
        // no-op. Losing the lockout-state reset alongside is benign —
        // the next successful login redoes it.
        await this.prisma.user.updateMany({
          where: { id: user.id, password: user.password },
          data,
        });
      }
      return { kind: 'ok', user };
    }

    const newAttempts = user.failedLoginAttempts + 1;
    if (newAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
      const lockedUntil = new Date(now.getTime() + LOGIN_LOCK_DURATION_MS);
      await this.prisma.user.update({
        where: { id: user.id },
        // Reset to 0 — after the lock window the user gets a fresh
        // 5-strike budget rather than instantly re-locking on the
        // first further failure.
        data: { failedLoginAttempts: 0, lockedUntil },
      });
      // Operator-visible signal: a lockout event almost always means
      // either a forgotten password or a brute-force probe. Either way
      // we want it greppable in logs alongside the password-reset
      // issuance audit trail.
      this.logger.warn(
        `Account locked after ${MAX_FAILED_LOGIN_ATTEMPTS} failed login attempts: userId=${user.id} lockedUntil=${lockedUntil.toISOString()}`,
      );
      return { kind: 'locked', lockedUntil };
    }
    // Clear a stale (already-elapsed) `lockedUntil` while we're writing.
    // Leaving it set is functionally harmless (the gate at line 149
    // re-checks `> now`) but the row carries dead state until the next
    // success/lock — cheap to clean up here.
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: newAttempts,
        ...(user.lockedUntil !== null ? { lockedUntil: null } : {}),
      },
    });
    return {
      kind: 'invalid',
      attemptsLeft: MAX_FAILED_LOGIN_ATTEMPTS - newAttempts,
    };
  }

  /**
   * Per-device logout. **Does NOT revoke the trusted-device row** —
   * industry-norm behaviour (Google, Microsoft, Apple, GitHub): logout
   * clears the session but keeps the device trusted across sign-in /
   * sign-out cycles. The next sign-in on this same browser goes
   * straight to the password screen (no OTP re-verification).
   *
   * The session JWT itself is NOT invalidated by this method either.
   * The SPA deletes its localStorage copy. The contract is:
   *   - This endpoint: end the current session UI-side, leave device
   *     trust intact.
   *   - `/auth/sign-out-other-sessions`: revoke EVERY trusted device
   *     plus bump the JWT watermark. The "I lost my laptop" flow.
   *   - Password reset / change-password: revoke EVERY trusted device.
   *
   * Logged at info-level for an audit trail. No-op otherwise.
   */
  logout(userId: string): Promise<void> {
    this.logger.log(
      `Logout for userId=${userId} — trusted device left intact (industry-norm).`,
    );
    return Promise.resolve();
  }

  /**
   * Sign in via Google. The Google ID-token verification (already done
   * by `GoogleAuthService.signInOrSignUp` before this method is called)
   * IS the proof of email control, so there's no device-trust gate
   * here — `signIn` rejects untrusted devices, but Google sign-in is
   * itself a trusted channel. Always mints a fresh trusted-device row
   * so the user walks away with 90d-fresh cookie trust, same as the
   * password and signup paths.
   *
   * Per-account login lockout (Phase 9) does NOT apply here either:
   * a Google ID token is server-verified and can't be brute-forced.
   * `User.failedLoginAttempts` for Google-only accounts stays at 0
   * forever, which is harmless — the federated-only branch in
   * `validateUser` already returns `use_google` before touching it.
   */
  async loginViaGoogle(input: {
    user: User;
    /** Incoming `r_tj_td` cookie, if any — its row is revoked once replaced. */
    cookie?: string | null;
    userAgent?: string | null;
  }): Promise<{
    auth: AuthResponseDto;
    trustedDeviceCookie: string;
  }> {
    const trustedDeviceCookie = await this.trustedDevices.mint(
      input.user.id,
      input.userAgent ?? null,
    );
    // Same replaced-row hygiene as `signIn` — see `revokeReplacedDevice`.
    await this.revokeReplacedDevice(input.cookie, input.user.id);
    return {
      auth: this.buildAuthResponse(input.user, this.signToken(input.user)),
      trustedDeviceCookie,
    };
  }

  /**
   * Complete a sign-in once `validateUser` has returned `ok` and the
   * caller has resolved the user. Enforces the device-trust gate
   * (Decision §3): a successful credentials check is not enough to
   * mint a session on an untrusted device — the caller MUST present
   * EITHER a valid trusted-device cookie OR a `loginToken` from
   * `/auth/email-otp/verify` (audience `onboarding:login-step-up`,
   * `sub` matching this user).
   *
   * Without one of those proofs, throws `NEW_DEVICE_OTP_REQUIRED` so
   * the SPA can route back to the OTP screen. The frontend must
   * therefore never call `/auth/login` for an untrusted device
   * without first obtaining a `loginToken` — `/auth/email-status`
   * preserves this invariant by always routing untrusted devices
   * through OTP, even when the user knows their password.
   *
   * On success: always mints a FRESH trusted-device row (the
   * controller writes it on the response as `r_tj_td`) so the
   * browser carries a 90-day-fresh cookie regardless of whether
   * the prior one was about to expire. Signs a session JWT. Returns
   * both — caller wires them onto the HTTP response.
   */
  async signIn(input: {
    user: User;
    loginToken: string | null | undefined;
    cookie: string | null | undefined;
    userAgent?: string | null;
  }): Promise<{
    auth: AuthResponseDto;
    trustedDeviceCookie: string;
  }> {
    const { user, loginToken, cookie, userAgent } = input;

    let trusted = false;

    // Path A: trusted-device cookie validates against this user.
    if (cookie) {
      const device = await this.trustedDevices.validate(cookie, user.id);
      if (device) trusted = true;
    }

    // Path B: short-lived loginToken from /auth/email-otp/verify.
    // Verified separately from cookie because either alone is
    // sufficient — we don't short-circuit when one fails.
    if (!trusted && loginToken) {
      try {
        const payload = this.jwtService.verify<{
          sub?: string;
          email?: string;
        }>(loginToken, {
          audience: ONBOARDING_AUDIENCE_LOGIN_STEP_UP,
        });
        // BOTH `sub` AND `email` must match this user. Without the
        // email check, defense-in-depth gap (symmetric to the
        // signup-gate at `signup` which already checks email
        // against the token claim). The `sub` check is the primary
        // gate; the email match is the belt-and-braces against any
        // future code path that resolves the user differently
        // (admin user-merge, sub re-assignment, etc.).
        if (
          payload.sub === user.id &&
          payload.email === user.email.toLowerCase()
        ) {
          trusted = true;
        }
      } catch {
        // Invalid / expired / wrong audience → not trusted; fall
        // through. The catch-all is fine because validateUser has
        // already proven the password; the loginToken is only the
        // device-trust gate.
      }
    }

    if (!trusted) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'Email-OTP verification required to sign in from this device',
        code: 'NEW_DEVICE_OTP_REQUIRED',
      });
    }

    // Mint a fresh trusted-device row even if the user came in with
    // a still-valid cookie — keeps each successful sign-in stamped
    // with a fresh 90d TTL on both halves (cookie + DB row).
    const trustedDeviceCookie = await this.trustedDevices.mint(
      user.id,
      userAgent ?? null,
    );
    // The controller overwrites the browser cookie with the fresh value, so
    // the row behind the incoming cookie can never validate again — revoke it
    // now instead of letting it linger for its remaining TTL.
    await this.revokeReplacedDevice(cookie, user.id);
    return {
      auth: this.buildAuthResponse(user, this.signToken(user)),
      trustedDeviceCookie,
    };
  }

  /**
   * Best-effort revoke of the trusted-device row a login just replaced.
   *
   * Every successful login mints a fresh row and overwrites the browser's
   * `r_tj_td` cookie, so the row behind the incoming cookie is permanently
   * orphaned — no browser holds its raw token any more. Revoking it keeps the
   * per-user row count flat (~one live row per browser) instead of one per
   * login; `AuthCleanupService` then deletes revoked rows after 7 days.
   *
   * Deliberately NOT a userAgent-based de-dup: modern UA strings are frozen,
   * so two different machines running the same browser/OS share one UA — a
   * UA match would revoke a *different* device's live trust and force it back
   * through email OTP. Only the exact replaced row is safe to kill.
   *
   * `revokeByCookie` is userId-guarded, so on a shared browser a cookie
   * belonging to a different account no-ops here (that orphan ages out via
   * the daily cleanup instead — we cannot revoke rows across accounts on the
   * strength of an id prefix alone, the cookie's token hash is not verified
   * on this path).
   *
   * Fire-and-tolerate: the login already succeeded and the fresh cookie is
   * already minted, so a transient DB failure here must not surface as a
   * login error. Accepted residual: if the HTTP response is lost after this
   * commit, the browser keeps the now-revoked old cookie and the user gets
   * one extra OTP challenge on the next visit — rare and benign.
   */
  private async revokeReplacedDevice(
    cookie: string | null | undefined,
    userId: string,
  ): Promise<void> {
    if (!cookie) return;
    try {
      await this.trustedDevices.revokeByCookie(cookie, userId);
    } catch (err) {
      this.logger.warn(
        `Failed to revoke replaced trusted-device row for userId=${userId}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Bump the user's `sessionsRevokedAt` watermark — JwtStrategy will reject
   * every JWT issued before that moment on its next use — and immediately
   * issue a fresh JWT for the acting session so it stays signed in.
   * Additionally revokes every trusted-device row for the user (the
   * persistent 90-day device trust would otherwise survive this "I lost
   * control" remediation flow — see cross-phase review #1).
   *
   * **UX consequence:** the calling browser's own `r_tj_td` cookie now
   * points to a revoked row. The browser stays signed in via the fresh
   * JWT in the response, but the NEXT `/auth/email-status` call (on
   * page reload after JWT expiry, or in a new tab) will route through
   * OTP because the trusted-device fast-path no longer validates. The
   * SPA should surface this in the confirmation copy — e.g. "You've
   * been signed out everywhere. You'll be prompted for a one-time code
   * the next time you sign in on this browser." Without that copy
   * users will be surprised by the OTP challenge.
   *
   * Sensitive-action gate: requires EITHER the user's current password
   * OR a freshly-verified Google ID token (for federated-only users
   * who have no local password). Mirrors the changePassword pattern in
   * password-reset.service.ts. Without a sensitive-action gate, an
   * attacker holding only a stolen JWT could lock out the real user
   * AND rotate to a strictly newer token.
   *
   * Clock-drift safety: `now` is sampled ONCE and used for both the DB write
   * and the JWT's `iat` claim. Without this, `jwtService.sign` would sample
   * `Date.now()` independently — and any backward wall-clock step between
   * the two reads (NTP correction, VM pause) could push the fresh token's
   * `iat` below the watermark, locking the caller out of their own session.
   */
  async signOutOtherSessions(
    userId: string,
    currentPassword: string | undefined,
    idToken: string | undefined,
    requesterIp?: string,
  ): Promise<AuthResponseDto> {
    const existing = await this.usersService.findById(userId);

    if (existing.password === null) {
      // Federated-only user — password gate is impossible to satisfy.
      // Accept a fresh Google ID token instead (verified against the
      // user's linked identity). Without this branch a Google-only
      // user with a hijacked Google account would have no panic
      // button at all.
      if (!idToken) {
        throw new BadRequestException(
          'Google ID token is required for federated-only accounts',
        );
      }
      await this.googleAuth.verifyAndMatchLinkedUser(userId, idToken);
    } else {
      if (!currentPassword) {
        throw new UnauthorizedException('Current password is required');
      }
      const ok = await bcrypt.compare(currentPassword, existing.password);
      if (!ok) {
        throw new UnauthorizedException('Current password is incorrect');
      }
    }

    const now = new Date();
    const user = await this.usersService.revokeOtherSessions(userId, now);

    // Revoke trusted-device trust alongside the JWT watermark bump.
    // Fire-and-forget: a transient DB failure on the revoke
    // shouldn't block the user's session-revocation from succeeding;
    // the watermark bump above is the primary remediation.
    void this.trustedDevices.revokeAllForUser(userId).catch((err: Error) => {
      // ERROR severity — matches the audit-grade logging in
      // PasswordResetService. A surviving TrustedDevice row defeats
      // the watermark bump above; ops alerting should fire so an
      // operator can manually clean up.
      this.logger.error(
        `[audit:trusted-device-revoke-failed] userId=${userId} flow=sign-out-other-sessions: ${err.message}`,
      );
    });

    const iatSec = Math.floor(now.getTime() / 1000);
    const token = this.signToken(user, { iatSec });

    this.logger.log(
      `Other sessions revoked for userId=${userId} from ip=${requesterIp ?? 'unknown'}`,
    );

    return this.buildAuthResponse(user, token);
  }

  /**
   * Onboarding-flow orchestrator. Decides whether a returning device with
   * a still-valid trusted-device cookie can go straight to the password
   * screen, or whether the user has to prove email control via an OTP.
   *
   * The constant-time / generic-fallback design is the actual
   * anti-enumeration defence; this method's response shape and timing
   * MUST be identical whether the email exists or not. See
   * DECISIONS.md ADR-34.
   *
   * Routing:
   *   1. Verify Turnstile token (dev: TURNSTILE_SECRET unset → always ok).
   *   2. Look up the user (always — same DB hit in both branches).
   *   3. If captcha ok AND a trusted-device cookie was supplied AND the
   *      matched user has a local password AND the cookie validates
   *      against that user → return `{ path: 'password' }`.
   *   4. Otherwise → return `{ path: 'otp' }`. If captcha ok AND the
   *      user exists, fire-and-forget an OTP send so a real user actually
   *      receives the code; unknown / bot branches return without
   *      enqueuing anything. The `void` detaches the send promise from
   *      the response cycle — render + dispatch happen after the
   *      response is flushed, so the wall-clock cost of the send doesn't
   *      leak email-existence.
   */
  async emailStatus(input: {
    email: string;
    captchaToken: string | null | undefined;
    cookie: string | null | undefined;
    remoteIp: string | undefined;
  }): Promise<EmailStatusResponseDto> {
    const emailLowercase = input.email.trim().toLowerCase();
    this.logger.log(
      `[email-status] email=${emailLowercase} captcha-present=${!!input.captchaToken} cookie-present=${!!input.cookie}`,
    );

    // 1. CAPTCHA. Run first so a bot flood doesn't get a free user
    // lookup. The early-return on failure is safe for anti-enumeration:
    // both branches return `{ path: 'otp' }` so an attacker who passes
    // CAPTCHA never observes the cheap-vs-expensive divergence (their
    // requests always take the expensive branch). An attacker who fails
    // CAPTCHA sees a fast response either way — no email-existence
    // signal in the difference because the lookup is skipped uniformly.
    const captcha = await this.captcha.verify(
      input.captchaToken ?? undefined,
      input.remoteIp,
    );
    if (!captcha.ok) {
      // Logged at warn so operators can spot misconfigured frontends
      // (e.g. VITE_TURNSTILE_SITE_KEY unset while backend has
      // TURNSTILE_SECRET set) — the response is constant-time to
      // attackers either way, this log is only visible to operators.
      this.logger.warn(
        `[email-status] CAPTCHA rejected token for ${emailLowercase} — no OTP dispatched. Check VITE_TURNSTILE_SITE_KEY / TURNSTILE_SECRET parity.`,
      );
      return { path: 'otp' };
    }

    // 2. User lookup. Always runs from here so the response wall-clock
    // doesn't depend on whether the email exists.
    const user = await this.prisma.user.findUnique({
      where: { email: emailLowercase },
      include: { settings: { select: { preferredLanguage: true } } },
    });

    // 3. Trusted-device gate. Critical: validate ALWAYS runs when a
    // cookie is supplied, regardless of user existence. Without this
    // unconditional execution the response would be measurably slower
    // for known emails (validate has cost) than for unknown emails
    // (validate skipped) — a side-channel reveal of email existence.
    // The validate function does an indexed `findUnique` by the
    // cookie's deviceId; that same DB work happens whether or not the
    // submitted email maps to a real user. The success-write path
    // (sha256 + lastUsedAt slide) ONLY runs on a true hit, and a true
    // hit IS the explicit `path: 'password'` response — so the extra
    // cost on the success branch reveals nothing beyond what the
    // response already says.
    //
    // The sentinel UUID is passed when no user exists so validate's
    // userId-match check fails uniformly. It's never persisted or
    // exfiltrated — just keeps the timing branch out of the trace.
    let trusted: TrustedDevice | null = null;
    if (input.cookie) {
      trusted = await this.trustedDevices.validate(
        input.cookie,
        user?.id ?? TRUSTED_DEVICE_NO_USER_SENTINEL,
      );
      // Granular log: tells the operator which gate failed when the
      // user is expecting the password fast path but gets OTP instead.
      // Three failure modes: cookie sent but invalid (wrong device id,
      // expired, revoked, OR user-id mismatch — usually the case when a
      // different email is typed on the same browser); cookie valid but
      // user has no local password (Google-only account); or user
      // doesn't exist at all (treated as no-fast-path).
      if (!user) {
        this.logger.log(
          `[email-status] cookie present but no User row for ${emailLowercase} — falling through to OTP`,
        );
      } else if (!trusted) {
        this.logger.log(
          `[email-status] cookie present but validate() rejected (wrong device, expired, revoked, or userId mismatch) for ${emailLowercase} — falling through to OTP`,
        );
      } else if (!user.password) {
        this.logger.log(
          `[email-status] cookie + user OK but no local password (Google-only account) for ${emailLowercase} — falling through to OTP`,
        );
      }
    }
    if (trusted && user?.password) {
      this.logger.log(
        `[email-status] trusted-device fast path for ${emailLowercase}`,
      );
      return { path: 'password' };
    }

    // 4. OTP path. Fire-and-forget for ANY email — known or unknown.
    //
    // Earlier design gated this on `if (user)` for anti-enumeration:
    // attacker probing random emails can't tell if they're registered.
    // BUT that gate is over-correction — it makes signup impossible
    // (new users can never receive a code), and the actual anti-
    // enumeration defences (identical response body, constant-time
    // response, identical UI copy) hold regardless of whether we send.
    // An attacker probing unknown emails STILL can't tell registration
    // state because they don't own the probed inbox and never see the
    // OTP. Same threat model as Google / Auth0 / Microsoft signup.
    //
    // Email-bombing risk on unknown addresses is mitigated by: CAPTCHA
    // gate above, per-email 30s resend cooldown inside
    // EmailOtpService.start(), and the per-IP throttle on the endpoint.
    //
    // `void` detaches the send chain so OTP DB write + email dispatch
    // happens after the response is flushed. `dispatchOtpSend` catches
    // its own errors so the discarded promise never produces an
    // unhandled rejection. Locale defaults to 'en' for unknown emails
    // via `resolveLocale(undefined)`.
    const locale = resolveLocale(user?.settings?.preferredLanguage);
    this.logger.log(
      `[email-status] dispatching OTP to ${emailLowercase} (user-exists=${!!user}, locale=${locale})`,
    );
    void this.dispatchOtpSend(emailLowercase, locale);

    return { path: 'otp' };
  }

  /**
   * Fire-and-forget OTP issuance. Called from BOTH `emailStatus` (first
   * email submission on the onboarding card) AND `resendEmailOtp`
   * (resend button click). Wrapped in a separate method so the
   * try/catch lives in one place and a future refactor can swap the
   * dispatch transport without touching either orchestrator.
   *
   * EmailOtpService.start() returns `cooldown` / `locked` when no new
   * code should be sent (within 30s of last send, or row is locked after
   * 5 wrong attempts). In those cases we deliberately do nothing — the
   * earlier code is still valid (cooldown) or the user is rate-limited
   * (locked); either way no email goes out, mirroring the design's
   * "we sent a 6-digit code to {email}" UI that doesn't promise a new
   * send every time.
   */
  private async dispatchOtpSend(
    emailLowercase: string,
    locale: Locale,
  ): Promise<void> {
    try {
      const result = await this.emailOtp.start(emailLowercase);
      if (result.status !== 'sent') {
        this.logger.log(
          `[dispatch-otp] ${emailLowercase} — start() returned ${result.status}, skipping mail send`,
        );
        return;
      }
      this.logger.log(
        `[dispatch-otp] ${emailLowercase} — start() returned sent, handing off to MailService`,
      );
      // sendEmailOtp already has its own try/catch — this await doesn't
      // re-introduce a rejection path. The TTL minutes value is sourced
      // from EmailOtpService's exported constant so the user-visible
      // "expires in N minutes" copy stays in sync with the actual TTL.
      await this.mail.sendEmailOtp({
        to: emailLowercase,
        locale,
        code: result.code,
        ttlMinutes: OTP_TTL_MINUTES,
      });
    } catch (err) {
      this.logger.error(
        `dispatchOtpSend failed for ${emailLowercase}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Resend the OTP code for an email. Same anti-enumeration shape as
   * `emailStatus`: CAPTCHA → user lookup → fire-and-forget send if the
   * user exists. Returns void (controller maps to 204) so the response
   * body shape is identical regardless of email existence, cooldown
   * state, or row-lock state. The 30s resend cooldown is enforced
   * inside `EmailOtpService.start()` — if it's still active, the
   * dispatched send is silently a no-op. The 60s lock-after-5-fails is
   * likewise enforced inside start(); a locked row means no new send,
   * also silently.
   *
   * The frontend manages its OWN client-side 30s cooldown timer to
   * disable the resend button; the server doesn't echo cooldown state
   * back because doing so only on known emails would leak existence.
   */
  async resendEmailOtp(input: {
    email: string;
    captchaToken: string | null | undefined;
    remoteIp: string | undefined;
  }): Promise<void> {
    const emailLowercase = input.email.trim().toLowerCase();

    const captcha = await this.captcha.verify(
      input.captchaToken ?? undefined,
      input.remoteIp,
    );
    if (!captcha.ok) {
      return;
    }

    // Same prisma-direct lookup as emailStatus — we need `settings.preferredLanguage`
    // for the mail-locale, which `usersService.findByEmail` doesn't include.
    // The lookup runs regardless of resend success so wall-clock parity
    // with emailStatus is preserved (no side-channel reveal of email
    // existence).
    const user = await this.prisma.user.findUnique({
      where: { email: emailLowercase },
      include: { settings: { select: { preferredLanguage: true } } },
    });

    // Dispatch for ANY email — known or unknown. See `emailStatus` for
    // the anti-enumeration rationale; same applies here. Resend during
    // an in-flight signup is the most common reason to hit this endpoint
    // for an unknown email.
    const locale = resolveLocale(user?.settings?.preferredLanguage);
    void this.dispatchOtpSend(emailLowercase, locale);
  }

  /**
   * Consume a 6-digit OTP and, on success, mint the short-lived JWT the
   * frontend hands to the next step of the onboarding flow:
   *
   *   - User row exists  → `kind: 'login'`, `loginToken` — Phase 9's
   *     `/auth/login` accepts it as proof of email control for sign-in
   *     from an untrusted device.
   *   - User row absent  → `kind: 'signup'`, `signupToken` — Phase 8's
   *     `/auth/signup` accepts it as proof the new-account email was
   *     verified.
   *
   * Failure modes (mapped from EmailOtpService.VerifyResult.reason to
   * the wire-format `code` documented on the controller):
   *
   *   - `INVALID` / `NOT_FOUND` → `INVALID_OTP`. Both collapse into the
   *     same code so the client can't distinguish "you typed wrong" from
   *     "no code was ever issued" — preserves the constant-time
   *     anti-enumeration property `/auth/email-status` set up.
   *   - `EXPIRED`               → `OTP_EXPIRED`.
   *   - `LOCKED`                → `OTP_LOCKED`.
   *
   * `attemptsLeft` and `lockedUntil` are surfaced verbatim from the
   * verify result so the UI can render the design's "n attempts
   * remaining" / lock-countdown banners.
   */
  async verifyEmailOtp(input: {
    email: string;
    code: string;
  }): Promise<EmailOtpVerifyResponseDto> {
    // DTO already trims+lowercases; defensive normalisation here covers
    // direct service callers (specs, future internal callers).
    const emailLowercase = input.email.trim().toLowerCase();
    const verifyResult = await this.emailOtp.verify(emailLowercase, input.code);

    if (!verifyResult.ok) {
      const code =
        verifyResult.reason === 'EXPIRED'
          ? 'OTP_EXPIRED'
          : verifyResult.reason === 'LOCKED'
            ? 'OTP_LOCKED'
            : 'INVALID_OTP';
      // EmailOtpService routes the 5th wrong attempt directly to LOCKED
      // (not INVALID with attemptsLeft: 0), so `attemptsLeft` here is
      // always either undefined (on NOT_FOUND — collapsed into
      // INVALID_OTP to avoid leaking "no OTP session for this email")
      // or ≥ 1 (on INVALID). Don't fabricate a 0 here either — that
      // would re-introduce the enumeration signal NOT_FOUND was
      // collapsed to hide.
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'OTP verification failed',
        code,
        attemptsLeft: verifyResult.attemptsLeft,
        lockedUntil: verifyResult.lockedUntil?.toISOString(),
      });
    }

    // OTP proved control of `emailLowercase`. Branch on user existence
    // to mint the appropriate audience-scoped token. Note: both branches
    // pay roughly the same cost (one findByEmail + one JWT sign), but
    // anti-enumeration is no longer a concern here — the user has
    // already proved email control, so revealing existence is fine.
    const user = await this.usersService.findByEmail(emailLowercase);
    if (user) {
      const loginToken = this.jwtService.sign(
        { sub: user.id, email: emailLowercase },
        {
          audience: ONBOARDING_AUDIENCE_LOGIN_STEP_UP,
          expiresIn: ONBOARDING_TOKEN_EXPIRES_IN,
        },
      );
      return { kind: 'login', loginToken };
    }

    const signupToken = this.jwtService.sign(
      { email: emailLowercase },
      {
        audience: ONBOARDING_AUDIENCE_SIGNUP,
        expiresIn: ONBOARDING_TOKEN_EXPIRES_IN,
      },
    );
    return { kind: 'signup', signupToken };
  }

  /**
   * Create a new account using a `signupToken` from /auth/email-otp/verify
   * as proof of email control. The token's `email` claim MUST match the
   * body's email so a user who proved control of `a@x.com` can't pivot to
   * signing up `b@y.com` with the same token.
   *
   * On success the caller is immediately signed in — we mint a trusted-
   * device cookie AND a session JWT in the same response, so the
   * frontend can stash the JWT in localStorage and the browser carries
   * the cookie for future onboarding fast-paths.
   *
   * The returned `trustedDeviceCookie` is the raw cookie VALUE. The
   * controller is responsible for writing it via
   * `reply.setCookie(TRUSTED_DEVICE_COOKIE, value, { httpOnly: true,
   * secure, sameSite: 'lax', signed: false, ... })`. The signing contract
   * is documented on `TrustedDeviceService.mint`.
   */
  async signup(input: {
    email: string;
    password: string;
    signupToken: string;
    /** Browser tz captured at sign-up; seeds UserSettings.timezone (canonicalised
     * in UsersService.create, UTC fallback). */
    timezone?: string;
    userAgent?: string | null;
  }): Promise<{
    auth: AuthResponseDto;
    trustedDeviceCookie: string;
  }> {
    const emailLowercase = input.email.trim().toLowerCase();

    // 1. Verify the signup token. `@nestjs/jwt`'s verify with `audience`
    // option enforces `aud === ONBOARDING_AUDIENCE_SIGNUP` and the
    // module-level secret. Throws on bad signature / expired / wrong
    // audience — all surfaced as a single INVALID_SIGNUP_TOKEN so we
    // don't leak which check failed.
    let payload: { email?: string };
    try {
      payload = this.jwtService.verify<{ email?: string }>(input.signupToken, {
        audience: ONBOARDING_AUDIENCE_SIGNUP,
      });
    } catch {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'Signup token invalid or expired',
        code: 'INVALID_SIGNUP_TOKEN',
      });
    }

    // 2. Email-match gate. Without this, a token earned by proving
    // control of one inbox could be redirected to sign up under a
    // different email. The token already has aud-scoping; the email
    // check is the second factor that ties the token to a specific
    // identity claim.
    //
    // Anti-enumeration note: the distinct SIGNUP_TOKEN_EMAIL_MISMATCH
    // code (vs. INVALID_SIGNUP_TOKEN) is intentional and safe HERE
    // even though Phase 6's verify endpoint collapses INVALID/NOT_FOUND.
    // The precondition for reaching this gate is a *valid* signupToken,
    // which means the caller already passed OTP for some email — they
    // are no longer anonymous w.r.t. that email. Distinguishing
    // bad-token from email-mismatch leaks no new existence signal.
    if (payload.email !== emailLowercase) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'Signup token email mismatch',
        code: 'SIGNUP_TOKEN_EMAIL_MISMATCH',
      });
    }

    // 3. Create the account. UsersService.create wraps everything
    // (User + UserSettings + Portfolio + Balance seed) in one
    // $transaction and throws ConflictException if the email is
    // already taken. We deliberately surface that 409 verbatim — a
    // race between two open onboarding flows shouldn't silently
    // upgrade to sign-in.
    const user = await this.usersService.create({
      email: emailLowercase,
      password: input.password,
      timezone: input.timezone,
    });

    // 4. Mint the trusted-device cookie + session JWT. Both are
    // bound to the freshly-created user. The cookie value is returned
    // to the controller (which writes it on the response); the JWT
    // goes inside AuthResponseDto.
    const trustedDeviceCookie = await this.trustedDevices.mint(
      user.id,
      input.userAgent ?? null,
    );
    const accessToken = this.signToken(user);

    return {
      auth: this.buildAuthResponse(user, accessToken),
      trustedDeviceCookie,
    };
  }

  /**
   * Sliding session: swap a still-valid session JWT for a fresh one.
   *
   * The web app calls this about once a day while the user is active, so an
   * active user is never signed out, and a user who stays away longer than
   * `JWT_EXPIRATION` (default 30d) must sign in again. See ADR-34 amendment.
   *
   * `currentToken` must be the bearer token that JwtAuthGuard has ALREADY
   * verified on this request (so decoding it here is safe). The guard also
   * rejected it if it was expired, an onboarding token, or revoked.
   *
   * No password gate, unlike signOutOtherSessions: the new token gives
   * nothing the old one did not, except more time. It keeps the old
   * token's session start (`auth_time`), and the revoke check compares
   * against that. So a refresh can never move a session past a revoke,
   * even when the two requests race.
   */
  refreshSession(user: User, currentToken: string): AuthResponseDto {
    const payload = this.jwtService.decode<JwtPayload | null>(currentToken);
    const startedAtSec = payload ? sessionStartedAtSec(payload) : undefined;
    if (startedAtSec === undefined) {
      // Every session token carries `iat`. Without a session start the
      // new token would look like a brand-new session and escape every
      // earlier revoke, so refuse instead of guessing.
      throw new UnauthorizedException();
    }
    return this.buildAuthResponse(
      user,
      this.signToken(user, { authTimeSec: startedAtSec }),
    );
  }

  /**
   * Sign a JWT for the given user.
   *
   * - `iatSec` pins the issued-at claim to a specific second. Required by
   *   signOutOtherSessions so the new token's iat is deterministically
   *   aligned with the watermark we just wrote (independent of wall-clock
   *   drift). Omit it for normal login: the jsonwebtoken library will set
   *   iat from current time.
   * - `authTimeSec` carries the session start over from a token being
   *   refreshed (see refreshSession). Omit it for a new session, which then
   *   starts at `iat`.
   */
  private signToken(
    user: User,
    opts: { iatSec?: number; authTimeSec?: number } = {},
  ): string {
    const payload: Record<string, unknown> = {
      email: user.email,
      sub: user.id,
    };
    if (opts.iatSec !== undefined) payload.iat = opts.iatSec;
    if (opts.authTimeSec !== undefined) payload.auth_time = opts.authTimeSec;
    return this.jwtService.sign(payload);
  }

  private buildAuthResponse(user: User, accessToken: string): AuthResponseDto {
    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }
}
