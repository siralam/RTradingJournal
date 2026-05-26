import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { DebugAdminService } from './debug-admin.service';
import { PrismaModule } from '../prisma/prisma.module';

// No controllers exposed at /users — the legacy POST /users/signup was
// deleted in Phase 8 of the onboarding revamp (replaced by
// /auth/signup with email-OTP verification). User account management
// (profile, password change, etc.) lives under /auth, /user-settings,
// etc. Add a controller back here when a `/users/<userId>/...`
// resource surface materialises.
@Module({
  imports: [PrismaModule],
  providers: [UsersService, DebugAdminService],
  exports: [UsersService],
})
export class UsersModule {}
