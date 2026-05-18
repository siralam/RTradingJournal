import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { PositionsModule } from './positions/positions.module';
import { TransactionsModule } from './transactions/transactions.module';
import { TagsModule } from './tags/tags.module';
import { UserSettingsModule } from './user-settings/user-settings.module';
import { CashflowsModule } from './cashflows/cashflows.module';
import { RecurringCashflowsModule } from './recurring-cashflows/recurring-cashflows.module';
import { FxConversionsModule } from './fx-conversions/fx-conversions.module';
import { RecurringFxConversionsModule } from './recurring-fx-conversions/recurring-fx-conversions.module';
import { MarketDataModule } from './market-data/market-data.module';
import { HistoricalDataModule } from './historical-data/historical-data.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    RedisModule,
    PrismaModule,
    UsersModule,
    AuthModule,
    PositionsModule,
    TransactionsModule,
    TagsModule,
    UserSettingsModule,
    CashflowsModule,
    RecurringCashflowsModule,
    FxConversionsModule,
    RecurringFxConversionsModule,
    MarketDataModule,
    HistoricalDataModule,
    PortfolioModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
