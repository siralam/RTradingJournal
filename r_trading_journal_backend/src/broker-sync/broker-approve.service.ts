import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AssetType,
  BrokerPendingItem,
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerTargetMode,
  CashflowType,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from '../market-data/stock-asset.service';
import { StockRefreshService } from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { stockListingSymbol } from '../market-data/stock-price-cache';
import type { StockIdentity } from '../market-data/stock-identity.resolver';
import {
  BackfillService,
  PRIME_SYNC_TIMEOUT_MS,
} from '../historical-data/backfill.service';
import {
  applyCashflowToBalance,
  applyFXConversionToBalance,
  applyTransactionToBalance,
  earliestAffectedDay,
  evictNavSnapshotsFrom,
  recomputePositionDenormalized,
} from '../portfolio/write-hooks';
import { Decimal, ZERO } from '../common/decimal';
import {
  BrokerSyncError,
  BrokerValidationError,
  type BrokerValidationErrorCode,
} from './broker-sync.constants';
import {
  BrokerItemResolverService,
  buildNewPositionGroupKey,
  type ResolvedCryptoIdentity,
  type ResolvedStockIdentity,
} from './broker-item-resolver.service';
import type {
  StagedBrokerDraft,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
} from './broker-sync.types';
import type { ApproveBrokerPendingItemsResponseDto } from './dto';

const APPROVE_TX_TIMEOUT_MS = 60_000;
const APPROVE_TX_MAX_WAIT_MS = 10_000;

interface PreparedApprovalItem {
  item: BrokerPendingItem;
  draft: StagedBrokerDraft;
  targetMode: BrokerTargetMode | null;
  targetPositionId: string | null;
  newPositionGroupKey: string | null;
  resolvedStock: ResolvedStockIdentity | null;
  resolvedCrypto: ResolvedCryptoIdentity | null;
  persistResolvedTarget?: boolean;
}

function storedValidationErrors(raw: unknown): BrokerValidationErrorCode[] {
  return Array.isArray(raw) ? (raw as BrokerValidationErrorCode[]) : [];
}

function mergeCurrencyUnconfirmed(
  existingErrors: unknown,
  resolvedErrors: BrokerValidationErrorCode[],
): BrokerValidationErrorCode[] {
  const hadUnconfirmed = storedValidationErrors(existingErrors).includes(
    BrokerValidationError.CURRENCY_UNCONFIRMED,
  );
  if (
    !hadUnconfirmed ||
    resolvedErrors.includes(BrokerValidationError.CURRENCY_UNCONFIRMED)
  ) {
    return resolvedErrors;
  }
  return [...resolvedErrors, BrokerValidationError.CURRENCY_UNCONFIRMED];
}

type PrimeTarget =
  | {
      assetType: typeof AssetType.STOCK;
      ticker: string;
      canonicalSymbol: string | null;
      exchangeId: string | null;
      currency: string;
    }
  | {
      assetType: typeof AssetType.CRYPTO;
      ticker: string;
      cryptoAssetId: string;
      currency: string;
    };

interface CreatedPositionRef {
  id: string;
  ticker: string;
  currency: string;
  assetType: AssetType;
}

@Injectable()
export class BrokerApproveService {
  private readonly logger = new Logger(BrokerApproveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly itemResolver: BrokerItemResolverService,
    private readonly stockAsset: StockAssetService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
    private readonly backfill: BackfillService,
  ) {}

