import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CoinGeckoProvider } from './providers/coingecko.provider';

// Deferred first run: let the app finish booting (bind the port) before the
// initial refresh — same pattern as BackfillService / StockAssetBackfillService.
// Deliberately staggered AFTER CryptoRefreshService's 30s first price tick:
// both hit CoinGecko, and on the keyless tier a concurrent 4-page ranked sync
// (which retries 429s aggressively) can starve the price tick users actually
// wait on after a boot.
const FIRST_RUN_DELAY_MS = 90_000;

@Injectable()
export class CryptoAssetRefreshService implements OnModuleInit {
  private readonly logger = new Logger(CryptoAssetRefreshService.name);
  private isProcessing = false;

  constructor(private readonly coingecko: CoinGeckoProvider) {}

  onModuleInit(): void {
    // Fire-and-forget: never block bootstrap on CoinGecko's paged ranked-list
    // sync (keyless CoinGecko under sustained 429 can take many minutes) —
    // previously-ranked assets stay in Postgres, so the selectable list keeps
    // working while the sync catches up.
    setTimeout(() => {
      this.logger.log('Starting initial ranked crypto asset refresh...');
      void this.refresh();
    }, FIRST_RUN_DELAY_MS);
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
