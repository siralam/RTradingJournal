import { randomUUID } from 'crypto';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from './entitlements.service';

/** Machine error code surfaced when a user has hit their monthly AI spend cap.
 * The frontend matches on this to disable the AI input + show a clear message. */
export const AI_USAGE_CAP_ERROR_CODE = 'AI_USAGE_CAP_REACHED';

/** The 429 thrown when the AI monthly cost cap is reached (single source of the
 * code so the LLM path and the AI-import entry surface the exact same error). */
export function aiUsageCapReachedException(): HttpException {
  return new HttpException(
    { errorCode: AI_USAGE_CAP_ERROR_CODE },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Per-user monthly AI USD metering + the cap gate (DECISIONS.md ADR-44).
 *
 * `AiUsageLedger` accumulates real spend per UTC calendar month. The cap is a
 * SOFT ceiling: `hasReachedCap` blocks the NEXT call once already-accrued spend
 * has met the cap, but a single in-flight call may overshoot slightly because
 * cost is only known after the provider responds — accepted trade-off.
 */
@Injectable()
export class AiUsageService {
  private readonly logger = new Logger(AiUsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** UTC "YYYY-MM" bucket for the given instant (defaults to now). */
  periodMonth(now: Date = new Date()): string {
    return now.toISOString().slice(0, 7);
  }

  async getCurrentMonthSpendUsd(userId: string): Promise<Prisma.Decimal> {
    const row = await this.prisma.aiUsageLedger.findUnique({
      where: {
        userId_periodMonth: { userId, periodMonth: this.periodMonth() },
      },
      select: { costUsd: true },
    });
    return row ? row.costUsd : new Prisma.Decimal(0);
  }

  /**
   * True when the user has already met (or exceeded) their monthly AI cap and
   * must not start another call. Drives both the pre-call gate and the
   * `reachedAiUsageCap` flag on the user response.
   */
  async hasReachedCap(userId: string): Promise<boolean> {
    const [cap, spent] = await Promise.all([
      this.entitlements.getAiMonthlyCapUsd(userId),
      this.getCurrentMonthSpendUsd(userId),
    ]);
    return spent.greaterThanOrEqualTo(cap);
  }

  /** Throw the 429 cap error if the user has already reached their monthly cap.
   * The single gate both the LLM chokepoint and the AI-import entry call. */
  async assertWithinCap(userId: string): Promise<void> {
    if (await this.hasReachedCap(userId)) {
      throw aiUsageCapReachedException();
    }
  }

  /**
   * Add a successful call's USD cost to the user's current-month ledger
   * (atomic increment). A non-positive / missing cost is a no-op — we never
   * fabricate spend, and a provider that omits cost simply under-counts (logged
   * by the caller), it does not corrupt the ledger.
   */
  async recordUsage(userId: string, costUsd: Prisma.Decimal): Promise<void> {
    if (!costUsd.isFinite() || costUsd.lessThanOrEqualTo(0)) return;
    const periodMonth = this.periodMonth();
    // Insert-or-increment in ONE atomic statement. Prisma's upsert() is
    // SELECT-then-INSERT/UPDATE, so two concurrent first-calls-of-the-month
    // both take the insert branch and the second hits the (userId, periodMonth)
    // unique constraint (P2002) — silently losing that call's cost. A raw
    // INSERT ... ON CONFLICT DO UPDATE closes that window (mirrors the
    // write-hooks' atomic Postgres `{ increment }` convention). `id` /
    // `updatedAt` have no DB default (Prisma supplies them client-side), so we
    // pass them explicitly here.
    const id = randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO "AiUsageLedger" ("id", "userId", "periodMonth", "costUsd", "updatedAt")
      VALUES (${id}, ${userId}, ${periodMonth}, ${costUsd}, now())
      ON CONFLICT ("userId", "periodMonth")
      DO UPDATE SET
        "costUsd" = "AiUsageLedger"."costUsd" + EXCLUDED."costUsd",
        "updatedAt" = now()
    `;
  }
}
