import { Module } from '@nestjs/common';
import { FxConversionsService } from './fx-conversions.service';
import { FxConversionsController } from './fx-conversions.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [FxConversionsService],
  controllers: [FxConversionsController],
})
export class FxConversionsModule {}
