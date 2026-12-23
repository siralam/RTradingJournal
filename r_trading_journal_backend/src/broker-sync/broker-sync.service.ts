import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BrokerConnection,
  BrokerConnectionStatus,
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
  BrokerTargetMode,
  Prisma,
} from '@prisma/client';
import { shiftDay, todayUtcDay } from '@rtj/shared';
import { PrismaService } from '../prisma/prisma.service';
import { isoDay } from '../common/nearest-prior-resolver';
import { isValidIsoDay } from '../common/day-param';
import { resolveLocale, type Locale } from '../common/locale';
import { normalizeNumericTicker } from '../common/symbol';
import { NotificationsService } from '../notifications/notifications.service';
import type { StockIdentity } from '../market-data/stock-identity.resolver';
import {
  BrokerSyncError,
  type BrokerSyncErrorCode,
  IBKR_DAILY_OVERLAP_DAYS,
  IBKR_DEFAULT_INITIAL_SYNC_DAYS,
  IBKR_FLEX_MAX_CHUNK_DAYS,
  IBKR_MAX_BULK_YEARS,
  IbkrFlexError,
} from './broker-sync.constants';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerItemResolverService } from './broker-item-resolver.service';
import {
  IbkrFlexApiError,
  IbkrFlexClient,
  splitDateRangeIntoChunks,
} from './ibkr/ibkr-flex.client';
import { parseIbkrActivityXml } from './ibkr/ibkr-flex-xml.parser';
import type {
  StagedBrokerDraft,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
} from './ibkr/ibkr-flex.types';
import {
  mapPendingItemToDto,
  mapSyncRunToDto,
  sanitizeRawPayload,
} from './broker-sync.mappers';
import {
  renderBrokerSyncNewItemsNotification,
  renderBrokerTokenExpiredNotification,
  type BrokerSyncNotificationContent,
} from './templates/broker-sync-notification.template';
import type {
  BrokerPendingItemResponseDto,
  BrokerSyncRunResponseDto,
  DismissBrokerPendingItemsResponseDto,
  ListBrokerPendingItemsQueryDto,
  ListBrokerSyncRunsQueryDto,
  PaginatedBrokerPendingItemsDto,
  PaginatedBrokerSyncRunsDto,
  PendingItemDraftPatchDto,
  TriggerBrokerSyncDto,
  UpdateBrokerPendingItemDto,
} from './dto';

const ALLOWED_DRAFT_KEYS: Readonly<
  Record<BrokerPendingRecordKind, ReadonlySet<string>>
> = {
  [BrokerPendingRecordKind.TRADE]: new Set([
    'date',
    'symbol',
    'side',
    'quantity',
    'price',
    'fees',
    'currency',
    'remarks',
    'tags',
  ]),
  [BrokerPendingRecordKind.DIVIDEND]: new Set([
    'date',
    'symbol',
    'amount',
    'currency',
    'remarks',
    'tags',
  ]),
  [BrokerPendingRecordKind.CASHFLOW]: new Set([
    'date',
    'type',
    'amount',
    'currency',
    'remarks',
    'tags',
  ]),
  [BrokerPendingRecordKind.FX_CONVERSION]: new Set([
    'date',
    'fromCurrency',
    'fromAmount',
    'toCurrency',
    'toAmount',
    'transactionCost',
    'transactionCostCurrency',
    'remarks',
    'tags',
  ]),
};

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function toUtcDateOnly(isoDayStr: string): Date {
  return new Date(`${isoDayStr}T00:00:00.000Z`);
}

export function computeIncrementalSyncWindow(
  lastSyncCursorDate: Date | null,
  now: Date,
): { fromDate: string; toDate: string } {
  const today = todayUtcDay(now);
  const fromDate = lastSyncCursorDate
    ? shiftDay(isoDay(lastSyncCursorDate), -IBKR_DAILY_OVERLAP_DAYS)
    : shiftDay(today, -IBKR_DEFAULT_INITIAL_SYNC_DAYS);
  return {
    fromDate: fromDate <= today ? fromDate : today,
    toDate: today,
  };
}

