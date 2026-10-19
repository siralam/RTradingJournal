import { Module } from '@nestjs/common';
import { CashflowsService } from './cashflows.service';
import { CashflowsController } from './cashflows.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';

@Module({
  imports: [PrismaModule, PortfolioModule],
  providers: [CashflowsService],
  controllers: [CashflowsController],
})
export class CashflowsModule {}
