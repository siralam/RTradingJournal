import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { HistoricalDataModule } from '../historical-data/historical-data.module';
import { LlmModule } from '../llm/llm.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { ImportController } from './import.controller';
import { ImportService } from './import.service';
import { ImportSymbolResolver } from './import-symbol-resolver.service';
import { ImportValidateService } from './import-validate.service';
import { ImportCommitService } from './import-commit.service';
import { ImportCleanupService } from './import-cleanup.service';
import { ImportAiController } from './ai/import-ai.controller';
import { ImportAiService } from './ai/import-ai.service';
import { ImportAiExtractionService } from './ai/import-ai-extraction.service';

@Module({
  imports: [
    PrismaModule,
    PortfolioModule,
    MarketDataModule,
    NotificationsModule,
    HistoricalDataModule,
    LlmModule,
    EntitlementsModule,
  ],
  providers: [
    ImportService,
    ImportSymbolResolver,
    ImportValidateService,
    ImportCommitService,
    ImportCleanupService,
    ImportAiService,
    ImportAiExtractionService,
  ],
  controllers: [ImportController, ImportAiController],
})
export class ImportModule {}
