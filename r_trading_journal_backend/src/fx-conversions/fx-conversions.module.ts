import { Module } from '@nestjs/common';
import { FxConversionsService } from './fx-conversions.service';
import { FxConversionsController } from './fx-conversions.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';

@Module({
  imports: [PrismaModule, PortfolioModule],
  providers: [FxConversionsService],
  controllers: [FxConversionsController],
})
export class FxConversionsModule {}
