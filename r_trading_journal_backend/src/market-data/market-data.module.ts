import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataService } from './market-data.service';
import { MarketDataController } from './market-data.controller';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { BinanceLivePriceProvider } from './providers/binance-live.provider';
import { LIVE_CRYPTO_PRICE_PROVIDERS } from './providers/live-crypto-price-provider.interface';
import { CryptoLivePriceRouter } from './crypto-live-price.router';
import { StockRefreshService } from './stock-refresh.service';
import { StalePriceAlarmService } from './stale-price-alarm.service';
import { CryptoRefreshService } from './crypto-refresh.service';
import { FxRefreshService } from './fx-refresh.service';
import { CryptoAssetRefreshService } from './crypto-asset-refresh.service';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { ExchangeSeedService } from './exchange-seed.service';
import { StockAssetService } from './stock-asset.service';
import { StockAssetBackfillService } from './stock-asset-backfill.service';
import { HkexEnumerationService } from './hkex/hkex-enumeration.service';
import { LivePriceReconcileListener } from './live-price-reconcile.listener';
import { StockIdentityResolver } from './stock-identity.resolver';

@Module({
  imports: [PrismaModule],
  providers: [
    FinnhubRateLimiterService,
    FinnhubProvider,
    YahooProvider,
    CoinGeckoProvider,
    BinanceLivePriceProvider,
    {
      // Priority-ordered live crypto price registry: the ONE place
      // to add or reorder live-price-capable crypto providers. CoinGecko is
      // primary (id-keyed, mapping-backed); Binance is the keyless fallback
      // (mapping override else symbol-derived USDT pair).
      provide: LIVE_CRYPTO_PRICE_PROVIDERS,
      useFactory: (
        coingecko: CoinGeckoProvider,
        binance: BinanceLivePriceProvider,
      ) => [coingecko, binance],
      inject: [CoinGeckoProvider, BinanceLivePriceProvider],
    },
    CryptoLivePriceRouter,
    MarketDataService,
    StockRefreshService,
    StalePriceAlarmService,
    CryptoRefreshService,
    FxRefreshService,
    CryptoAssetRefreshService,
    ExchangeSeedService,
    StockAssetService,
    StockAssetBackfillService,
    HkexEnumerationService,
    LivePriceReconcileListener,
    StockIdentityResolver,
  ],
  controllers: [MarketDataController],
  exports: [
    MarketDataService,
    StockRefreshService,
    CryptoRefreshService,
    CryptoLivePriceRouter,
    CryptoAssetRefreshService,
    ExchangeSeedService,
    YahooProvider,
    StockAssetService,
    StockIdentityResolver,
  ],
})
export class MarketDataModule {}
