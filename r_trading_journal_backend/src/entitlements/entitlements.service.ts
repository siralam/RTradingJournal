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
    const now = new Date();
    const rows = await this.prisma.userRole.findMany({
      where: {
        userId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { role: { select: { entitlements: true } } },
    });
    const roleEntitlements = rows.map(
      (r) => (r.role.entitlements ?? {}) as Record<string, unknown>,
    );
    return composeEntitlements(roleEntitlements);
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
