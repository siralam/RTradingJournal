import { Injectable, Logger } from '@nestjs/common';
import { randomBytes, createHash, timingSafeEqual } from 'crypto';
import type { TrustedDevice } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Cookie name. Exported so the auth controller (mint on login, read on
 * email-status, clear on revoke) can reuse it without each call site
 * duplicating the string.
 */
export const TRUSTED_DEVICE_COOKIE = 'r_tj_td';

/**
 * Build the `reply.setCookie` options for the trusted-device cookie.
 * Shared so every mint-side call site (Phase 8 signup, Phase 9 login,
 * Phase 10 Google) uses identical attributes — drift across these would
 * make some sessions silently un-readable by the email-status reader.
 *
 *   - HttpOnly: JavaScript on the page can't read or set this cookie,
 *     so an XSS bug can't steal the trust marker.
 *   - Secure: HTTPS-only in production. Relaxed in dev so localhost
 *     (http://localhost:5173) works without certificates.
 *   - SameSite=Lax: sent on top-level navigations and same-site
 *     requests; not sent on cross-site iframe/fetch. Per the design,
 *     the onboarding flow is same-site so this is sufficient.
 *   - Path=/: usable by every auth endpoint.
 *   - Max-Age = 90 days: matches the sliding TTL in the DB row. The
 *     server slides the row on each successful validate; the browser
 *     refreshes the cookie's expiry when we re-emit it. If the user
 *     stays signed in continuously the cookie stays alive indefinitely
 *     (each visit bumps both halves of the TTL).
 *   - signed: false — see `mint`'s docblock for the load-bearing
 *     reason (the value contains a `.` separator that the cookie
 *     signature would mangle).
 */
export const trustedDeviceCookieOptions = (
  isProd: boolean,
): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
  signed: false;
} => ({
  httpOnly: true,
  secure: isProd,
  sameSite: 'lax',
  path: '/',
  // Max-Age is documented in RFC 6265 as seconds; @fastify/cookie writes
  // the value verbatim into the `Max-Age=` attribute. 90 days expressed
  // as seconds matches the 90-day sliding TTL on the DB row.
  maxAge: 90 * 24 * 60 * 60,
  signed: false,
});

// 32 bytes of CSPRNG entropy is well past the brute-force horizon; SHA-256 of
// it gives a 64-char hex hash. We pair it with the `TrustedDevice.id` (UUID)
// in the cookie so validation can do an indexed lookup before any hashing.
const TOKEN_BYTES = 32;
const DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
// `.` is safe as a separator because `TrustedDevice.id` is a UUID (no dots)
// and `rawToken` is base64url (no dots either). If the id strategy ever
// changes (e.g. cuid()), revisit this — `indexOf('.')` would still find the
// first separator but a non-UUID id containing a dot would parse wrong.
const COOKIE_SEPARATOR = '.';

/**
 * Manages the trusted-device cookie used by the onboarding fast-path.
 *
 * Cookie value format: `<TrustedDevice.id>.<rawToken>`. The id half is the
 * indexed DB lookup; the raw token is hashed and constant-time-compared
 * against the stored `tokenHash`. The validation flow additionally requires
 * the row's `userId` to match the user that the submitted email resolves to —
 * so typing a different email on the same browser cannot fast-path into a
 * different account.
 *
 * Sliding TTL: every successful validation extends `expiresAt` 90 days from
 * "now" and refreshes `lastUsedAt`. A device a user signs in from regularly
 * stays trusted indefinitely; one that goes dormant gets re-challenged via
 * email OTP after 90 days of no use.
 *
 * See ONBOARDING_REVAMP_PROGRESS.md for the full design and rationale.
 */
@Injectable()
export class TrustedDeviceService {
  private readonly logger = new Logger(TrustedDeviceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issue a new trusted-device row for `userId` and return the cookie value
   * the controller should set on the response. Callers must hand the
   * returned string to `reply.setCookie(TRUSTED_DEVICE_COOKIE, value, …)`
   * themselves — keeping the cookie wire format in the controller keeps
   * this service framework-agnostic and easy to unit-test.
   *
   * **Signing contract** (load-bearing — read before wiring Phase 9/10):
   * the cookie MUST be set with `signed: false` (the default). The raw
   * token is 32 bytes of CSPRNG SHA-256-hashed in DB, so signing adds no
   * security AND would prepend a signature with its own `.` separator
   * that breaks `validate()`'s `<deviceId>.<rawToken>` parser. The
   * controller reading side uses `req.cookies[TRUSTED_DEVICE_COOKIE]`
   * directly — NOT `req.unsignCookie(...)`.
   */
  async mint(userId: string, userAgent?: string | null): Promise<string> {
    const rawToken = randomBytes(TOKEN_BYTES).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + DEVICE_TTL_MS);

    const device = await this.prisma.trustedDevice.create({
      data: {
        userId,
        tokenHash,
        userAgent: userAgent ?? null,
        lastUsedAt: now,
        expiresAt,
      },
    });

    return `${device.id}${COOKIE_SEPARATOR}${rawToken}`;
  }

