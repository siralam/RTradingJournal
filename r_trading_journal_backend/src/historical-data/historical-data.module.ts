import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { BackfillService } from './backfill.service';
import { ProvisionalCloseService } from './provisional-close.service';
import { BenchmarkHistoryController } from './benchmark-history.controller';
import { BenchmarkHistoryService } from './benchmark-history.service';
import { HistoricalPriceCache } from './historical-price-cache.service';
import { FxBackfiller } from './fx-backfiller';
import { StockBackfiller } from './stock-backfiller';
import { CryptoBackfiller } from './crypto-backfiller';
import { FrankfurterProvider } from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';
import { CryptoCompareProvider } from './providers/cryptocompare.provider';
import { BinanceProvider } from './providers/binance.provider';

/**
 * Historical price/FX/corporate-action backfill (design §4) plus the read
 * paths over the fact tables it owns (`HistoricalPriceCache` point lookups,
 * `GET /market/benchmark-history` series). MarketDataModule is imported to
 * reuse YahooProvider (its concurrency limiter is shared with the live stock
 * refresh) — which is why benchmark-history's controller lives here and not
 * in market-data (the reverse import would be a cycle).
 */
@Module({
  imports: [PrismaModule, MarketDataModule],
  controllers: [BenchmarkHistoryController],
  providers: [
    BackfillService,
    ProvisionalCloseService,
    BenchmarkHistoryService,
    HistoricalPriceCache,
    FxBackfiller,
    StockBackfiller,
    CryptoBackfiller,
    FrankfurterProvider,
    AlphaVantageProvider,
    CryptoCompareProvider,
    BinanceProvider,
  ],
  exports: [BackfillService, HistoricalPriceCache],
})
export class HistoricalDataModule {}
