import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [NotificationsService],
  controllers: [NotificationsController],
  // Exported so future producers (e.g. the recurring-entry generators) can
  // inject NotificationsService.createForUser.
  exports: [NotificationsService],
})
export class NotificationsModule {}
