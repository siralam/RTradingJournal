import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { ENTITLEMENT_KEYS } from '../entitlements/entitlements.catalog';
import { serializeDecimal } from '../common/decimal';
import {
  AdminAiUsageQueryDto,
  AdminAiUsageResponseDto,
} from './dto/admin-ai-usage.dto';

/**
 * The admin AI-usage month report (DECISIONS.md ADR-44 admin-panel
 * amendment): who spent what this month + the month total — the owner's
 * OpenRouter-bill proxy. Rows come straight from `AiUsageLedger` (a user with
 * no ledger row spent nothing and is not listed).
 *
 * Caps are resolved in ONE batched query for the page
 * (`resolveEffectiveBatch`) and only for the CURRENT month — a past month's
 * cap is not stored, so it is `null`, never today's value against yesterday's
 * spend.
 */
@Injectable()
export class AdminAiUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly aiUsage: AiUsageService,
  ) {}

  async getMonthUsage(
    query: AdminAiUsageQueryDto,
  ): Promise<AdminAiUsageResponseDto> {
    const currentMonth = this.aiUsage.periodMonth();
    const month = query.month ?? currentMonth;
    const where: Prisma.AiUsageLedgerWhereInput = { periodMonth: month };

    const [totalItems, totalAgg, rows] = await Promise.all([
      this.prisma.aiUsageLedger.count({ where }),
      this.prisma.aiUsageLedger.aggregate({
        where,
        _sum: { costUsd: true },
      }),
      this.prisma.aiUsageLedger.findMany({
        where,
        // Secondary key stabilises the order across pages when spends tie.
        orderBy: [{ costUsd: 'desc' }, { userId: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          userId: true,
          costUsd: true,
          user: { select: { email: true, name: true } },
        },
      }),
    ]);

    // Caps only for the current month (see class doc). One batched lookup.
    const caps =
      month === currentMonth
        ? await this.entitlements.resolveEffectiveBatch(
            rows.map((r) => r.userId),
          )
        : null;

    return {
      month,
      // No rows → _sum is null → a genuine "0" (an empty month has no spend).
      // The _sum aggregate is a COMPUTED Decimal → egress-boundary serializer.
      totalSpentUsd: serializeDecimal(
        totalAgg._sum.costUsd ?? new Prisma.Decimal(0),
      ),
      data: rows.map((r) => {
        const cap = caps
          ?.get(r.userId)
          ?.get(ENTITLEMENT_KEYS.AI_MONTHLY_USD_CAP) as
          | Prisma.Decimal
          | undefined;
        return {
          userId: r.userId,
          email: r.user.email,
          name: r.user.name,
          spentUsd: r.costUsd.toString(),
          capUsd: cap ? serializeDecimal(cap) : null,
        };
      }),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.pageSize)),
      },
    };
  }
}
