import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { RolesService } from './roles.service';
import { AdminUsersService } from './admin-users.service';
import { AdminAiUsageService } from './admin-ai-usage.service';
import { AdminAnnouncementsService } from './admin-announcements.service';
import { AdminSupportService } from './admin-support.service';
import { AdminRoadmapService } from './admin-roadmap.service';
import { AdminDataHealthService } from './admin-data-health.service';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { TrialExpiryService } from './trial-expiry.service';
import { AdminGuard } from './admin.guard';
import { AdminController } from './admin.controller';

/**
 * User roles + admin panel API: role CRUD + assignment (RolesService), user
 * inspection (AdminUsersService), the AdminGuard, the boot seed + ADMIN_EMAILS
 * promotion, and the `RolesService` helper that the signup paths use to grant
 * the owner admin on account creation (DECISIONS.md ADR-44).
 * `RolesService` is exported for UsersModule / AuthModule.
 *
 * Dependency direction is one-way: AdminModule imports ONLY PrismaModule +
 * EntitlementsModule; UsersModule / AuthModule import AdminModule (for the
 * signup-path owner grant). Do NOT import UsersModule / AuthModule here — that
 * would create a cycle requiring forwardRef.
 */
@Module({
  imports: [
    PrismaModule,
    EntitlementsModule,
    NotificationsModule,
    StorageModule,
  ],
  controllers: [AdminController],
  providers: [
    RolesService,
    AdminUsersService,
    AdminAiUsageService,
    AdminAnnouncementsService,
    AdminSupportService,
    AdminRoadmapService,
    AdminDataHealthService,
    AdminBootstrapService,
    TrialExpiryService,
    AdminGuard,
  ],
  exports: [RolesService],
})
export class AdminModule {}
