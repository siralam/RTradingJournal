import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  composeEntitlements,
  ENTITLEMENT_KEYS,
  EntitlementValue,
} from './entitlements.catalog';

/**
 * Resolves a user's EFFECTIVE entitlements from the roles they currently hold.
 * Expired UserRole rows (`expiresAt` in the past) are ignored. Values compose
 * per the code catalog (numeric → max, boolean → OR) over the default floor.
 *
 * No caching yet — each call is one indexed query. Admin checks are rare and the
 * AI-usage check is one per chat turn, both well within the scalability target.
 * Revisit with a short-TTL cache if entitlement resolution ever becomes hot.
 */
@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveEffective(
    userId: string,
  ): Promise<Map<string, EntitlementValue>> {
    const batch = await this.resolveEffectiveBatch([userId]);
    // The batch resolver returns an entry for every requested id (floor
    // entitlements when the user holds no roles), so this is always present.
    return batch.get(userId) as Map<string, EntitlementValue>;
  }

  /**
   * Batch variant: effective entitlements for MANY users in ONE query (used
   * by the admin AI-usage view so a page of rows doesn't fan out N role
   * lookups). Single source of the expiry rule — `resolveEffective` delegates
   * here. Every requested id gets an entry (floor when no roles held).
   */
  async resolveEffectiveBatch(
    userIds: string[],
  ): Promise<Map<string, Map<string, EntitlementValue>>> {
    if (userIds.length === 0) return new Map();
    const now = new Date();
    const rows = await this.prisma.userRole.findMany({
      where: {
        userId: { in: userIds },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { userId: true, role: { select: { entitlements: true } } },
    });
    const grouped = new Map<string, Record<string, unknown>[]>();
    for (const row of rows) {
      const list = grouped.get(row.userId) ?? [];
      list.push((row.role.entitlements ?? {}) as Record<string, unknown>);
      grouped.set(row.userId, list);
    }
    return new Map(
      userIds.map((id) => [id, composeEntitlements(grouped.get(id) ?? [])]),
    );
  }

  /** The user's effective monthly AI spend cap, in USD. */
  async getAiMonthlyCapUsd(userId: string): Promise<Prisma.Decimal> {
    const eff = await this.resolveEffective(userId);
    // Catalog guarantees this key is present and decimal-typed.
    return eff.get(ENTITLEMENT_KEYS.AI_MONTHLY_USD_CAP) as Prisma.Decimal;
  }

  /** Whether the user may reach the admin API (AdminGuard). */
  async hasAdminAccess(userId: string): Promise<boolean> {
    const eff = await this.resolveEffective(userId);
    return eff.get(ENTITLEMENT_KEYS.ACCESS_ADMIN) === true;
  }
}
