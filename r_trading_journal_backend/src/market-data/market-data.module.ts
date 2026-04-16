import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { StockRefreshService } from './stock-refresh.service';
import { CryptoRefreshService } from './crypto-refresh.service';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';

@Module({
  imports: [PrismaModule],
  providers: [
    FinnhubRateLimiterService,
    FinnhubProvider,
    CoinGeckoProvider,
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
  ],
  controllers: [MarketDataController],
  exports: [StockRefreshService, CryptoRefreshService],
})
export class MarketDataModule {}
