import { Module } from '@nestjs/common';
import { PositionsService } from './positions.service';
import { PositionsController } from './positions.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { HistoricalDataModule } from '../historical-data/historical-data.module';

@Module({
  imports: [
    PrismaModule,
    MarketDataModule,
    PortfolioModule,
    HistoricalDataModule,
  ],
  providers: [PositionsService],
  controllers: [PositionsController],
})
export class PositionsModule {}
