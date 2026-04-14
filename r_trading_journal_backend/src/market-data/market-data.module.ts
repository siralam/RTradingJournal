import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { StockRefreshService } from './stock-refresh.service';
import { CryptoRefreshService } from './crypto-refresh.service';

@Module({
  imports: [PrismaModule],
  providers: [
    FinnhubProvider,
    CoinGeckoProvider,
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
  ],
  controllers: [MarketDataController],
})
export class MarketDataModule {}
