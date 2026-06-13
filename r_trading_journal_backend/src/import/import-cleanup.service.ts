import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ImportSessionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Garbage-collects expired, uncommitted import sessions (IMPORT_DESIGN.md §9).
 * Hard-delete is the documented internal-cleanup exception to the soft-delete
 * policy (convention 13) — these are workflow state, not user content. Only
 * AWAITING_CONFIRMATION / DISCARDED sessions past their TTL are removed;
 * COMMITTED / FAILED are kept for audit, and COMMITTING is never touched (a
 * commit may be in flight).
 */
@Injectable()
export class ImportCleanupService {
  private readonly logger = new Logger(ImportCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Daily at 03:15 UTC — off the hourly recurring-entry crons.
  @Cron('15 3 * * *', { timeZone: 'UTC' })
  async sweepExpiredSessions(): Promise<void> {
    const result = await this.prisma.importSession.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
        status: {
          in: [
            ImportSessionStatus.AWAITING_CONFIRMATION,
            ImportSessionStatus.DISCARDED,
          ],
        },
      },
    });
    if (result.count > 0) {
      this.logger.log(`Swept ${result.count} expired import session(s)`);
    }
  }
}
