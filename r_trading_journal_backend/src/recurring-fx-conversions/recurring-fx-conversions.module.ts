import { Module } from '@nestjs/common';
import { RecurringFxConversionsService } from './recurring-fx-conversions.service';
import { RecurringFxConversionsController } from './recurring-fx-conversions.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [RecurringFxConversionsService],
  controllers: [RecurringFxConversionsController],
})
export class RecurringFxConversionsModule {}
