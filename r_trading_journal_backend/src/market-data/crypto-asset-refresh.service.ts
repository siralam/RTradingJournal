import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CoinGeckoProvider } from './providers/coingecko.provider';

@Injectable()
export class CryptoAssetRefreshService implements OnModuleInit {
  private readonly logger = new Logger(CryptoAssetRefreshService.name);
  private isProcessing = false;

  constructor(private readonly coingecko: CoinGeckoProvider) {}

  async onModuleInit(): Promise<void> {
    this.logger.log('Starting initial ranked crypto asset refresh...');
    await this.refresh();
  }

  @Cron('0 3 * * *')
  async handleDailyRefresh(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.isProcessing) {
      this.logger.debug('Previous ranked crypto asset refresh still running');
      return;
    }

    this.isProcessing = true;
    try {
      const refreshed = await this.coingecko.refreshRankedCryptoAssetList();
      this.logger.log(
        `Ranked crypto asset refresh complete: ${refreshed} current market-cap assets synced`,
      );
    } catch (error) {
      this.logger.error(
        `Ranked crypto asset refresh failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }
}