  /**
   * Validate a cookie value against a specific user. On success returns the
   * row AFTER the sliding-TTL update — i.e. with `lastUsedAt` set to now and
   * `expiresAt` set to now + 90d. On every failure mode (malformed cookie,
   * unknown id, revoked, expired, userId mismatch, hash mismatch) returns
   * `null`. Failures are not thrown because "this cookie isn't valid" is
   * normal control flow on the /auth/email-status orchestrator path, not an
   * exceptional condition.
   *
   * Implementation note: the lookup + sliding update are two round-trips
   * rather than one atomic statement. The hash comparison must run in
   * application code (constant-time `timingSafeEqual`) so we can't push all
   * gating predicates into a single `updateMany` where-clause without losing
   * timing safety. The remaining race — two concurrent validations of the
   * same cookie — produces identical writes, so the trade-off is benign.
   *
   * Important: when `device.userId !== userId` we DO NOT delete the row.
   * The cookie may be a legitimate trust for a different account on a
   * shared browser; deleting it would silently log that user out on their
   * next visit.
   */
  async validate(
    cookieValue: string | undefined | null,
    userId: string,
  ): Promise<TrustedDevice | null> {
    if (!cookieValue) return null;
    const sepIndex = cookieValue.indexOf(COOKIE_SEPARATOR);
    if (sepIndex <= 0 || sepIndex === cookieValue.length - 1) return null;
    const deviceId = cookieValue.slice(0, sepIndex);
    const rawToken = cookieValue.slice(sepIndex + 1);

    const device = await this.prisma.trustedDevice.findUnique({
      where: { id: deviceId },
    });
    if (!device) return null;
    if (device.revokedAt !== null) return null;
    if (device.expiresAt.getTime() <= Date.now()) return null;
    if (device.userId !== userId) return null;
    if (!this.tokensMatch(rawToken, device.tokenHash)) return null;

    // Cookie is valid — slide the TTL. The slide is a maintenance
    // operation, not a security gate, so we tolerate transient DB
    // failures here: log and return the row as-is (without the slide
    // applied) rather than killing the user's request with a 500. The
    // user's session continues; the next successful validation re-
    // attempts the slide. Without this, a transient DB hiccup during
    // the slide would force a legitimate trusted-device user back
    // through email OTP — exactly the case the fast-path is meant to
    // avoid.
    const now = new Date();
    const newExpiresAt = new Date(now.getTime() + DEVICE_TTL_MS);
    try {
      return await this.prisma.trustedDevice.update({
        where: { id: device.id },
        data: { lastUsedAt: now, expiresAt: newExpiresAt },
      });
    } catch (err) {
      this.logger.warn(
        `TrustedDevice slide-update failed for device=${device.id}: ${(err as Error).message} — returning row without slide applied`,
      );
      return device;
    }
  }

  /**
   * Mark a single device as revoked. Used by the future settings UI; not
   * called by any onboarding endpoint yet but exposed so test scaffolding
   * and admin scripts have a sanctioned API.
   */
  async revoke(deviceId: string): Promise<void> {
    await this.prisma.trustedDevice.updateMany({
      where: { id: deviceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Revoke every active trusted-device row for a user. Used by the
   * "I lost control of my account" remediation flows: password reset,
   * change-password, sign-out-other-sessions. Without this, a stolen
   * browser keeps its `r_tj_td` cookie + the underlying DB row alive
   * for the full 90-day TTL — defeating the JWT-revocation watermarks
   * those flows bump.
   */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.trustedDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Revoke the trusted-device row that matches `cookieValue` IF AND ONLY
   * IF it belongs to `userId`. Used by `/auth/logout`: the caller's JWT
   * proves user identity, the cookie supplies the device id. Mismatched
   * cookie / unknown row / wrong user → no-op (returns silently) — we
   * never want logout to fail in a way the SPA needs to handle.
   *
   * Returns `true` if a row was actually revoked, `false` otherwise.
   * Callers don't currently branch on the result; exposed for tests +
   * future audit logging.
   */
  async revokeByCookie(
    cookieValue: string | undefined | null,
    userId: string,
  ): Promise<boolean> {
    if (!cookieValue) return false;
    const sepIndex = cookieValue.indexOf(COOKIE_SEPARATOR);
    if (sepIndex <= 0 || sepIndex === cookieValue.length - 1) return false;
    const deviceId = cookieValue.slice(0, sepIndex);

    const result = await this.prisma.trustedDevice.updateMany({
      where: { id: deviceId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count > 0;
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  /**
   * Constant-time hash comparison. We hash both sides to fixed-length hex
   * before comparing so length is always equal — timingSafeEqual throws on
   * a length mismatch otherwise.
   */
  private tokensMatch(rawToken: string, expectedHash: string): boolean {
    const computed = this.hashToken(rawToken);
    if (computed.length !== expectedHash.length) return false;
    return timingSafeEqual(Buffer.from(computed), Buffer.from(expectedHash));
  }
}
