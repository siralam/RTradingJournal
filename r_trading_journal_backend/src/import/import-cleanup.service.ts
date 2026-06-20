import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ImportSessionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ImportCommitFailure,
  ImportValidationFailure,
} from './import.constants';

/**
 * Import-session housekeeping (IMPORT_DESIGN.md §9):
 *
 * - **Boot sweep** (on startup): the async validate / commit workers run only
 *   in-process, so after a restart any VALIDATING / COMMITTING session is
 *   orphaned (its worker is gone). Flip them to a terminal failed state so they
 *   are never stuck forever — VALIDATING → VALIDATION_FAILED (RETRYABLE), its
 *   stored CSV dropped; COMMITTING → FAILED (the commit transaction rolled back
 *   on process death, so no data was written). Both are sticky-until-discarded.
 * - **Daily GC**: hard-delete expired uncommitted sessions. Hard-delete is the
 *   documented internal-cleanup exception to the soft-delete policy (convention
 *   13) — these are workflow state, not user content. COMMITTED / FAILED are
 *   kept for audit; COMMITTING is never touched (a commit may be in flight).
 */
@Injectable()
export class ImportCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ImportCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Reconcile sessions orphaned by a process restart. Safe to run at bootstrap:
   * workers only start via a request, so nothing is in flight yet. */
  async onApplicationBootstrap(): Promise<void> {
    const interruptedValidating = await this.prisma.importSession.updateMany({
      where: { status: ImportSessionStatus.VALIDATING },
      data: {
        status: ImportSessionStatus.VALIDATION_FAILED,
        failureReason: ImportValidationFailure.VALIDATION_INTERRUPTED,
      },
    });
    if (interruptedValidating.count > 0) {
      this.logger.warn(
        `Boot sweep: flipped ${interruptedValidating.count} interrupted VALIDATING session(s) to VALIDATION_FAILED`,
      );
    }

    // A stored CSV is only needed while its session is VALIDATING. After the
    // flip above none are, so any remaining upload is orphaned — drop them so a
    // crashed validation never leaks a multi-MB row.
    await this.prisma.importSessionUpload.deleteMany({
      where: { session: { status: { not: ImportSessionStatus.VALIDATING } } },
    });

    const interruptedCommitting = await this.prisma.importSession.updateMany({
      where: { status: ImportSessionStatus.COMMITTING },
      data: {
        status: ImportSessionStatus.FAILED,
        failureReason: ImportCommitFailure.COMMIT_INTERRUPTED,
      },
    });
    if (interruptedCommitting.count > 0) {
      this.logger.warn(
        `Boot sweep: flipped ${interruptedCommitting.count} interrupted COMMITTING session(s) to FAILED`,
      );
    }

    // AI extraction turn (AI_EXTRACTING) orphaned by the restart — its in-process
    // worker is gone. Revert to a resting state so the session is usable again
    // (the user re-sends). If a prior preview exists on the session (`totalRows`
    // set by an earlier successful extraction — a refine was in flight) keep it by
    // reverting to AWAITING_CONFIRMATION; otherwise (first turn, no preview yet)
    // back to AI_CHATTING. The dangling in-flight user message is harmless — the
    // user just sends again. Order matters: flip the with-preview ones first, then
    // the remaining (no-preview) ones still in AI_EXTRACTING.
    const recoveredRefine = await this.prisma.importSession.updateMany({
      where: {
        status: ImportSessionStatus.AI_EXTRACTING,
        totalRows: { not: null },
      },
      data: { status: ImportSessionStatus.AWAITING_CONFIRMATION },
    });
    const recoveredFirst = await this.prisma.importSession.updateMany({
      where: { status: ImportSessionStatus.AI_EXTRACTING },
      data: { status: ImportSessionStatus.AI_CHATTING },
    });
    const recoveredExtracting = recoveredRefine.count + recoveredFirst.count;
    if (recoveredExtracting > 0) {
      this.logger.warn(
        `Boot sweep: reverted ${recoveredExtracting} interrupted AI_EXTRACTING session(s) to a resting state`,
      );
    }
  }

  // Daily at 03:15 UTC — off the hourly recurring-entry crons.
  @Cron('15 3 * * *', { timeZone: 'UTC' })
  async sweepExpiredSessions(): Promise<void> {
    const result = await this.prisma.importSession.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
        status: {
          // Any uncommitted session past its 7-day TTL. VALIDATING / COMMITTING
          // are included as a backstop: their work is bounded far below the TTL
          // (validation ≤ VALIDATION_MAX_WAIT_MS = 24h, a commit tx ≤ 120s), so
          // an expired one is definitively orphaned (a worker whose promise was
          // lost without a restart to trigger the boot sweep) — GC it so it
          // stops occupying the single-WIP slot. COMMITTED is kept for audit;
          // FAILED is kept too (sticky-until-discarded by design — the user
          // clears it from the failed screen). AI_CHATTING (an abandoned AI chat
          // never discarded) MUST be here too — it is non-terminal, so leaving it
          // out would let an expired chat occupy the single-WIP slot forever
          // (409 on every future import) and leak its stored file text.
          // AI_EXTRACTING (an extraction turn whose worker promise was lost without
          // a restart) MUST be here for the same reason — non-terminal, would
          // otherwise jam the slot and leak the stored file text.
          in: [
            ImportSessionStatus.VALIDATING,
            ImportSessionStatus.AWAITING_CONFIRMATION,
            ImportSessionStatus.VALIDATION_FAILED,
            ImportSessionStatus.COMMITTING,
            ImportSessionStatus.DISCARDED,
            ImportSessionStatus.AI_CHATTING,
            ImportSessionStatus.AI_EXTRACTING,
          ],
        },
      },
    });
    if (result.count > 0) {
      this.logger.log(`Swept ${result.count} expired import session(s)`);
    }
  }
}
