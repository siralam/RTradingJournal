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
  applyTransactionsToBalance,
  recomputePositionDenormalized,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import type { TransactionLike } from '../portfolio/write-hooks/cash-effect';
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
import {
  isCommittableRow,
  type StagedImportRow,
  type StagedImportSymbol,
} from './parsing/import-row.types';
import { stockListingSymbol } from '../market-data/stock-price-cache';
import { Decimal } from '../common/decimal';

// The commit transaction inserts every row + replays each position; Prisma's
// 5 s interactive default is far too small. Generous ceiling for the
// MAX_IMPORT_ROWS (20,000) cap (the replay, one per position, dominates).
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

    let primeTargets: PrimeTarget[];
    try {
      const applied = await this.applySession(session);
      primeTargets = applied.primeTargets;
      await this.prisma.importSession.update({
        where: { id: session.id },
        data: {
          status: ImportSessionStatus.COMMITTED,
          committedCount: applied.committedCount,
        },
      });
      // errorCount rows were skipped (the "skip failed, continue" flow). It is
      // always non-null on a COMMITTING session (set by the validate worker).
      await this.notify(
        session.userId,
        true,
        applied.committedCount,
        session.errorCount ?? 0,
      );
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
      return;
    }

    // Best-effort, after the commit and its notice: warm price caches +
    // register assets + prime backfill so the dashboard isn't blank until the
    // next cron tick. Mirrors PositionsService.create; never fatal. It runs
    // after the notice because it can take minutes (each new US stock may
    // wait in line for a Finnhub slot), and outside the `try` above so a
    // failure here can never turn a committed import into a FAILED one.
    await this.primeNewAssets(primeTargets);
  }

  /**
   * The single write transaction. **Batch path** (one set of writes regardless
   * of row count): find-or-create positions → `createMany` transactions → ONE
   * netted balance update per currency → recompute each position once → evict
   * NAV once. Only the per-position replay is O(rows), and that is inherent
   * (path-dependent realised P&L) and already once-per-position.
   */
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
        const txnData: Prisma.TransactionCreateManyInput[] = [];
        // Cash-effect inputs collected alongside, so the netted balance update
        // reuses the exact same parsed Decimals as the inserts.
        const balanceInputs: Array<TransactionLike & { currency: string }> = [];
        const allDates: Date[] = [];

        for (const [key, groupRows] of rowsByKey) {
          const symbol = symbolByKey.get(key);
          // groupRowsByKey only yields CLEAN rows, and a clean row's symbol
          // always resolved (a resolution failure marks every row in the group),
          // so `action` is never null here — the throw is purely defensive.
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
            const date = new Date(row.date as string);
            const quantity = new Decimal(row.quantity as string);
            const price = new Decimal(row.price as string);
            const fees = new Decimal(row.fees ?? '0');
            // BUY/SELL ignore `amount` (cash effect = qty*price ± fees).
            const amount = new Decimal(0);
            const type = row.type as TransactionType;

            txnData.push({
              portfolioId: session.portfolioId,
              positionId,
              type,
              ticker: symbol.symbol,
              assetType: symbol.assetType,
              date,
              quantity,
              price,
              fees,
              amount,
              remarks: row.remarks,
              tags: [],
            });
            balanceInputs.push({
              type,
              quantity,
              price,
              fees,
              amount,
              currency: symbol.currency,
            });
            allDates.push(date);
          }
        }

        if (txnData.length > 0) {
          await tx.transaction.createMany({ data: txnData });
        }
        // One netted Balance write per currency (not per row).
        await applyTransactionsToBalance(
          tx,
          session.portfolioId,
          balanceInputs,
        );
        // Denormalized columns: one full-history replay per touched position.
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

        return { committedCount: txnData.length, primeTargets };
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
      // The staged symbol's narrow 'STOCK' | 'CRYPTO' — import never stages
      // CUSTOM (row validation rejects it), while the DB row's enum is wider.
      assetType: symbol.assetType,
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
          // Waits in line on the priority lane: a missing price beats the
          // regular refresh, and there is no later retry here. Never
          // `interactive`: an import can prime many tickers, and must not use
          // up the slots kept for users.
          await this.stockRefresh.primeCacheIfMissing(
            target.ticker,
            target.canonicalSymbol,
            'priority-wait',
          );
          await this.backfill.primeKey('STOCK', stockListingSymbol(target), {
            syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS,
          });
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
    skippedCount = 0,
  ): Promise<void> {
    try {
      const settings = await this.prisma.userSettings.findUnique({
        where: { userId },
        select: { preferredLanguage: true },
      });
      const locale = resolveLocale(settings?.preferredLanguage);
      const content = success
        ? renderImportSuccessNotification(locale, committedCount, skippedCount)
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

/** Groups the **committable** rows (the shared `isCommittableRow` rule: no
 * errors + full identity) by their (symbol, assetType, currency) key. Failed /
 * identity-less rows are skipped — the commit imports only valid rows (the
 * "skip failed, continue" flow, IMPORT_DESIGN.md §8). */
export function groupRowsByKey(
  rows: StagedImportRow[],
): Map<string, StagedImportRow[]> {
  const map = new Map<string, StagedImportRow[]>();
  for (const row of rows) {
    if (!isCommittableRow(row)) continue;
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
