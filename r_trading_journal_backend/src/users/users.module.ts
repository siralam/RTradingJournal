import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminModule } from '../admin/admin.module';

// No controllers exposed at /users — the legacy POST /users/signup was
// deleted in Phase 8 of the onboarding revamp (replaced by
// /auth/signup with email-OTP verification). User account management
// (profile, password change, etc.) lives under /auth, /user-settings,
// etc. Add a controller back here when a `/users/<userId>/...`
// resource surface materialises.
//
// AdminModule is imported for RolesService so seedAccountDefaults() can grant
// the signup roles — `trial` for everyone, `admin` for an owner email
// (ADMIN_EMAILS) — on both signup paths (ADR-44).
@Module({
  imports: [PrismaModule, AdminModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
