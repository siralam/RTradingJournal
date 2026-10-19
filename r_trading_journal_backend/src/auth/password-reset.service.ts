import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes, createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { GoogleAuthService } from './google-auth.service';
import { TrustedDeviceService } from './trusted-device/trusted-device.service';
import { resolveLocale } from '../mail/templates/locale';
import { BCRYPT_COST } from './bcrypt.constants';

const TOKEN_BYTES = 32;
const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

/**
 * At most one reset email per account per this long. A request inside the
 * window is skipped SILENTLY (same 204 as always): the cooldown only exists
 * for registered accounts, so any visible difference would tell a caller the
 * account exists (ADR-34). The earlier link keeps working.
 */
export const RESET_REQUEST_COOLDOWN_MS = 60 * 1000;

/**
 * The error for "the new password is the same as the current one", shared by
 * reset-password and change-password so both send the same shape. `code`
 * lets the web app show its own translated message instead of this text.
 */
function passwordReuseError(): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: 'New password must be different from current password',
    code: 'PASSWORD_REUSE',
  });
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly googleAuth: GoogleAuthService,
    private readonly trustedDevices: TrustedDeviceService,
  ) {}

  /**
   * Issue a password-reset token for the given email. Always succeeds from the
   * caller's perspective (no enumeration leak); only logs/emails the token when
   * a matching user exists, and not again within `RESET_REQUEST_COOLDOWN_MS`
   * of the last one. `requesterIp` is recorded for audit only.
   */
  async requestReset(email: string, requesterIp?: string): Promise<void> {
    // Defense-in-depth: `User.email` is stored lowercase (DB CHECK
    // constraint), so trim+lowercase the lookup key even though the
    // ForgotPasswordDto @Transform already normalizes it.
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { settings: { select: { preferredLanguage: true } } },
    });
    if (!user) {
      // Intentional no-op: do not reveal whether the email is registered.
      this.logger.log(
        `Password reset requested for unknown email from ip=${requesterIp ?? 'unknown'}`,
      );
      return;
    }

    const rawToken = randomBytes(TOKEN_BYTES).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    // One transaction for: the cooldown check, invalidating prior
    // outstanding tokens, and issuing the new one. That avoids the
    // partial-failure window (process dies between the writes → user has no
    // usable token).
    //
    // The user's row is locked first, so two requests for the same account
    // run one after the other. `FOR NO KEY UPDATE` is enough for that (it
    // conflicts with itself) and, unlike `FOR UPDATE`, it does not block
    // inserts into tables that point at this user (TrustedDevice, ...). Without the lock, two requests
    // sent at the same moment (e.g. from many IPs, which the per-IP throttle
    // does not stop) could both pass the cooldown check and both send an
    // email; with it, the second one waits, then sees the first one's token
    // and skips. The same lock stops two requests from each leaving the
    // other's token alive. Sibling-invalidation in resetPassword is the
    // final safety net.
    const now = new Date();
    let issued: boolean;
    try {
      issued = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${user.id} FOR NO KEY UPDATE`;

        // Any token made inside the window counts, used or not: an email
        // was still sent for it. `createdAt` is written from the same app
        // clock below, so the two sides of this check use one clock.
        const recent = await tx.passwordResetToken.findFirst({
          where: {
            userId: user.id,
            createdAt: {
              gt: new Date(now.getTime() - RESET_REQUEST_COOLDOWN_MS),
            },
          },
          select: { id: true },
        });
        if (recent) return false;

        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash, expiresAt, createdAt: now },
        });
        return true;
      });
    } catch (err) {
      // P2028 = Prisma's transaction error: the transaction timed out
      // (e.g. many requests for this account waiting on the lock), or it
      // could not even start in time because the connection pool was busy.
      // Only a registered account ever opens this transaction, so letting
      // it become a 500 would tell the caller the account exists (ADR-34).
      // So it is answered like a skip. The cost: in this case NO email may
      // go out at all; the user can ask again. The log says so for ops.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2028'
      ) {
        this.logger.warn(
          `Password reset NOT sent (transaction error P2028: lock wait or busy connection pool) for userId=${user.id} from ip=${requesterIp ?? 'unknown'}`,
        );
        return;
      }
      throw err;
    }

    if (!issued) {
      // Never log the email here — userId + ip, like the other lines.
      this.logger.log(
        `Password reset skipped (cooldown) for userId=${user.id} from ip=${requesterIp ?? 'unknown'}`,
      );
      return;
    }

    const baseUrl = (this.config.get<string>('WEB_BASE_URL') ?? '').replace(
      /\/$/,
      '',
    );
    const resetUrl = baseUrl
      ? `${baseUrl}/reset-password?token=${rawToken}`
      : `(set WEB_BASE_URL) token=${rawToken}`;

    const ttlMinutes = Math.round(TOKEN_TTL_MS / 60_000);
    const locale = resolveLocale(user.settings?.preferredLanguage);

    // Fire-and-forget: do NOT await mail dispatch. Awaiting it would make
    // the known-vs-unknown email branches differ by Resend's network
    // round-trip (~200ms+), an easily-measurable anti-enumeration leak.
    // The MailService helper synchronously renders the template before the
    // dispatch — that's microsecond-scale and not measurable, but worth
    // noting if a future helper change adds an awaited DB lookup before
    // dispatch. The helper catches both render and dispatch errors
    // internally and logs them, so dropping the promise is safe.
    // We still log the issuance synchronously below for audit.
    void this.mail.sendPasswordResetEmail({
      to: email,
      locale,
      recipientName: user.name,
      resetUrl,
      ttlMinutes,
    });

    this.logger.log(
      `Password reset token issued for userId=${user.id} from ip=${requesterIp ?? 'unknown'}`,
    );
  }

  /**
   * Consume a token + set a new password. Atomically:
   *   - locates the token by sha256 hash (constant-time compare)
   *   - rejects if missing, used, or expired
   *   - rejects if new password equals the current one
   *   - hashes the new password and updates the user
   *   - bumps passwordChangedAt so all existing JWTs become invalid
   *   - marks the token used and invalidates all other outstanding tokens
   */
  async resetPassword(
    rawToken: string,
    newPassword: string,
    requesterIp?: string,
  ): Promise<void> {
    const tokenHash = this.hashToken(rawToken);

    const userId = await this.prisma.$transaction(async (tx) => {
      // Lookup is by unique index on the sha256(token) — Postgres index probes
      // are constant-ish time regardless of value, so a timing-safe compare
      // here adds no protection beyond what the index lookup itself provides.
      // The raw token never leaves this process; only its hash hits the DB.
      const record = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
      });

      if (!record || record.usedAt || record.expiresAt <= new Date()) {
        throw new UnauthorizedException('Invalid or expired reset token');
      }

      const user = await tx.user.findUnique({ where: { id: record.userId } });
      if (!user) {
        // Token referenced a now-deleted user; treat as invalid.
        throw new UnauthorizedException('Invalid or expired reset token');
      }

      // Reject reuse of the current password. Same check as change-password so
      // both code paths enforce the same policy. Skipped when the user has no
      // existing password (federated-only account setting one for the first
      // time via the reset flow).
      if (user.password !== null) {
        const reuse = await bcrypt.compare(newPassword, user.password);
        if (reuse) {
          throw passwordReuseError();
        }
      }

      const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_COST);

      await tx.user.update({
        where: { id: record.userId },
        data: { password: hashedPassword, passwordChangedAt: new Date() },
      });

      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });

      // Invalidate any sibling outstanding tokens so a leaked older link
      // cannot be reused after the password has changed.
      await tx.passwordResetToken.updateMany({
        where: {
          userId: record.userId,
          id: { not: record.id },
          usedAt: null,
        },
        data: { usedAt: new Date() },
      });

      return record.userId;
    });

    // Critical (cross-phase review #1): the persistent trusted-device
    // cookies are a 90-day device trust that survives every session-
    // revocation watermark we bump above. After a password reset (the
    // canonical "I lost control of my account" flow) every trusted
    // browser must lose its trust. Without this, the stolen browser
    // retains its r_tj_td cookie and gets the password-screen fast
    // path on next visit. Fire-and-forget — a transient DB failure
    // here shouldn't block the password update from succeeding (the
    // user can re-trigger reset).
    void this.trustedDevices.revokeAllForUser(userId).catch((err: Error) => {
      // ERROR severity (not warn): this is the canonical "I lost
      // control of my account" remediation. A surviving trusted-
      // device row defeats every other watermark the flow bumps —
      // ops alerting should fire on this so an operator can manually
      // run `UPDATE "TrustedDevice" SET "revokedAt"=NOW() WHERE
      // "userId"=...`. Tag `[audit:trusted-device-revoke-failed]`
      // is greppable in log aggregators.
      this.logger.error(
        `[audit:trusted-device-revoke-failed] userId=${userId} flow=password-reset: ${err.message}`,
      );
    });

    this.logger.log(
      `Password reset completed for userId=${userId} from ip=${requesterIp ?? 'unknown'}`,
    );
  }

  /**
   * Authenticated password change. Verifies current password and updates to the
   * new one. Bumps passwordChangedAt so all existing JWTs (including the one
   * used for this request) stop working. Also invalidates any outstanding reset
   * tokens so unused links issued before the change become inert.
   */
  async changePassword(
    userId: string,
    currentPassword: string | undefined,
    newPassword: string,
    idToken: string | undefined,
    requesterIp?: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // `existingPassword` is the local typescript narrowing handle — assigning
    // it lets the else-branch use a string-typed value instead of fighting
    // TS through a derived `isInitialSet` boolean.
    const existingPassword: string | null = user.password;
    const isInitialSet = existingPassword === null;
    if (existingPassword === null) {
      // Setting the initial password (e.g. Google sign-up).
      //
      // Sensitive-action step-up: a JWT alone is too weak a credential for
      // this action. If stolen, it would let an attacker convert it into a
      // permanent email+password credential that survives even after the
      // legit user signs out of Google everywhere. Require a fresh Google
      // ID token that the backend re-verifies against the user's linked
      // identity. See DECISIONS.md ADR-33 (change-password step-up) for the
      // rationale.
      if (!idToken) {
        throw new BadRequestException(
          'Google ID token is required to set the initial password',
        );
      }
      await this.googleAuth.verifyAndMatchLinkedUser(userId, idToken);

      // Skip the current-password verify (impossible to satisfy) and the
      // reuse check (no prior password to compare against). We also do NOT
      // bump passwordChangedAt below — bumping it would invalidate the JWT
      // used for THIS request (because JwtStrategy.validate rejects tokens
      // whose iat predates passwordChangedAt). Bumping is the correct
      // behaviour for a *change* (it kills siblings of the password-tied
      // session), but for an *initial* set there is no password-tied
      // session yet — the caller is authenticated via Google, those
      // sessions are not affected, and we want the calling session to
      // stay alive.
    } else {
      if (!currentPassword) {
        throw new UnauthorizedException('Current password is required');
      }
      const ok = await bcrypt.compare(currentPassword, existingPassword);
      if (!ok) {
        throw new UnauthorizedException('Current password is incorrect');
      }

      // Compare against the stored hash, not the raw `currentPassword` input.
      // Symmetric with resetPassword so both code paths enforce reuse the same
      // way and stay correct if validateUser ever changes shape.
      const reuse = await bcrypt.compare(newPassword, existingPassword);
      if (reuse) {
        throw passwordReuseError();
      }
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_COST);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: isInitialSet
          ? { password: hashedPassword }
          : { password: hashedPassword, passwordChangedAt: new Date() },
      });

      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
      });
    });

    // Revoke trusted devices on password CHANGE — see resetPassword
    // for the rationale. Skipped on initial-set: there are no
    // pre-existing trusted-device rows to revoke (the user just
    // signed up via Google moments ago in the same session), AND
    // we don't bump passwordChangedAt on initial-set, so any
    // ambient trust state isn't dangerous yet.
    if (!isInitialSet) {
      void this.trustedDevices.revokeAllForUser(userId).catch((err: Error) => {
        // ERROR severity — see the matching audit tag rationale in
        // resetPassword above. Same security property: a surviving
        // trust marker defeats the watermark bump.
        this.logger.error(
          `[audit:trusted-device-revoke-failed] userId=${userId} flow=change-password: ${err.message}`,
        );
      });
    }

    this.logger.log(
      `Password ${isInitialSet ? 'initially set' : 'changed'} for userId=${userId} from ip=${requesterIp ?? 'unknown'}`,
    );
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