class SyncXmlParseError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Invalid IBKR Flex XML');
    this.name = 'SyncXmlParseError';
  }
}

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function canonicalizeDraftDate(rawDate: string): string {
  const trimmed = rawDate.trim();
  if (DATE_ONLY_PATTERN.test(trimmed)) {
    return `${trimmed}T12:00:00.000Z`;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString();
}

function normalizeRemarks(
  patchRemarks: string | null | undefined,
  existing: string | null,
): string | null {
  if (patchRemarks === undefined) return existing;
  if (patchRemarks === null) return null;
  const trimmed = patchRemarks.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeTags(
  patchTags: string[] | undefined,
  existing: string[] | undefined,
): string[] | undefined {
  if (patchTags === undefined) return existing;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of patchTags) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

function mergePendingDraft(
  recordKind: BrokerPendingRecordKind,
  existing: StagedBrokerDraft,
  patch: PendingItemDraftPatchDto | undefined,
): { draft: StagedBrokerDraft; identityFieldsChanged: boolean } {
  if (!patch) {
    return { draft: existing, identityFieldsChanged: false };
  }
  const allowed = ALLOWED_DRAFT_KEYS[recordKind];
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && !allowed.has(key)) {
      throw new BadRequestException({
        errorCode: BrokerSyncError.INVALID_DRAFT_FIELD,
        message: `Field "${key}" is not editable for ${recordKind} items.`,
      });
    }
  }

  const remarks = normalizeRemarks(patch.remarks, existing.remarks);
  const tags = normalizeTags(patch.tags, existing.tags);
  const date =
    patch.date !== undefined
      ? canonicalizeDraftDate(patch.date)
      : existing.date;

  switch (recordKind) {
    case BrokerPendingRecordKind.TRADE: {
      const prev = existing as StagedTradeDraft;
      const nextSymbol =
        patch.symbol !== undefined
          ? normalizeNumericTicker(patch.symbol.trim().toUpperCase())
          : prev.symbol;
      const nextCurrency =
        patch.currency !== undefined
          ? patch.currency.trim().toUpperCase()
          : prev.currency;
      const symbolChanged = nextSymbol !== prev.symbol;
      const currencyChanged = nextCurrency !== prev.currency;
      const identityFieldsChanged = symbolChanged || currencyChanged;
      const draft: StagedTradeDraft = {
        ...prev,
        date,
        symbol: nextSymbol,
        listingExchange: identityFieldsChanged ? null : prev.listingExchange,
        side: patch.side ?? prev.side,
        quantity: patch.quantity ?? prev.quantity,
        price: patch.price ?? prev.price,
        fees: patch.fees ?? prev.fees,
        currency: nextCurrency,
        remarks,
        ...(tags !== undefined ? { tags } : {}),
      };
      return {
        draft,
        identityFieldsChanged,
      };
    }
    case BrokerPendingRecordKind.DIVIDEND: {
      const prev = existing as StagedDividendDraft;
      const nextSymbol =
        patch.symbol !== undefined
          ? normalizeNumericTicker(patch.symbol.trim().toUpperCase())
          : prev.symbol;
      const nextCurrency =
        patch.currency !== undefined
          ? patch.currency.trim().toUpperCase()
          : prev.currency;
      const draft: StagedDividendDraft = {
        ...prev,
        date,
        symbol: nextSymbol,
        amount: patch.amount ?? prev.amount,
        currency: nextCurrency,
        remarks,
        ...(tags !== undefined ? { tags } : {}),
      };
      return {
        draft,
        identityFieldsChanged:
          nextSymbol !== prev.symbol || nextCurrency !== prev.currency,
      };
    }
    case BrokerPendingRecordKind.CASHFLOW: {
      const prev = existing as StagedCashflowDraft;
      const draft: StagedCashflowDraft = {
        ...prev,
        date,
        type: patch.type ?? prev.type,
        amount: patch.amount ?? prev.amount,
        currency:
          patch.currency !== undefined
            ? patch.currency.trim().toUpperCase()
            : prev.currency,
        remarks,
        ...(tags !== undefined ? { tags } : {}),
      };
      return { draft, identityFieldsChanged: false };
    }
    case BrokerPendingRecordKind.FX_CONVERSION: {
      const prev = existing as StagedFxConversionDraft;
      const draft: StagedFxConversionDraft = {
        ...prev,
        date,
        fromCurrency:
          patch.fromCurrency !== undefined
            ? patch.fromCurrency.trim().toUpperCase()
            : prev.fromCurrency,
        fromAmount: patch.fromAmount ?? prev.fromAmount,
        toCurrency:
          patch.toCurrency !== undefined
            ? patch.toCurrency.trim().toUpperCase()
            : prev.toCurrency,
        toAmount: patch.toAmount ?? prev.toAmount,
        transactionCost: patch.transactionCost ?? prev.transactionCost,
        transactionCostCurrency:
          patch.transactionCostCurrency !== undefined
            ? patch.transactionCostCurrency.trim().toUpperCase()
            : prev.transactionCostCurrency,
        remarks,
        ...(tags !== undefined ? { tags } : {}),
      };
      return { draft, identityFieldsChanged: false };
    }
  }
}

