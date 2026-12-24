import {
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  BrokerConnectionStatus,
  BrokerProvider,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BrokerSyncError } from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { BrokerConnectionService } from './broker-connection.service';
import {
  BrokerSyncService,
  computeIncrementalSyncWindow,
} from './broker-sync.service';

@Injectable()
export class BrokerSyncSchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BrokerSyncSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: BrokerCredentialCipher,
    private readonly connectionService: BrokerConnectionService,
    private readonly syncService: BrokerSyncService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.reconcileOrphanedRunsOnBoot();
  }

  /** Clear leftover RUNNING rows on boot so the partial unique index does not block new syncs. */
  async reconcileOrphanedRunsOnBoot(): Promise<number> {
    const result = await this.prisma.brokerSyncRun.updateMany({
      where: { status: BrokerSyncRunStatus.RUNNING },
      data: {
        status: BrokerSyncRunStatus.FAILED,
        errorCode: BrokerSyncError.SYNC_INTERRUPTED,
        errorDetail: null,
        finishedAt: new Date(),
      },
    });
    if (result.count > 0) {
      this.logger.warn(
        `Boot sweep: flipped ${result.count} interrupted RUNNING broker sync run(s) to FAILED (${BrokerSyncError.SYNC_INTERRUPTED})`,
      );
    }
    return result.count;
  }

  // Chosen to avoid the hourly recurring-entry and nightly backfill crons.
  @Cron('15 6 * * *', { timeZone: 'UTC' })
  async runDailyAutoSync(): Promise<void> {
    if (!this.cipher.isConfigured()) {
      this.logger.warn(
        'Daily broker auto-sync skipped: credential encryption key is not configured.',
      );
      return;
    }

    const candidates = await this.prisma.brokerConnection.findMany({
      where: {
        autoSyncEnabled: true,
        lastSyncStatus: BrokerConnectionStatus.OK,
        lastSyncCursorDate: { not: null },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, userId: true, portfolioId: true, provider: true },
    });

    for (const candidate of candidates) {
      try {
        await this.syncOneConnection(
          candidate.userId,
          candidate.provider,
          candidate.portfolioId,
        );
      } catch (error) {
        if (isSyncAlreadyRunningError(error)) {
          this.logger.log(
            `Daily ${candidate.provider} auto-sync skipped for connection ${candidate.id}: sync already running.`,
          );
          continue;
        }
        this.logger.error(
          `Daily ${candidate.provider} auto-sync failed for connection ${candidate.id}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async syncOneConnection(
    userId: string,
    provider: BrokerProvider,
    portfolioId: string,
  ): Promise<void> {
    const { connection, token } =
      await this.connectionService.getDecryptedConnectionForSync(
        userId,
        provider,
        portfolioId,
      );
    if (
      !connection.autoSyncEnabled ||
      connection.lastSyncStatus !== BrokerConnectionStatus.OK
    ) {
      return;
    }
    if (!connection.lastSyncCursorDate) {
      this.logger.log(
        `Daily ${provider} auto-sync skipped for connection ${connection.id}: awaiting initial sync range.`,
      );
      return;
    }

    const now = new Date();
    const { fromDate, toDate } = computeIncrementalSyncWindow(
      connection.lastSyncCursorDate,
      now,
      connection.provider,
    );
    const run = await this.syncService.createRunningRun(
      userId,
      connection.id,
      BrokerSyncTrigger.SCHEDULED,
      fromDate,
      toDate,
    );
    await this.syncService.executeSyncRun(
      userId,
      run.id,
      connection,
      token,
      fromDate,
      toDate,
      now,
    );
  }
}

function isSyncAlreadyRunningError(error: unknown): boolean {
  if (!(error instanceof ConflictException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    'errorCode' in response &&
    response.errorCode === BrokerSyncError.SYNC_ALREADY_RUNNING
  );
}
