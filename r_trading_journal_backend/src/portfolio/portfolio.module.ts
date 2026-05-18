import { Module } from '@nestjs/common';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';
import { NavHistoryService } from './nav-history.service';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { SplitIngestionListener } from './split-ingestion.listener';

@Module({
  imports: [PrismaModule, MarketDataModule],
  controllers: [PortfolioController],
  providers: [PortfolioService, NavHistoryService, SplitIngestionListener],
  exports: [PortfolioService],
})
export class PortfolioModule {}
