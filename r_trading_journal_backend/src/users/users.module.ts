import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { DebugAdminService } from './debug-admin.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [UsersService, DebugAdminService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