@Injectable()
export class BrokerSyncService {
  private readonly logger = new Logger(BrokerSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connectionService: BrokerConnectionService,
    private readonly ibkrClient: IbkrFlexClient,
    private readonly itemResolver: BrokerItemResolverService,
    private readonly notifications: NotificationsService,
  ) {}

  async triggerSync(
    userId: string,
    dto: TriggerBrokerSyncDto = {},
  ): Promise<BrokerSyncRunResponseDto> {
    const { connection, token } =
      await this.connectionService.getDecryptedConnectionForSync(userId);

    const now = new Date();
    const { trigger, fromDate, toDate } = this.resolveSyncWindow(
      connection,
      dto,
      now,
    );

    const run = await this.createRunningRun(
      userId,
      connection.id,
      trigger,
      fromDate,
      toDate,
    );

    void this.executeSyncRun(
      userId,
      run.id,
      connection,
      token,
      fromDate,
      toDate,
    ).catch((err: unknown) => {
      this.logger.error(
        `Background IBKR sync failed unexpectedly for run ${run.id}: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return mapSyncRunToDto(run);
  }

  async createRunningRun(
    userId: string,
    connectionId: string,
    trigger: BrokerSyncTrigger,
    fromDate: string,
    toDate: string,
  ) {
    try {
      return await this.prisma.brokerSyncRun.create({
        data: {
          userId,
          connectionId,
          trigger,
          fromDate: toUtcDateOnly(fromDate),
          toDate: toUtcDateOnly(toDate),
          status: BrokerSyncRunStatus.RUNNING,
        },
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException({
          errorCode: BrokerSyncError.SYNC_ALREADY_RUNNING,
          message: 'A broker sync is already running for this connection.',
        });
      }
      throw error;
    }
  }

  async executeSyncRun(
    userId: string,
    runId: string,
    connection: BrokerConnection,
    token: string,
    fromDate: string,
    toDate: string,
    now: Date = new Date(),
  ): Promise<BrokerSyncRunResponseDto> {
    try {
      const chunks = splitDateRangeIntoChunks(
        fromDate,
        toDate,
        IBKR_FLEX_MAX_CHUNK_DAYS,
      );
      const identityCache = new Map<string, StockIdentity>();
      const defaultTargetCache = new Map<string, string | null>();
      const seenExternalIds = new Set<string>();
      let stagedCount = 0;
      let duplicateCount = 0;
      let unsupportedCount = 0;
      const unsupportedBreakdown: Record<string, number> = {};

      if (!connection.flexQueryId) {
        throw new Error('IBKR connection is missing flexQueryId');
      }
      for (const chunk of chunks) {
        const xmlResponses = await this.ibkrClient.fetchActivityXmlForRange(
          token,
          connection.flexQueryId,
          chunk.from,
          chunk.to,
        );
        for (const xml of xmlResponses) {
          let parsed: ReturnType<typeof parseIbkrActivityXml>;
          try {
            parsed = parseIbkrActivityXml(xml, {
              reportTimezone: connection.reportTimezone,
              now,
            });
          } catch (xmlError) {
            throw new SyncXmlParseError(xmlError);
          }
          unsupportedCount += parsed.unsupported.total;
          for (const [key, count] of Object.entries(
            parsed.unsupported.breakdown,
          )) {
            unsupportedBreakdown[key] =
              (unsupportedBreakdown[key] ?? 0) + count;
          }

          const uniqueChunkItems = [];
          for (const item of parsed.items) {
            if (seenExternalIds.has(item.externalId)) {
              duplicateCount += 1;
              continue;
            }
            seenExternalIds.add(item.externalId);
            uniqueChunkItems.push(item);
          }

          if (uniqueChunkItems.length === 0) continue;

          const existingRows = await this.prisma.brokerPendingItem.findMany({
            where: {
              connectionId: connection.id,
              externalId: { in: uniqueChunkItems.map((i) => i.externalId) },
            },
            select: { externalId: true },
          });
          const existingIds = new Set(existingRows.map((r) => r.externalId));

          const rowsToInsert: Prisma.BrokerPendingItemCreateManyInput[] = [];
          for (const item of uniqueChunkItems) {
            if (existingIds.has(item.externalId)) {
              duplicateCount += 1;
              continue;
            }
            const resolved = await this.itemResolver.resolveAndValidateDraft({
              userId,
              portfolioId: connection.portfolioId,
              recordKind: item.recordKind,
              draft: item.draft,
              explicitTarget: false,
              identityCache,
              defaultTargetCache,
              now,
            });
            const validationErrors = [
              ...new Set([
                ...item.validationErrors,
                ...resolved.validationErrors,
              ]),
            ];
            rowsToInsert.push({
              userId,
              portfolioId: connection.portfolioId,
              connectionId: connection.id,
              syncRunId: runId,
              externalId: item.externalId,
              recordKind: item.recordKind,
              status: BrokerPendingItemStatus.PENDING,
              rawPayload: sanitizeRawPayload(
                item.rawPayload,
              ) as unknown as Prisma.InputJsonValue,
              draftPayload: resolved.draft as unknown as Prisma.InputJsonValue,
              targetMode: resolved.targetMode,
              targetPositionId: resolved.targetPositionId,
              newPositionGroupKey: resolved.newPositionGroupKey,
              validationErrors:
                validationErrors as unknown as Prisma.InputJsonValue,
            });
          }

          if (rowsToInsert.length > 0) {
            const inserted = await this.prisma.brokerPendingItem.createMany({
              data: rowsToInsert,
              skipDuplicates: true,
            });
            stagedCount += inserted.count;
            duplicateCount += rowsToInsert.length - inserted.count;
          }
        }
      }

      const existingCursor = connection.lastSyncCursorDate
        ? isoDay(connection.lastSyncCursorDate)
        : null;
      const contiguousWithCursor =
        existingCursor === null || fromDate <= shiftDay(existingCursor, 1);
      const shouldAdvanceCursor =
        contiguousWithCursor &&
        (existingCursor === null || toDate > existingCursor);
      const nextCursor = shouldAdvanceCursor ? toDate : existingCursor;
      const finishedAt = new Date();

      const completedRun = await this.prisma.$transaction(async (tx) => {
        const updatedRun = await tx.brokerSyncRun.update({
          where: { id: runId },
          data: {
            status: BrokerSyncRunStatus.COMPLETED,
            stagedCount,
            duplicateCount,
            unsupportedCount,
            unsupportedBreakdown:
              unsupportedBreakdown as unknown as Prisma.InputJsonValue,
            errorCode: null,
            finishedAt,
          },
        });
        const liveConn = await tx.brokerConnection.findUnique({
          where: { id: connection.id },
          select: { encryptedToken: true, flexQueryId: true },
        });
        if (
          liveConn &&
          liveConn.encryptedToken === connection.encryptedToken &&
          liveConn.flexQueryId === connection.flexQueryId
        ) {
          await tx.brokerConnection.update({
            where: { id: connection.id },
            data: {
              lastSyncedAt: finishedAt,
              ...(nextCursor
                ? { lastSyncCursorDate: toUtcDateOnly(nextCursor) }
                : {}),
              lastSyncStatus: BrokerConnectionStatus.OK,
              lastSyncErrorCode: null,
            },
          });
        }
        return updatedRun;
      });

      if (stagedCount > 0) {
        await this.sendNotification(userId, (locale) =>
          renderBrokerSyncNewItemsNotification(locale, stagedCount),
        );
      }

      return mapSyncRunToDto(completedRun);
    } catch (error) {
      const errorCode: BrokerSyncErrorCode =
        error instanceof IbkrFlexApiError
          ? error.code
          : error instanceof SyncXmlParseError
            ? IbkrFlexError.INVALID_XML
            : BrokerSyncError.SYNC_FAILED;
      this.logger.warn(
        `IBKR sync run ${runId} failed (${errorCode}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      const isTokenExpired = errorCode === IbkrFlexError.TOKEN_EXPIRED;
      const finishedAt = new Date();

      const { updatedRun: failedRun, shouldNotifyTokenExpired } =
        await this.prisma.$transaction(async (tx) => {
          const updatedRun = await tx.brokerSyncRun.update({
            where: { id: runId },
            data: {
              status: BrokerSyncRunStatus.FAILED,
              errorCode,
              finishedAt,
            },
          });
          const liveConn = await tx.brokerConnection.findUnique({
            where: { id: connection.id },
            select: {
              encryptedToken: true,
              flexQueryId: true,
              lastSyncStatus: true,
            },
          });
          const connectionStillMatches =
            liveConn !== null &&
            liveConn.encryptedToken === connection.encryptedToken &&
            liveConn.flexQueryId === connection.flexQueryId;
          if (connectionStillMatches) {
            await tx.brokerConnection.update({
              where: { id: connection.id },
              data: {
                lastSyncStatus: isTokenExpired
                  ? BrokerConnectionStatus.TOKEN_EXPIRED
                  : BrokerConnectionStatus.ERROR,
                lastSyncErrorCode: errorCode,
                ...(isTokenExpired ? { autoSyncEnabled: false } : {}),
              },
            });
          }
          return {
            updatedRun,
            shouldNotifyTokenExpired:
              isTokenExpired &&
              connectionStillMatches &&
              liveConn.lastSyncStatus !== BrokerConnectionStatus.TOKEN_EXPIRED,
          };
        });

      if (shouldNotifyTokenExpired) {
        await this.sendNotification(userId, (locale) =>
          renderBrokerTokenExpiredNotification(locale),
        );
      }

      return mapSyncRunToDto(failedRun);
    }
  }

  async listSyncRuns(
    userId: string,
    query: ListBrokerSyncRunsQueryDto,
  ): Promise<PaginatedBrokerSyncRunsDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;
    const where: Prisma.BrokerSyncRunWhereInput = { userId };

    const [rows, totalItems] = await Promise.all([
      this.prisma.brokerSyncRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.brokerSyncRun.count({ where }),
    ]);

    return {
      data: rows.map(mapSyncRunToDto),
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    };
  }

  async listPendingItems(
    userId: string,
    query: ListBrokerPendingItemsQueryDto,
  ): Promise<PaginatedBrokerPendingItemsDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const skip = (page - 1) * pageSize;
    const where: Prisma.BrokerPendingItemWhereInput = {
      userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.recordKind ? { recordKind: query.recordKind } : {}),
      ...(query.syncRunId ? { syncRunId: query.syncRunId } : {}),
      ...(query.hasErrors === true
        ? { NOT: { validationErrors: { equals: [] } } }
        : query.hasErrors === false
          ? { validationErrors: { equals: [] } }
          : {}),
    };

    const [rows, totalItems] = await Promise.all([
      this.prisma.brokerPendingItem.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.brokerPendingItem.count({ where }),
    ]);

    return {
      data: rows.map(mapPendingItemToDto),
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    };
  }

