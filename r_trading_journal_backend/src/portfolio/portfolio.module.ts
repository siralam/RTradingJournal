import { Module } from '@nestjs/common';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';
import { NavHistoryService } from './nav-history.service';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { HistoricalDataModule } from '../historical-data/historical-data.module';
import { BenchmarkPriceService } from './benchmark-price.service';
import { SplitIngestionListener } from './split-ingestion.listener';
import { NavFactEvictionListener } from './nav-fact-eviction.listener';

@Module({
  imports: [PrismaModule, MarketDataModule, HistoricalDataModule],
  controllers: [PortfolioController],
  providers: [
    PortfolioService,
    NavHistoryService,
    BenchmarkPriceService,
    SplitIngestionListener,
    NavFactEvictionListener,
  ],
  exports: [PortfolioService, NavHistoryService],
})
export class PortfolioModule {}
