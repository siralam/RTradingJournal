import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BackfillService } from './backfill.service';
import { FxBackfiller } from './fx-backfiller';
import { FrankfurterProvider } from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';

/**
 * Historical price/FX/corporate-action backfill (design §4). Populates the
 * Phase 1 fact tables only; no read path consumes them yet (that is Phase 5).
 */
@Module({
  imports: [PrismaModule],
  providers: [
    BackfillService,
    FxBackfiller,
    FrankfurterProvider,
    AlphaVantageProvider,
  ],
  exports: [BackfillService],
})
export class HistoricalDataModule {}
