import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { HistoricalDataModule } from '../historical-data/historical-data.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { IbkrSyncAdapter } from './ibkr/ibkr-sync.adapter';
import { FutuOpenApiClient } from './futu/futu-openapi.client';
import { FutuSyncAdapter } from './futu/futu-sync.adapter';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { BrokerSyncService } from './broker-sync.service';
import { BrokerSyncSchedulerService } from './broker-sync-scheduler.service';
import { BrokerApproveService } from './broker-approve.service';
import { BrokerConnectionController } from './broker-connection.controller';
import { BrokerSyncController } from './broker-sync.controller';

@Module({
  imports: [
    PrismaModule,
    PortfolioModule,
    MarketDataModule,
    HistoricalDataModule,
    NotificationsModule,
  ],
  controllers: [BrokerConnectionController, BrokerSyncController],
  providers: [
    BrokerCredentialCipher,
    IbkrFlexClient,
    IbkrSyncAdapter,
    FutuOpenApiClient,
    FutuSyncAdapter,
    BrokerConnectionService,
    BrokerItemResolverService,
    BrokerSyncService,
    BrokerSyncSchedulerService,
    BrokerApproveService,
  ],
  exports: [BrokerConnectionService, BrokerSyncService],
})
export class BrokerSyncModule {}
