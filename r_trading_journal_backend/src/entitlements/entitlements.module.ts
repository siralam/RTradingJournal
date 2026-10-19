import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EntitlementsService } from './entitlements.service';
import { AiUsageService } from './ai-usage.service';

/**
 * RBAC-lite entitlement resolution + AI-usage metering (DECISIONS.md ADR-44).
 * Exported so the LLM module (cap gate), the admin module (AdminGuard +
 * catalog-validated role writes) and the user-settings module
 * (`reachedAiUsageCap`) can consume them.
 */
@Module({
  imports: [PrismaModule],
  providers: [EntitlementsService, AiUsageService],
  exports: [EntitlementsService, AiUsageService],
})
export class EntitlementsModule {}
