import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RolesService } from './roles.service';

/**
 * Boot hook (DECISIONS.md ADR-44): seed the base roles (create-if-missing),
 * then promote any existing user whose email is in ADMIN_EMAILS to the admin
 * role. Errors are logged, not thrown — a seeding hiccup must not stop the app
 * from booting (mirrors the former DebugAdminService's defensive boot).
 */
@Injectable()
export class AdminBootstrapService implements OnModuleInit {
  private readonly logger = new Logger(AdminBootstrapService.name);

  constructor(private readonly roles: RolesService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.roles.ensureBaseRolesSeeded();
      await this.roles.promoteAdminEmails();
    } catch (error) {
      const err = error as Error;
      this.logger.error(`Role bootstrap failed: ${err.message}`, err.stack);
    }
  }
}
