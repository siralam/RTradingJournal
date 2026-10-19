import { Module } from '@nestjs/common';
import { RecurringFxConversionsService } from './recurring-fx-conversions.service';
import { RecurringFxConversionsController } from './recurring-fx-conversions.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';

@Module({
  imports: [PrismaModule, PortfolioModule],
  providers: [RecurringFxConversionsService],
  controllers: [RecurringFxConversionsController],
})
export class RecurringFxConversionsModule {}
