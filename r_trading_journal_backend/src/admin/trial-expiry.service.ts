import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { TRIAL_DURATION_DAYS, TRIAL_ROLE_NAME } from './role-defs';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Auto-expires the `trial` role (ADR-44 trial addendum). This is the SOLE actor
 * on trial end: the trial grant carries no `UserRole.expiresAt` (the resolver
 * would drop its $1 cap the instant it passed, re-introducing a capped gap),
 * so the trial keeps applying until this sweep removes it. For each trial past
 * its window it removes the role + deletes the user's current-month AI-usage
 * ledger row in ONE per-user transaction, so the user steps from $1 to a fresh
 * $0.20 with no capped window.
 *
 * Scope of "atomic": the per-user transaction is all-or-nothing for the
 * role-delete + ledger-delete pair; it does NOT serialize against a concurrent
 * in-flight AI call metering the SAME tick. A call that finishes right around
 * the sweep can leave a few cents of residual spend (its INSERT re-creates the
 * row after the delete) or, less likely, have its cost wiped by the delete —
 * both benign and self-correcting, the same accepted soft-cap-overshoot class
 * (ADR-44). The 03:30 UTC timing minimises, not eliminates, the collision.
 */
@Injectable()
export class TrialExpiryService {
  private readonly logger = new Logger(TrialExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiUsage: AiUsageService,
  ) {}

  // Daily at 03:30 UTC (staggered from the import-cleanup sweep at 03:15).
  @Cron('30 3 * * *', { timeZone: 'UTC' })
  async expireTrials(): Promise<void> {
    await this.sweep();
  }

  /**
   * Find trial assignments older than `TRIAL_DURATION_DAYS` (end computed from
   * `UserRole.createdAt`) and remove + reset each. Idempotent — it deletes what
   * it processes, so a re-run / concurrent run is harmless; catch-up-safe — a
   * missed day's trials are still found next run. Returns the count processed.
   * `now` is injectable so tests trip the window without manipulating the clock.
   */
  async sweep(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - TRIAL_DURATION_DAYS * DAY_MS);
    // Bounded in practice: `@@index([roleId])` on UserRole narrows to trial rows,
    // and trial rows are short-lived (this sweep deletes them at ~14 days), so the
    // live set is ~the last 14 days of signups, not cumulative. A
    // `(roleId, createdAt)` composite index is a future tweak only if daily
    // signups ever dwarf the ~100k-user target — deferred (scalability convention,
    // avoids a migration).
    const expired = await this.prisma.userRole.findMany({
      where: { role: { name: TRIAL_ROLE_NAME }, createdAt: { lte: cutoff } },
      select: { id: true, userId: true },
    });
    if (expired.length === 0) return 0;

    const periodMonth = this.aiUsage.periodMonth(now);
    let processed = 0;
    for (const row of expired) {
      try {
        await this.prisma.$transaction([
          // deleteMany (not delete) → no P2025 if a concurrent run beat us to it.
          this.prisma.userRole.deleteMany({ where: { id: row.id } }),
          // Zero the current-month spend so the post-trial $0.20 floor is fresh.
          this.prisma.aiUsageLedger.deleteMany({
            where: { userId: row.userId, periodMonth },
          }),
        ]);
        processed += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Failed to expire trial for user ${row.userId}: ${message}`,
        );
      }
    }
    this.logger.log(
      `Trial expiry sweep: processed ${processed}/${expired.length} expired trial(s)`,
    );
    return processed;
  }
}
