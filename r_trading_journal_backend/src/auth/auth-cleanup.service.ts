import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

// Grace windows between "row can no longer authenticate anything" and "row is
// physically deleted". They exist purely so an operator investigating an auth
// incident still finds the recent rows; nothing reads a row past its expiry
// (every validator checks `expiresAt` / `usedAt` / `consumedAt` / `revokedAt`
// first), so the exact values are not security-sensitive.
const TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days past expiry
const DEVICE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days past expiry/revoke

/**
 * Daily purge of the three auth tables that otherwise never shrink:
 * `PasswordResetToken` and `EmailVerificationCode` rows are only ever flagged
 * (`usedAt` / `consumedAt`), and every successful login mints a fresh
 * `TrustedDevice` row (≈365 rows/user/year at daily logins) whose 90-day TTL
 * slides only while that exact cookie keeps validating.
 *
 * Hard-delete is correct here — the documented internal-cleanup exception to
 * the soft-delete policy (convention 13): these are auth workflow state, not
 * user content. Same precedent as `ImportCleanupService`. All three tables
 * already carry `@@index([expiresAt])` (their schema comments anticipated a
 * periodic purge). The device sweep's `revokedAt` arm is deliberately
 * unindexed: the replaced-row revoke in `AuthService` plus this purge keep
 * the table near steady-state (~one live row per browser + a 7-day tail), so
 * a once-daily sequential scan is negligible at the ~100k-user target and not
 * worth a migration + per-write index maintenance (convention 11).
 */
@Injectable()
export class AuthCleanupService {
  private readonly logger = new Logger(AuthCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Daily at 03:45 UTC — staggered off the other daily sweeps (import cleanup
  // 03:15, trial expiry 03:30) and the hourly on-the-hour generators.
  @Cron('45 3 * * *', { timeZone: 'UTC' })
  async purgeExpiredAuthRows(): Promise<void> {
    await this.sweep();
  }

  /**
   * Delete auth rows that stopped being able to authenticate anything longer
   * ago than the retention window. Idempotent and catch-up-safe: predicates
   * are pure "older than cutoff" comparisons, so a missed or repeated run
   * changes nothing. `now` is injectable so tests can pin the clock.
   */
  async sweep(now: Date = new Date()): Promise<void> {
    const tokenCutoff = new Date(now.getTime() - TOKEN_RETENTION_MS);
    const deviceCutoff = new Date(now.getTime() - DEVICE_RETENTION_MS);

    // Expiry alone covers used/consumed rows too: `usedAt` / `consumedAt` can
    // only be set while the row is still live, so every flagged row also passes
    // its (short) `expiresAt` well before the 30-day retention cutoff.
    const resetTokens = await this.prisma.passwordResetToken.deleteMany({
      where: { expiresAt: { lt: tokenCutoff } },
    });
    const otpCodes = await this.prisma.emailVerificationCode.deleteMany({
      where: { expiresAt: { lt: tokenCutoff } },
    });

    // A device row is dead once expired OR revoked; either timestamp older
    // than the retention window qualifies. Prisma `lt` never matches `null`,
    // so active (un-revoked, un-expired) rows fail both arms.
    const devices = await this.prisma.trustedDevice.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: deviceCutoff } },
          { revokedAt: { lt: deviceCutoff } },
        ],
      },
    });

    const total = resetTokens.count + otpCodes.count + devices.count;
    if (total > 0) {
      this.logger.log(
        `Purged expired auth rows: ${resetTokens.count} password-reset token(s), ` +
          `${otpCodes.count} email-OTP code(s), ${devices.count} trusted device(s)`,
      );
    }
  }
}