  async updatePendingItem(
    userId: string,
    id: string,
    dto: UpdateBrokerPendingItemDto,
  ): Promise<BrokerPendingItemResponseDto> {
    const existing = await this.prisma.brokerPendingItem.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException(`Pending broker item "${id}" not found.`);
    }
    if (existing.status !== BrokerPendingItemStatus.PENDING) {
      throw new ConflictException({
        errorCode: BrokerSyncError.ITEM_NOT_PENDING,
        message: 'Only pending items can be edited.',
      });
    }

    const { draft, identityFieldsChanged } = mergePendingDraft(
      existing.recordKind,
      existing.draftPayload as unknown as StagedBrokerDraft,
      dto.draft,
    );

    const targetInput = this.resolveTargetPatch(
      existing.recordKind,
      existing.targetMode,
      existing.targetPositionId,
      dto,
      identityFieldsChanged,
    );

    const resolved = await this.itemResolver.resolveAndValidateDraft({
      userId,
      portfolioId: existing.portfolioId,
      recordKind: existing.recordKind,
      draft,
      ...targetInput,
    });

    const updatedCount = await this.prisma.brokerPendingItem.updateMany({
      where: { id, userId, status: BrokerPendingItemStatus.PENDING },
      data: {
        draftPayload: resolved.draft as unknown as Prisma.InputJsonValue,
        targetMode: resolved.targetMode,
        targetPositionId: resolved.targetPositionId,
        newPositionGroupKey: resolved.newPositionGroupKey,
        validationErrors:
          resolved.validationErrors as unknown as Prisma.InputJsonValue,
      },
    });
    if (updatedCount.count === 0) {
      throw new ConflictException({
        errorCode: BrokerSyncError.ITEM_NOT_PENDING,
        message: 'Item is no longer pending.',
      });
    }

