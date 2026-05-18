import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { BackfillService } from './backfill.service';
import { FxBackfiller } from './fx-backfiller';
import { StockBackfiller } from './stock-backfiller';
import { FrankfurterProvider } from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';

/**
 * Historical price/FX/corporate-action backfill (design §4). Populates the
 * Phase 1 fact tables only; no read path consumes them yet (that is Phase 5).
 * MarketDataModule is imported to reuse YahooProvider (its concurrency limiter
 * is shared with the live stock refresh).
 */
@Module({
  imports: [PrismaModule, MarketDataModule],
  providers: [
    BackfillService,
    FxBackfiller,
    StockBackfiller,
    FrankfurterProvider,
    AlphaVantageProvider,
  ],
  exports: [BackfillService],
})
export class HistoricalDataModule {}
