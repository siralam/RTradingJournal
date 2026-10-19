import { Module } from '@nestjs/common';
import { RecurringCashflowsService } from './recurring-cashflows.service';
import { RecurringCashflowsController } from './recurring-cashflows.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';

@Module({
  imports: [PrismaModule, PortfolioModule],
  providers: [RecurringCashflowsService],
  controllers: [RecurringCashflowsController],
})
export class RecurringCashflowsModule {}
