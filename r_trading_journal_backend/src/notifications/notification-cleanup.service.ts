import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

// How long a notification stays after it stops being interesting. A year is
// far past the point where an in-app message has any value (the bell shows the
// latest 50 and there is no history view), and it is long enough that a user
// who checks in twice a year still sees what they missed.
const READ_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Daily purge of notifications that nobody will ever read again.
 *
 * Two populations, both dead by definition:
 * - **read** rows older than the retention window — the user has seen them and
 *   the popup only ever shows the latest 50, so an old read row is invisible
 *   storage;
 * - **soft-deleted** rows older than the same window — `deletedAt` already
 *   means "gone" to every read path.
 *
 * An **unread** row is never deleted, whatever its age. That is deliberate: a
 * user who has not opened the bell for two years should still find out that
 * their import finished. The consequence, stated plainly rather than implied:
 * this bounds the read tail, it does not bound the table. A user who never
 * opens the bell keeps every notification ever created for them. That is the
 * correct trade at this scale (convention 11) — a per-user cap would silently
 * drop messages the user has not seen, which is the one thing worth avoiding.
 *
 * Hard-delete is correct here — the documented internal-cleanup exception to
 * the soft-delete policy (convention 13). A notification is a rendered message,
 * not user content: nothing references it, and it cannot be restored into
 * anything meaningful. Same precedent as `ImportCleanupService` and
 * `AuthCleanupService`.
 *
 * No index is added for this predicate. The table's only index is
 * `(userId, createdAt desc)`, whose leading column this sweep does not
 * constrain, so the purge is a sequential scan — once a day, over a table with
 * a handful of rows per user. Same reasoning as `AuthCleanupService`'s
 * unindexed `revokedAt` arm: at the ~100k-user target this is far cheaper than
 * a migration plus index maintenance on every notification write.
 */
@Injectable()
export class NotificationCleanupService {
  private readonly logger = new Logger(NotificationCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Daily at 04:15 UTC — after the other daily sweeps (import 03:15, trial
  // 03:30, auth 03:45) and clear of the host's 03:17 backup cron, so the
  // pg_dump is never competing with a table scan on a 1-vCPU box.
  @Cron('15 4 * * *', { timeZone: 'UTC' })
  async purgeOldNotifications(): Promise<void> {
    await this.sweep();
  }

  /**
   * Delete notifications that stopped mattering longer ago than the retention
   * window. Idempotent and catch-up-safe: both arms are pure "older than
   * cutoff" comparisons, so a missed or repeated run changes nothing. `now` is
   * injectable so tests can pin the clock.
   */
  async sweep(now: Date = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - READ_RETENTION_MS);

    const result = await this.prisma.notification.deleteMany({
      where: {
        OR: [
          // Read long ago. `createdAt` is the age measure because there is no
          // "read at" timestamp; it is the conservative choice, since a row can
          // only be read after it was created.
          { isRead: true, createdAt: { lt: cutoff } },
          // Soft-deleted long ago. Prisma `lt` never matches `null`, so a live
          // row can never fall into this arm.
          { deletedAt: { lt: cutoff } },
        ],
      },
    });

    if (result.count > 0) {
      this.logger.log(`Purged ${result.count} old notification(s)`);
    }
  }
}