    const updated = await this.prisma.brokerPendingItem.findFirstOrThrow({
      where: { id, userId },
    });
    return mapPendingItemToDto(updated);
  }

  async dismissPendingItems(
    userId: string,
    ids: string[],
  ): Promise<DismissBrokerPendingItemsResponseDto> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('At least one item id is required.');
    }

    const owned = await this.prisma.brokerPendingItem.findMany({
      where: { id: { in: uniqueIds }, userId },
      select: { id: true },
    });
    if (owned.length !== uniqueIds.length) {
      throw new NotFoundException('One or more pending items were not found.');
    }

    const result = await this.prisma.brokerPendingItem.updateMany({
      where: {
        id: { in: uniqueIds },
        userId,
        status: BrokerPendingItemStatus.PENDING,
      },
      data: {
        status: BrokerPendingItemStatus.DISMISSED,
        resolvedAt: new Date(),
      },
    });
    return { dismissedCount: result.count };
  }

  async restorePendingItem(
    userId: string,
    id: string,
  ): Promise<BrokerPendingItemResponseDto> {
    const existing = await this.prisma.brokerPendingItem.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException(`Pending broker item "${id}" not found.`);
    }
    if (existing.status !== BrokerPendingItemStatus.DISMISSED) {
      throw new ConflictException({
        errorCode: BrokerSyncError.ITEM_NOT_PENDING,
        message: 'Only dismissed items can be restored.',
      });
    }

    const resolved = await this.itemResolver.resolveAndValidateDraft({
      userId,
      portfolioId: existing.portfolioId,
      recordKind: existing.recordKind,
      draft: existing.draftPayload as unknown as StagedBrokerDraft,
      targetMode: existing.targetMode,
      targetPositionId: existing.targetPositionId,
      explicitTarget: existing.targetMode !== null,
    });

    const updated = await this.prisma.brokerPendingItem.updateMany({
      where: { id, userId, status: BrokerPendingItemStatus.DISMISSED },
      data: {
        status: BrokerPendingItemStatus.PENDING,
        resolvedAt: null,
        draftPayload: resolved.draft as unknown as Prisma.InputJsonValue,
        targetMode: resolved.targetMode,
        targetPositionId: resolved.targetPositionId,
        newPositionGroupKey: resolved.newPositionGroupKey,
        validationErrors:
          resolved.validationErrors as unknown as Prisma.InputJsonValue,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        errorCode: BrokerSyncError.ITEM_NOT_PENDING,
        message: 'Item is no longer dismissed.',
      });
    }

    const restored = await this.prisma.brokerPendingItem.findFirstOrThrow({
      where: { id, userId },
    });
    return mapPendingItemToDto(restored);
  }

  private resolveSyncWindow(
    connection: BrokerConnection,
    dto: TriggerBrokerSyncDto,
    now: Date,
  ): { trigger: BrokerSyncTrigger; fromDate: string; toDate: string } {
    const today = todayUtcDay(now);
    const hasFrom = dto.fromDate !== undefined;
    const hasTo = dto.toDate !== undefined;

    if (hasFrom || hasTo) {
      if (
        !hasFrom ||
        !hasTo ||
        !isValidIsoDay(dto.fromDate!) ||
        !isValidIsoDay(dto.toDate!) ||
        dto.fromDate! > dto.toDate! ||
        dto.toDate! > today
      ) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.INVALID_DATE_RANGE,
          message:
            'Both fromDate and toDate must be valid YYYY-MM-DD dates with fromDate <= toDate <= today (UTC).',
        });
      }
      const minFrom = new Date(
        Date.UTC(
          now.getUTCFullYear() - IBKR_MAX_BULK_YEARS,
          now.getUTCMonth(),
          now.getUTCDate(),
        ),
      )
        .toISOString()
        .slice(0, 10);
      if (dto.fromDate! < minFrom) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.DATE_RANGE_TOO_LONG,
          message: `IBKR bulk sync cannot go back more than ${IBKR_MAX_BULK_YEARS} years (earliest: ${minFrom}).`,
        });
      }
      return {
        trigger: BrokerSyncTrigger.BULK_PERIOD,
        fromDate: dto.fromDate!,
        toDate: dto.toDate!,
      };
    }

    const { fromDate, toDate } = computeIncrementalSyncWindow(
      connection.lastSyncCursorDate,
      now,
    );
    return {
      trigger: BrokerSyncTrigger.MANUAL,
      fromDate,
      toDate,
    };
  }

  private async sendNotification(
    userId: string,
    render: (locale: Locale) => BrokerSyncNotificationContent,
  ): Promise<void> {
    try {
      const settings = await this.prisma.userSettings.findUnique({
        where: { userId },
        select: { preferredLanguage: true },
      });
      const locale = resolveLocale(settings?.preferredLanguage);
      await this.notifications.createForUser(userId, render(locale));
    } catch (error) {
      this.logger.warn(
        `Failed to create broker sync notification for ${userId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private resolveTargetPatch(
    recordKind: BrokerPendingRecordKind,
    existingMode: BrokerTargetMode | null,
    existingPositionId: string | null,
    dto: UpdateBrokerPendingItemDto,
    identityFieldsChanged: boolean,
  ): {
    targetMode: BrokerTargetMode | null;
    targetPositionId: string | null;
    explicitTarget: boolean;
  } {
    const hasTargetPatch =
      dto.targetMode !== undefined || dto.targetPositionId !== undefined;
    if (hasTargetPatch) {
      if (
        recordKind !== BrokerPendingRecordKind.TRADE &&
        recordKind !== BrokerPendingRecordKind.DIVIDEND
      ) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.INVALID_DRAFT_FIELD,
          message: `Position target is not editable for ${recordKind} items.`,
        });
      }
      if (dto.targetMode === BrokerTargetMode.CREATE_NEW) {
        return {
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          explicitTarget: true,
        };
      }
      if (dto.targetMode === BrokerTargetMode.EXISTING_POSITION) {
        return {
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId:
            dto.targetPositionId !== undefined
              ? dto.targetPositionId
              : existingPositionId,
          explicitTarget: true,
        };
      }
      if (dto.targetPositionId === null) {
        if (recordKind === BrokerPendingRecordKind.DIVIDEND) {
          return {
            targetMode: null,
            targetPositionId: null,
            explicitTarget: false,
          };
        }
        return {
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          explicitTarget: true,
        };
      }
      return {
        targetMode: BrokerTargetMode.EXISTING_POSITION,
        targetPositionId: dto.targetPositionId ?? null,
        explicitTarget: true,
      };
    }

    if (identityFieldsChanged) {
      return {
        targetMode: null,
        targetPositionId: null,
        explicitTarget: false,
      };
    }

    return {
      targetMode: existingMode,
      targetPositionId: existingPositionId,
      explicitTarget: existingMode !== null,
    };
  }
}
