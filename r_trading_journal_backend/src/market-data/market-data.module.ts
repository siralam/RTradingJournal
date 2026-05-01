import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { StockRefreshService } from './stock-refresh.service';
import { CryptoRefreshService } from './crypto-refresh.service';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { ExchangeSeedService } from './exchange-seed.service';

@Module({
  imports: [PrismaModule],
  providers: [
    FinnhubRateLimiterService,
    FinnhubProvider,
    YahooProvider,
    CoinGeckoProvider,
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
    ExchangeSeedService,
  ],
  controllers: [MarketDataController],
  exports: [
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
    ExchangeSeedService,
  ],
})
export class MarketDataModule {}
