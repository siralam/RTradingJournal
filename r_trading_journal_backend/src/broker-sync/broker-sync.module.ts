import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { HistoricalDataModule } from '../historical-data/historical-data.module';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import { BrokerSyncService } from './broker-sync.service';
import { BrokerApproveService } from './broker-approve.service';
import { BrokerConnectionController } from './broker-connection.controller';
import { BrokerSyncController } from './broker-sync.controller';

@Module({
  imports: [
    PrismaModule,
    PortfolioModule,
    MarketDataModule,
    HistoricalDataModule,
  ],
  controllers: [BrokerConnectionController, BrokerSyncController],
  providers: [
    BrokerCredentialCipher,
    IbkrFlexClient,
    BrokerConnectionService,
    BrokerItemResolverService,
    BrokerSyncService,
    BrokerApproveService,
  ],
  exports: [BrokerConnectionService, BrokerSyncService],
})
export class BrokerSyncModule {}