  async approvePendingItems(
    userId: string,
    ids: string[],
  ): Promise<ApproveBrokerPendingItemsResponseDto> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('At least one item id is required.');
    }

    const items = await this.prisma.brokerPendingItem.findMany({
      where: { id: { in: uniqueIds }, userId },
    });
    if (items.length !== uniqueIds.length) {
      throw new NotFoundException('One or more pending items were not found.');
    }

    const nonPendingIds = items
      .filter((i) => i.status !== BrokerPendingItemStatus.PENDING)
      .map((i) => i.id);
    if (nonPendingIds.length > 0) {
      throw new ConflictException({
        errorCode: BrokerSyncError.ITEM_NOT_PENDING,
        message: 'One or more selected items are no longer pending.',
        itemIds: nonPendingIds,
      });
    }

    const validTagIds = await this.loadValidTagIds(userId, items);

    const identityCache = new Map<string, StockIdentity>();
    const cryptoIdentityCache = new Map<
      string,
      ResolvedCryptoIdentity | null
    >();
    const defaultTargetCache = new Map<string, string | null>();
    const prepared: PreparedApprovalItem[] = [];
    const invalidItems: Array<{
      id: string;
      errors: BrokerValidationErrorCode[];
    }> = [];

    for (const item of items) {
      const resolved = await this.itemResolver.resolveAndValidateDraft({
        userId,
        portfolioId: item.portfolioId,
        recordKind: item.recordKind,
        draft: item.draftPayload as unknown as StagedBrokerDraft,
        targetMode: item.targetMode,
        targetPositionId: item.targetPositionId,
        explicitTarget: item.targetMode !== null,
        identityCache,
        cryptoIdentityCache,
        defaultTargetCache,
        validTagIds,
      });
      const validationErrors = mergeCurrencyUnconfirmed(
        item.validationErrors,
        resolved.validationErrors,
      );

      if (validationErrors.length > 0) {
        invalidItems.push({ id: item.id, errors: validationErrors });
      }
      prepared.push({
        item,
        draft: resolved.draft,
        targetMode: resolved.targetMode,
        targetPositionId: resolved.targetPositionId,
        newPositionGroupKey: resolved.newPositionGroupKey,
        resolvedStock: resolved.resolvedStock,
        resolvedCrypto: resolved.resolvedCrypto,
      });
    }

    if (invalidItems.length > 0) {
      throw new BadRequestException({
        errorCode: BrokerSyncError.ITEM_VALIDATION_FAILED,
        message: 'Fix validation errors before approving selected items.',
        items: invalidItems,
      });
    }

    return this.commitPreparedItems(userId, prepared);
  }

  async autoApproveSyncRunItems(
    userId: string,
    syncRunId: string,
  ): Promise<ApproveBrokerPendingItemsResponseDto> {
    const items = await this.prisma.brokerPendingItem.findMany({
      where: {
        userId,
        syncRunId,
        status: BrokerPendingItemStatus.PENDING,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (items.length === 0) {
      return { approvedCount: 0, createdPositionCount: 0 };
    }

    const candidates: BrokerPendingItem[] = [];
    const deferredDividends: BrokerPendingItem[] = [];
    for (const item of items) {
      const errs = storedValidationErrors(item.validationErrors);
      if (errs.length === 0) {
        candidates.push(item);
      } else if (
        item.recordKind === BrokerPendingRecordKind.DIVIDEND &&
        errs.length === 1 &&
        errs[0] === BrokerValidationError.TARGET_POSITION_REQUIRED
      ) {
        deferredDividends.push(item);
      }
    }

    const validTagIds = await this.loadValidTagIds(userId, items);
    const identityCache = new Map<string, StockIdentity>();
    const cryptoIdentityCache = new Map<
      string,
      ResolvedCryptoIdentity | null
    >();
    const defaultTargetCache = new Map<string, string | null>();

    let totalApproved = 0;
    let totalCreatedPositions = 0;

    if (candidates.length > 0) {
      const pass1Prepared: PreparedApprovalItem[] = [];
      for (const item of candidates) {
        const resolved = await this.itemResolver.resolveAndValidateDraft({
          userId,
          portfolioId: item.portfolioId,
          recordKind: item.recordKind,
          draft: item.draftPayload as unknown as StagedBrokerDraft,
          targetMode: item.targetMode,
          targetPositionId: item.targetPositionId,
          explicitTarget: item.targetMode !== null,
          identityCache,
          cryptoIdentityCache,
          defaultTargetCache,
          validTagIds,
        });
        const validationErrors = mergeCurrencyUnconfirmed(
          item.validationErrors,
          resolved.validationErrors,
        );
        if (validationErrors.length > 0) {
          await this.prisma.brokerPendingItem.update({
            where: { id: item.id },
            data: { validationErrors },
          });
          continue;
        }
        pass1Prepared.push({
          item,
          draft: resolved.draft,
          targetMode: resolved.targetMode,
          targetPositionId: resolved.targetPositionId,
          newPositionGroupKey: resolved.newPositionGroupKey,
          resolvedStock: resolved.resolvedStock,
          resolvedCrypto: resolved.resolvedCrypto,
        });
      }

      if (pass1Prepared.length > 0) {
        const pass1Result = await this.commitPreparedItems(
          userId,
          pass1Prepared,
        );
        totalApproved += pass1Result.approvedCount;
        totalCreatedPositions += pass1Result.createdPositionCount;
      }
    }

    // Re-check same-run dividends after pass 1 creates new positions so initial BUY + DIVIDEND can both auto-import.
    if (totalCreatedPositions > 0 && deferredDividends.length > 0) {
      const freshTargetCache = new Map<string, string | null>();
      const pass2Prepared: PreparedApprovalItem[] = [];
      for (const item of deferredDividends) {
        const resolved = await this.itemResolver.resolveAndValidateDraft({
          userId,
          portfolioId: item.portfolioId,
          recordKind: item.recordKind,
          draft: item.draftPayload as unknown as StagedBrokerDraft,
          explicitTarget: false,
          identityCache,
          cryptoIdentityCache,
          defaultTargetCache: freshTargetCache,
          validTagIds,
        });
        const validationErrors = mergeCurrencyUnconfirmed(
          item.validationErrors,
          resolved.validationErrors,
        );
        if (
          validationErrors.length > 0 ||
          resolved.targetMode !== BrokerTargetMode.EXISTING_POSITION ||
          !resolved.targetPositionId
        ) {
          continue;
        }
        pass2Prepared.push({
          item,
          draft: resolved.draft,
          targetMode: resolved.targetMode,
          targetPositionId: resolved.targetPositionId,
          newPositionGroupKey: resolved.newPositionGroupKey,
          resolvedStock: resolved.resolvedStock,
          resolvedCrypto: resolved.resolvedCrypto,
          persistResolvedTarget: true,
        });
      }

      if (pass2Prepared.length > 0) {
        const pass2Result = await this.commitPreparedItems(
          userId,
          pass2Prepared,
        );
        totalApproved += pass2Result.approvedCount;
        totalCreatedPositions += pass2Result.createdPositionCount;
      }
    }

    return {
      approvedCount: totalApproved,
      createdPositionCount: totalCreatedPositions,
    };
  }

  private async loadValidTagIds(
    userId: string,
    items: BrokerPendingItem[],
  ): Promise<Set<string>> {
    const referencedTagIds = new Set<string>();
    for (const item of items) {
      const draft = item.draftPayload as unknown as StagedBrokerDraft;
      for (const tagId of draft.tags ?? []) {
        referencedTagIds.add(tagId);
      }
    }
    return referencedTagIds.size > 0
      ? new Set(
          (
            await this.prisma.tag.findMany({
              where: {
                userId,
                id: { in: [...referencedTagIds] },
                deletedAt: null,
              },
              select: { id: true },
            })
          ).map((t) => t.id),
        )
      : new Set<string>();
  }

  private async commitPreparedItems(
    userId: string,
    prepared: PreparedApprovalItem[],
  ): Promise<ApproveBrokerPendingItemsResponseDto> {
    prepared.sort((a, b) => {
      const diff =
        new Date(a.draft.date).getTime() - new Date(b.draft.date).getTime();
      if (diff !== 0) return diff;
      if (a.item.externalId === b.item.externalId) return 0;
      return a.item.externalId < b.item.externalId ? -1 : 1;
    });

    const { approvedCount, primeTargets } = await this.prisma.$transaction(
      async (tx) => {
        const claimedAt = new Date();
        // Lock and claim rows in id order, matching updatedAt so a concurrent edit cannot commit a stale snapshot.
        const claimOrder = [...prepared].sort((a, b) =>
          a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0,
        );
        for (const entry of claimOrder) {
          const claimed = await tx.brokerPendingItem.updateMany({
            where: {
              id: entry.item.id,
              userId,
              status: BrokerPendingItemStatus.PENDING,
              updatedAt: entry.item.updatedAt,
            },
            data: {
              status: BrokerPendingItemStatus.APPROVED,
              resolvedAt: claimedAt,
            },
          });
          if (claimed.count !== 1) {
            throw new ConflictException({
              errorCode: BrokerSyncError.ITEM_NOT_PENDING,
              message:
                'One or more items were modified, approved, or dismissed.',
            });
          }
        }

        const createdPositionsByGroupKey = new Map<
          string,
          CreatedPositionRef
        >();
        const verifiedPositionsById = new Map<string, CreatedPositionRef>();
        const touchedPositionIds = new Set<string>();
        const datesByPortfolio = new Map<string, Date[]>();
        const newPrimeTargets: PrimeTarget[] = [];

        const verifyLiveTarget = async (
          portfolioId: string,
          targetPositionId: string,
          currency: string,
          itemId: string,
          assetType: AssetType = AssetType.STOCK,
        ): Promise<CreatedPositionRef> => {
          const cacheKey = `${portfolioId}|${targetPositionId}`;
          let target = verifiedPositionsById.get(cacheKey);
          if (!target) {
            const row = await tx.position.findFirst({
              where: {
                id: targetPositionId,
                portfolioId,
                deletedAt: null,
                assetType,
              },
              select: {
                id: true,
                ticker: true,
                currency: true,
                assetType: true,
              },
            });
            if (!row) {
              throw new ConflictException({
                errorCode: BrokerSyncError.TARGET_POSITION_GONE,
                message:
                  'Target position no longer exists or its currency changed.',
                itemId,
              });
            }
            target = row;
            verifiedPositionsById.set(cacheKey, target);
          }
          if (target.currency !== currency || target.assetType !== assetType) {
            throw new ConflictException({
              errorCode: BrokerSyncError.TARGET_POSITION_GONE,
              message:
                'Target position no longer exists or its currency changed.',
              itemId,
            });
          }
          return target;
        };

        const recordDate = (portfolioId: string, date: Date) => {
          const list = datesByPortfolio.get(portfolioId);
          if (list) list.push(date);
          else datesByPortfolio.set(portfolioId, [date]);
        };

        for (const entry of prepared) {
          const { item } = entry;
          const date = new Date(entry.draft.date);
          recordDate(item.portfolioId, date);

          if (item.recordKind === BrokerPendingRecordKind.TRADE) {
            const draft = entry.draft as StagedTradeDraft;
            const assetType =
              draft.assetType === 'CRYPTO' ? AssetType.CRYPTO : AssetType.STOCK;
            const quantity = new Decimal(draft.quantity);
            const price = new Decimal(draft.price);
            const fees = new Decimal(draft.fees);
            let positionRef: CreatedPositionRef;

            if (entry.targetMode === BrokerTargetMode.EXISTING_POSITION) {
              positionRef = await verifyLiveTarget(
                item.portfolioId,
                entry.targetPositionId ?? '',
                draft.currency,
                item.id,
                assetType,
              );
            } else if (assetType === AssetType.CRYPTO) {
              const crypto = entry.resolvedCrypto;
              if (!crypto) {
                throw new ConflictException({
                  errorCode: BrokerSyncError.ITEM_VALIDATION_FAILED,
                  message: `Could not resolve crypto asset for ${draft.symbol}.`,
                  itemId: item.id,
                });
              }
              const groupKey =
                entry.newPositionGroupKey ??
                buildNewPositionGroupKey(
                  crypto.symbol,
                  draft.currency,
                  AssetType.CRYPTO,
                );
              const existingNew = createdPositionsByGroupKey.get(groupKey);
              if (existingNew) {
                positionRef = existingNew;
              } else {
                const created = await tx.position.create({
                  data: {
                    portfolioId: item.portfolioId,
                    ticker: crypto.symbol,
                    assetType: AssetType.CRYPTO,
                    cryptoAssetId: crypto.id,
                    exchange: '',
                    currency: draft.currency,
                    entryDate: date,
                    tags: [],
                  },
                  select: {
                    id: true,
                    ticker: true,
                    cryptoAssetId: true,
                    currency: true,
                    assetType: true,
                  },
                });
                positionRef = {
                  id: created.id,
                  ticker: created.ticker,
                  currency: created.currency,
                  assetType: created.assetType,
                };
                createdPositionsByGroupKey.set(groupKey, positionRef);
                newPrimeTargets.push({
                  assetType: AssetType.CRYPTO,
                  ticker: created.ticker,
                  cryptoAssetId: crypto.id,
                  currency: created.currency,
                });
              }
            } else {
              const stock = entry.resolvedStock;
              if (!stock) {
                throw new ConflictException({
                  errorCode: BrokerSyncError.ITEM_VALIDATION_FAILED,
                  message: `Could not resolve stock identity for ${draft.symbol}.`,
                  itemId: item.id,
                });
              }
              const groupKey =
                entry.newPositionGroupKey ??
                buildNewPositionGroupKey(stock.canonicalSymbol, draft.currency);
              const existingNew = createdPositionsByGroupKey.get(groupKey);
              if (existingNew) {
                positionRef = existingNew;
              } else {
                const created = await tx.position.create({
                  data: {
                    portfolioId: item.portfolioId,
                    ticker: stock.canonicalSymbol,
                    assetType: AssetType.STOCK,
                    exchange: stock.exchangeName,
                    currency: draft.currency,
                    entryDate: date,
                    canonicalSymbol: stock.canonicalSymbol,
                    exchangeId: stock.exchangeId,
                    tags: [],
                  },
                  select: {
                    id: true,
                    ticker: true,
                    canonicalSymbol: true,
                    exchangeId: true,
                    currency: true,
                    assetType: true,
                  },
                });
                positionRef = {
                  id: created.id,
                  ticker: created.ticker,
                  currency: created.currency,
                  assetType: created.assetType,
                };
                createdPositionsByGroupKey.set(groupKey, positionRef);
                newPrimeTargets.push({
                  assetType: AssetType.STOCK,
                  ticker: created.ticker,
                  canonicalSymbol: created.canonicalSymbol,
                  exchangeId: created.exchangeId,
                  currency: created.currency,
                });
              }
            }

            const txn = await tx.transaction.create({
              data: {
                portfolioId: item.portfolioId,
                positionId: positionRef.id,
                type: draft.side as TransactionType,
                ticker: positionRef.ticker,
                assetType,
                date,
                quantity,
                price,
                fees,
                amount: ZERO,
                remarks: draft.remarks ?? null,
                tags: draft.tags ?? [],
              },
              select: { id: true },
            });
            await applyTransactionToBalance(tx, {
              type: draft.side,
              quantity,
              price,
              fees,
              amount: ZERO,
              portfolioId: item.portfolioId,
              currency: positionRef.currency,
            });
            touchedPositionIds.add(positionRef.id);
            await tx.brokerPendingItem.update({
              where: { id: item.id },
              data: {
                committedEntityType: 'TRANSACTION',
                committedEntityId: txn.id,
              },
            });
          } else if (item.recordKind === BrokerPendingRecordKind.DIVIDEND) {
            const draft = entry.draft as StagedDividendDraft;
            const amount = new Decimal(draft.amount);
            if (
              entry.targetMode !== BrokerTargetMode.EXISTING_POSITION ||
              !entry.targetPositionId
            ) {
              throw new ConflictException({
                errorCode: BrokerSyncError.TARGET_POSITION_GONE,
                message:
                  'Target position for dividend no longer exists or its currency changed.',
                itemId: item.id,
              });
            }
            const target = await verifyLiveTarget(
              item.portfolioId,
              entry.targetPositionId,
              draft.currency,
              item.id,
              AssetType.STOCK,
            );

            const txn = await tx.transaction.create({
              data: {
                portfolioId: item.portfolioId,
                positionId: target.id,
                type: TransactionType.DIVIDEND,
                ticker: target.ticker,
                assetType: AssetType.STOCK,
                date,
                quantity: null,
                price: null,
                fees: ZERO,
                amount,
                remarks: draft.remarks ?? null,
                tags: draft.tags ?? [],
              },
              select: { id: true },
            });
            await applyTransactionToBalance(tx, {
              type: TransactionType.DIVIDEND,
              quantity: null,
              price: null,
              fees: ZERO,
              amount,
              portfolioId: item.portfolioId,
              currency: target.currency,
            });
            touchedPositionIds.add(target.id);
            await tx.brokerPendingItem.update({
              where: { id: item.id },
              data: {
                committedEntityType: 'TRANSACTION',
                committedEntityId: txn.id,
                ...(entry.persistResolvedTarget
                  ? {
                      targetMode: entry.targetMode,
                      targetPositionId: entry.targetPositionId,
                      validationErrors: [],
                    }
                  : {}),
              },
            });
          } else if (item.recordKind === BrokerPendingRecordKind.CASHFLOW) {
            const draft = entry.draft as StagedCashflowDraft;
            const amount = new Decimal(draft.amount);
            const row = await tx.cashflow.create({
              data: {
                portfolioId: item.portfolioId,
                type: draft.type as CashflowType,
                date,
                currency: draft.currency,
                amount,
                remarks: draft.remarks ?? null,
                tags: draft.tags ?? [],
              },
              select: { id: true, type: true, amount: true, currency: true },
            });
            await applyCashflowToBalance(tx, {
              portfolioId: item.portfolioId,
              currency: row.currency,
              type: row.type,
              amount,
            });
            await tx.brokerPendingItem.update({
              where: { id: item.id },
              data: {
                committedEntityType: 'CASHFLOW',
                committedEntityId: row.id,
              },
            });
          } else {
            const draft = entry.draft as StagedFxConversionDraft;
            const fromAmount = new Decimal(draft.fromAmount);
            const toAmount = new Decimal(draft.toAmount);
            const transactionCost = new Decimal(draft.transactionCost);
            const row = await tx.fXConversion.create({
              data: {
                portfolioId: item.portfolioId,
                date,
                fromCurrency: draft.fromCurrency,
                fromAmount,
                toCurrency: draft.toCurrency,
                toAmount,
                transactionCost,
                transactionCostCurrency: draft.transactionCostCurrency,
                remarks: draft.remarks ?? null,
                tags: draft.tags ?? [],
              },
              select: {
                id: true,
                fromCurrency: true,
                fromAmount: true,
                toCurrency: true,
                toAmount: true,
                transactionCost: true,
                transactionCostCurrency: true,
              },
            });
            await applyFXConversionToBalance(tx, {
              portfolioId: item.portfolioId,
              fromCurrency: row.fromCurrency,
              fromAmount,
              toCurrency: row.toCurrency,
              toAmount,
              transactionCost,
              transactionCostCurrency: row.transactionCostCurrency,
            });
            await tx.brokerPendingItem.update({
              where: { id: item.id },
              data: {
                committedEntityType: 'FX_CONVERSION',
                committedEntityId: row.id,
              },
            });
          }
        }

        for (const positionId of touchedPositionIds) {
          await recomputePositionDenormalized(tx, positionId);
        }
        for (const [portfolioId, dates] of datesByPortfolio) {
          if (dates.length > 0) {
            await evictNavSnapshotsFrom(
              tx,
              portfolioId,
              earliestAffectedDay(dates),
            );
          }
        }

        return {
          approvedCount: prepared.length,
          primeTargets: newPrimeTargets,
        };
      },
      { timeout: APPROVE_TX_TIMEOUT_MS, maxWait: APPROVE_TX_MAX_WAIT_MS },
    );

    if (primeTargets.length > 0) {
      void this.primeNewAssets(primeTargets);
    }

    return {
      approvedCount,
      createdPositionCount: primeTargets.length,
    };
  }

  private async primeNewAssets(targets: PrimeTarget[]): Promise<void> {
    for (const target of targets) {
      try {
        if (target.assetType === AssetType.CRYPTO) {
          await this.cryptoRefresh.primeCacheForAsset(
            target.ticker,
            target.cryptoAssetId,
          );
          await this.backfill.primeKey('CRYPTO', target.cryptoAssetId, {
            syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS,
          });
        } else {
          await this.stockAsset.registerFromPosition({
            canonicalSymbol: target.canonicalSymbol,
            ticker: target.ticker,
            exchangeId: target.exchangeId,
            currency: target.currency,
          });
          await this.stockRefresh.primeCacheIfMissing(
            target.ticker,
            target.canonicalSymbol,
            'priority-wait',
          );
          await this.backfill.primeKey('STOCK', stockListingSymbol(target), {
            syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS,
          });
        }
      } catch (error) {
        this.logger.warn(
          `Post-approve prime failed for ${target.ticker}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
