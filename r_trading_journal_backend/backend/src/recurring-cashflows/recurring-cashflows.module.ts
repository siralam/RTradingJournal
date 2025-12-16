import { Module } from '@nestjs/common';
import { RecurringCashflowsService } from './recurring-cashflows.service';
import { RecurringCashflowsController } from './recurring-cashflows.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [RecurringCashflowsService],
  controllers: [RecurringCashflowsController],
})
export class RecurringCashflowsModule {}
