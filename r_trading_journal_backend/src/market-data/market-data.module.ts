import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { TickerRefreshService } from './ticker-refresh.service';

@Module({
  imports: [PrismaModule],
  providers: [FinnhubProvider, MarketDataService, TickerRefreshService],
  controllers: [MarketDataController],
})
export class MarketDataModule {}
