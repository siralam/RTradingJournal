import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { ImportController } from './import.controller';
import { ImportService } from './import.service';
import { ImportSymbolResolver } from './import-symbol-resolver.service';

@Module({
  imports: [PrismaModule, PortfolioModule, MarketDataModule],
  providers: [ImportService, ImportSymbolResolver],
  controllers: [ImportController],
})
export class ImportModule {}
