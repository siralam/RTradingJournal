import { Module } from '@nestjs/common';
import { CashflowsService } from './cashflows.service';
import { CashflowsController } from './cashflows.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [CashflowsService],
  controllers: [CashflowsController],
})
export class CashflowsModule {}
