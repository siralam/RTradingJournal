import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { PositionsModule } from './positions/positions.module';
import { TransactionsModule } from './transactions/transactions.module';
import { TagsModule } from './tags/tags.module';
import { NotificationsModule } from './notifications/notifications.module';
import { UserSettingsModule } from './user-settings/user-settings.module';
import { CashflowsModule } from './cashflows/cashflows.module';
import { RecurringCashflowsModule } from './recurring-cashflows/recurring-cashflows.module';
import { FxConversionsModule } from './fx-conversions/fx-conversions.module';
import { RecurringFxConversionsModule } from './recurring-fx-conversions/recurring-fx-conversions.module';
import { MarketDataModule } from './market-data/market-data.module';
import { HistoricalDataModule } from './historical-data/historical-data.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { RedisModule } from './redis/redis.module';
import { ResilientThrottlerStorage } from './redis/resilient-throttler-storage';
import { MailModule } from './mail/mail.module';
import { ImportModule } from './import/import.module';
import { LlmModule } from './llm/llm.module';
import { EntitlementsModule } from './entitlements/entitlements.module';
import { AdminModule } from './admin/admin.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    // Rate-limit registry. The guard is opt-in per controller (see
    // AuthController) — registering it here only makes the named
    // throttlers available, it does NOT activate global throttling.
    // Counters live in Redis (restart-proof, multi-instance correct) with an
    // in-memory fallback when Redis is unavailable — see
    // ResilientThrottlerStorage. RedisModule is @Global, so the storage is
    // injectable here without an imports entry.
    ThrottlerModule.forRootAsync({
      inject: [ResilientThrottlerStorage],
      useFactory: (storage: ResilientThrottlerStorage) => ({
        throttlers: [
          // Burst guard: short, tight window for hot endpoints.
          { name: 'short', ttl: seconds(60), limit: 10 },
          // Sustained guard: longer window for password-reset enumeration.
          { name: 'sustained', ttl: seconds(15 * 60), limit: 5 },
        ],
        storage,
      }),
    }),
    RedisModule,
    PrismaModule,
    MailModule,
    UsersModule,
    AuthModule,
    PositionsModule,
    TransactionsModule,
    TagsModule,
    NotificationsModule,
    ImportModule,
    LlmModule,
    EntitlementsModule,
    AdminModule,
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
