import { Injectable, Logger } from '@nestjs/common';
import {
  AssetType,
  ImportSession,
  ImportSessionStatus,
  Prisma,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StockAssetService } from '../market-data/stock-asset.service';
import { StockRefreshService } from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import {
  BackfillService,
  PRIME_SYNC_TIMEOUT_MS,
} from '../historical-data/backfill.service';
import {
  applyTransactionToBalance,
  recomputePositionDenormalized,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import { resolveLocale } from '../common/locale';
import {
  ImportCommitFailure,
  type ImportCommitFailureCode,
} from './import.constants';
import {
  renderImportSuccessNotification,
  renderImportFailureNotification,
} from './templates/import-notification.template';
import { symbolGroupKey } from './import-symbol-resolver.service';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from './parsing/import-row.types';

// The commit transaction inserts every row + replays each position; Prisma's
// 5 s interactive default is far too small. Generous ceiling for the 5,000-row
// cap (the replay, one per position, dominates).
const COMMIT_TX_TIMEOUT_MS = 120_000;
const COMMIT_TX_MAX_WAIT_MS = 10_000;

/** A controlled commit failure carrying a machine code for `failureReason`. */
class ImportCommitError extends Error {
  constructor(public readonly code: ImportCommitFailureCode) {
    super(code);
    this.name = 'ImportCommitError';
  }
}

interface PrimeTarget {
  assetType: 'STOCK' | 'CRYPTO';
  ticker: string;
  canonicalSymbol: string | null;
  exchangeId: string | null;
  cryptoAssetId: string | null;
  currency: string;
}

/**
 * Applies a COMMITTING import session to the database through the normal write
 * hooks, then flips the session to COMMITTED/FAILED and notifies the user
 * (IMPORT_DESIGN.md §8). Runs fire-and-forget after the controller's 202 — the
 * status transition into COMMITTING (done by the caller) is the exactly-once
 * claim, so this method assumes it owns the session.
 */
@Injectable()
export class ImportCommitService {
  private readonly logger = new Logger(ImportCommitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly stockAsset: StockAssetService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
    private readonly backfill: BackfillService,
  ) {}

  /** Entry point for the fire-and-forget worker. Never throws — failure is
   * persisted on the session and surfaced via notification. */
  async run(sessionId: string): Promise<void> {
    const session = await this.prisma.importSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || session.status !== ImportSessionStatus.COMMITTING) {
      // Lost the race / already handled. Nothing to do.
      this.logger.warn(
        `Import commit skipped for ${sessionId}: not in COMMITTING state`,
      );
      return;
    }

    try {
      const { committedCount, primeTargets } = await this.applySession(session);
      await this.prisma.importSession.update({
        where: { id: session.id },
        data: {
          status: ImportSessionStatus.COMMITTED,
          committedCount,
        },
      });
      // Best-effort, post-commit: warm price caches + register assets + prime
      // backfill so the dashboard isn't blank until the next cron tick. Mirrors
      // PositionsService.create; never fatal.
      await this.primeNewAssets(primeTargets);
      await this.notify(session.userId, true, committedCount);
    } catch (error) {
      const code =
        error instanceof ImportCommitError
          ? error.code
          : ImportCommitFailure.COMMIT_FAILED;
      this.logger.error(
        `Import commit failed for ${session.id} (${code}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      await this.prisma.importSession.update({
        where: { id: session.id },
        data: { status: ImportSessionStatus.FAILED, failureReason: code },
      });
      await this.notify(session.userId, false, 0);
    }
  }

  /** The single write transaction: positions → transactions → balances →
   * denormalized replay → NAV eviction. */
  private async applySession(
    session: ImportSession,
  ): Promise<{ committedCount: number; primeTargets: PrimeTarget[] }> {
    const rows = session.rows as unknown as StagedImportRow[];
    const symbols = session.symbols as unknown as StagedImportSymbol[];
    const symbolByKey = new Map(
      symbols.map((s) => [
        symbolGroupKey(s.symbol, s.assetType, s.currency),
        s,
      ]),
    );
    const rowsByKey = groupRowsByKey(rows);

    return this.prisma.$transaction(
      async (tx) => {
        const primeTargets: PrimeTarget[] = [];
        const touchedPositionIds = new Set<string>();
        const allDates: Date[] = [];
        let committedCount = 0;

        for (const [key, groupRows] of rowsByKey) {
          const symbol = symbolByKey.get(key);
          // errorCount === 0 guarantees a resolved symbol; defensive otherwise.
          if (!symbol || symbol.action === null) {
            throw new ImportCommitError(ImportCommitFailure.COMMIT_FAILED);
          }

          const positionId = await this.resolvePositionId(
            tx,
            session.portfolioId,
            symbol,
            groupRows,
            primeTargets,
          );
          touchedPositionIds.add(positionId);

          for (const row of groupRows) {
            const created = await tx.transaction.create({
              data: {
                portfolioId: session.portfolioId,
                positionId,
                type: row.type as TransactionType,
                ticker: symbol.symbol,
                assetType: symbol.assetType,
                date: new Date(row.date as string),
                quantity: new Prisma.Decimal(row.quantity as string),
                price: new Prisma.Decimal(row.price as string),
                fees: new Prisma.Decimal(row.fees ?? '0'),
                // BUY/SELL ignore `amount` (cash effect = qty*price ± fees).
                amount: new Prisma.Decimal(0),
                remarks: row.remarks,
                tags: [],
              },
            });
            await applyTransactionToBalance(tx, {
              ...created,
              portfolioId: session.portfolioId,
              currency: symbol.currency,
            });
            allDates.push(created.date);
            committedCount += 1;
          }
        }

        for (const positionId of touchedPositionIds) {
          await recomputePositionDenormalized(tx, positionId);
        }
        if (allDates.length > 0) {
          await evictNavSnapshotsFrom(
            tx,
            session.portfolioId,
            earliestAffectedDay(allDates),
          );
        }

        return { committedCount, primeTargets };
      },
      { timeout: COMMIT_TX_TIMEOUT_MS, maxWait: COMMIT_TX_MAX_WAIT_MS },
    );
  }

  /** MERGE: re-verify the staged target still exists & is live (strict — a
   * vanished target fails the whole import). CREATE: insert a new position. */
  private async resolvePositionId(
    tx: Prisma.TransactionClient,
    portfolioId: string,
    symbol: StagedImportSymbol,
    groupRows: StagedImportRow[],
    primeTargets: PrimeTarget[],
  ): Promise<string> {
    if (symbol.action === 'MERGE') {
      const target = await tx.position.findFirst({
        where: { id: symbol.positionId, portfolioId, deletedAt: null },
        select: { id: true },
      });
      if (!target) {
        throw new ImportCommitError(ImportCommitFailure.MERGE_TARGET_GONE);
      }
      return target.id;
    }

    const position = await tx.position.create({
      data: {
        portfolioId,
        ticker: symbol.symbol,
        assetType: symbol.assetType as AssetType,
        exchange: symbol.exchangeName ?? '',
        currency: symbol.currency,
        entryDate: earliestRowDate(groupRows),
        cryptoAssetId:
          symbol.assetType === 'CRYPTO' ? (symbol.cryptoAssetId ?? null) : null,
        canonicalSymbol:
          symbol.assetType === 'STOCK'
            ? (symbol.canonicalSymbol ?? null)
            : null,
        exchangeId:
          symbol.assetType === 'STOCK' ? (symbol.exchangeId ?? null) : null,
        tags: [],
      },
      select: {
        id: true,
        assetType: true,
        ticker: true,
        canonicalSymbol: true,
        exchangeId: true,
        cryptoAssetId: true,
        currency: true,
      },
    });
    // Only newly-created positions need priming — merged ones were primed at
    // their own creation.
    primeTargets.push({
      assetType: position.assetType,
      ticker: position.ticker,
      canonicalSymbol: position.canonicalSymbol,
      exchangeId: position.exchangeId,
      cryptoAssetId: position.cryptoAssetId,
      currency: position.currency,
    });
    return position.id;
  }

  /** Warm caches + register assets + prime backfill for newly-created
   * positions. Each step is independent and best-effort. */
  private async primeNewAssets(targets: PrimeTarget[]): Promise<void> {
    for (const target of targets) {
      try {
        if (target.assetType === 'STOCK') {
          await this.stockAsset.registerFromPosition({
            canonicalSymbol: target.canonicalSymbol,
            ticker: target.ticker,
            exchangeId: target.exchangeId,
            currency: target.currency,
          });
          await this.stockRefresh.primeCacheIfMissing(
            target.ticker,
            target.canonicalSymbol,
          );
          await this.backfill.primeKey(
            'STOCK',
            target.canonicalSymbol ?? target.ticker,
            { syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS },
          );
        } else if (target.cryptoAssetId) {
          await this.cryptoRefresh.primeCacheForAsset(
            target.ticker,
            target.cryptoAssetId,
          );
          await this.backfill.primeKey('CRYPTO', target.cryptoAssetId, {
            syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS,
          });
        }
      } catch (error) {
        // Never fatal — the regular crons are the catch-up. Log and move on.
        this.logger.warn(
          `Post-import prime failed for ${target.ticker}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async notify(
    userId: string,
    success: boolean,
    committedCount: number,
  ): Promise<void> {
    try {
      const settings = await this.prisma.userSettings.findUnique({
        where: { userId },
        select: { preferredLanguage: true },
      });
      const locale = resolveLocale(settings?.preferredLanguage);
      const content = success
        ? renderImportSuccessNotification(locale, committedCount)
        : renderImportFailureNotification(locale);
      await this.notifications.createForUser(userId, {
        title: content.title,
        body: content.body,
        url: '/import',
      });
    } catch (error) {
      this.logger.warn(
        `Failed to create import notification for ${userId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Groups clean rows by their (symbol, assetType, currency) key. Rows missing
 * an identity field can't be committed and are skipped (errorCount blocks
 * commit anyway, so in practice every row here is clean). */
export function groupRowsByKey(
  rows: StagedImportRow[],
): Map<string, StagedImportRow[]> {
  const map = new Map<string, StagedImportRow[]>();
  for (const row of rows) {
    if (!row.symbol || !row.assetType || !row.currency) continue;
    const key = symbolGroupKey(row.symbol, row.assetType, row.currency);
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

function earliestRowDate(rows: StagedImportRow[]): Date {
  return rows.reduce(
    (min, row) => {
      const d = new Date(row.date as string);
      return d < min ? d : min;
    },
    new Date(rows[0].date as string),
  );
}
