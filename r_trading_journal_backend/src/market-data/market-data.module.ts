import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { StockRefreshService } from './stock-refresh.service';
import { CryptoRefreshService } from './crypto-refresh.service';
import { CryptoAssetRefreshService } from './crypto-asset-refresh.service';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { ExchangeSeedService } from './exchange-seed.service';
import { StockAssetService } from './stock-asset.service';
import { StockAssetBackfillService } from './stock-asset-backfill.service';
import { HkexEnumerationService } from './hkex/hkex-enumeration.service';
import { LivePriceReconcileListener } from './live-price-reconcile.listener';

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
    CryptoAssetRefreshService,
    ExchangeSeedService,
    StockAssetService,
    StockAssetBackfillService,
    HkexEnumerationService,
    LivePriceReconcileListener,
  ],
  controllers: [MarketDataController],
  exports: [
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
    CryptoAssetRefreshService,
    ExchangeSeedService,
    YahooProvider,
    StockAssetService,
  ],
})
export class MarketDataModule {}
