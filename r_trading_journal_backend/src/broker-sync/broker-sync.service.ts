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
  BrokerProvider,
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
  BROKER_SYNC_ERROR_DETAIL_MAX_LENGTH,
  BrokerSyncError,
  BrokerValidationError,
  type BrokerValidationErrorCode,
} from './broker-sync.constants';
import type { BrokerSyncAdapter } from './broker-sync-adapter.interface';
import { BrokerConnectionService } from './broker-connection.service';
import { BrokerApproveService } from './broker-approve.service';
import {
  BrokerItemResolverService,
  type ResolvedCryptoIdentity,
} from './broker-item-resolver.service';
import {
  latestSettledIbkrDay,
  splitDateRangeIntoChunks,
} from './ibkr/ibkr-flex.client';
import { IbkrSyncAdapter } from './ibkr/ibkr-sync.adapter';
import { FutuSyncAdapter } from './futu/futu-sync.adapter';
import type {
  StagedBrokerDraft,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
} from './broker-sync.types';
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

function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
}

function connectionSnapshotMatches(
  liveConn: {
    encryptedToken: string;
    flexQueryId: string | null;
    providerConfig: Prisma.JsonValue;
  } | null,
  original: BrokerConnection,
): boolean {
  return (
    liveConn !== null &&
    liveConn.encryptedToken === original.encryptedToken &&
    liveConn.flexQueryId === original.flexQueryId &&
    canonicalizeJson(liveConn.providerConfig) ===
      canonicalizeJson(original.providerConfig)
  );
}

function preserveCurrencyUnconfirmed(
  existingErrors: unknown,
  nextErrors: BrokerValidationErrorCode[],
  currencyConfirmed: boolean,
): BrokerValidationErrorCode[] {
  const hadUnconfirmed =
    Array.isArray(existingErrors) &&
    existingErrors.includes(BrokerValidationError.CURRENCY_UNCONFIRMED);
  if (!hadUnconfirmed || currencyConfirmed) {
    return nextErrors;
  }
  return [
    ...new Set([...nextErrors, BrokerValidationError.CURRENCY_UNCONFIRMED]),
  ];
}

export function latestDefaultSyncDay(
  provider: BrokerProvider,
  now: Date,
): string {
  return provider === BrokerProvider.IBKR
    ? latestSettledIbkrDay(now)
    : todayUtcDay(now);
}

export function computeIncrementalSyncWindow(
  lastSyncCursorDate: Date,
  now: Date,
  provider: BrokerProvider = BrokerProvider.IBKR,
): { fromDate: string; toDate: string } {
  const toDate = latestDefaultSyncDay(provider, now);
  const cursorDay = isoDay(lastSyncCursorDate);
  return {
    fromDate: cursorDay <= toDate ? cursorDay : toDate,
    toDate,
  };
}

function sanitizeErrorDetail(raw: string): string | null {
  const collapsed = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return null;
  return collapsed.slice(0, BROKER_SYNC_ERROR_DETAIL_MAX_LENGTH);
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
      const isCrypto = prev.assetType === 'CRYPTO';
      const nextSymbol =
        patch.symbol !== undefined
          ? isCrypto
            ? patch.symbol.trim().toUpperCase()
            : normalizeNumericTicker(patch.symbol.trim().toUpperCase())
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
  private readonly adapters: Map<BrokerProvider, BrokerSyncAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly connectionService: BrokerConnectionService,
    private readonly itemResolver: BrokerItemResolverService,
    private readonly approveService: BrokerApproveService,
    private readonly notifications: NotificationsService,
    ibkrAdapter: IbkrSyncAdapter,
    futuAdapter: FutuSyncAdapter,
  ) {
    this.adapters = new Map<BrokerProvider, BrokerSyncAdapter>([
      [ibkrAdapter.provider, ibkrAdapter],
      [futuAdapter.provider, futuAdapter],
    ]);
  }

  async triggerSync(
    userId: string,
    provider: BrokerProvider = BrokerProvider.IBKR,
    dto: TriggerBrokerSyncDto = {},
  ): Promise<BrokerSyncRunResponseDto> {
    const { connection, token } =
      await this.connectionService.getDecryptedConnectionForSync(
        userId,
        provider,
      );
    const adapter = this.getAdapter(connection.provider);

    const now = new Date();
    const { trigger, fromDate, toDate } = this.resolveSyncWindow(
      connection,
      adapter,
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
        `Background ${connection.provider} sync failed unexpectedly for run ${run.id}: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return mapSyncRunToDto(run, connection.provider);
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
    decryptedCredential: string,
    fromDate: string,
    toDate: string,
    now: Date = new Date(),
  ): Promise<BrokerSyncRunResponseDto> {
    const adapter = this.getAdapter(connection.provider);
    const runStartedMs = Date.now();
    try {
      const chunks = splitDateRangeIntoChunks(
        fromDate,
        toDate,
        adapter.maxChunkDays,
      );
      this.logger.log(
        `Starting ${connection.provider} sync run ${runId} (${fromDate}..${toDate}, ${chunks.length} chunk(s))`,
      );
      const identityCache = new Map<string, StockIdentity>();
      const cryptoIdentityCache = new Map<
        string,
        ResolvedCryptoIdentity | null
      >();
      const defaultTargetCache = new Map<string, string | null>();
      const seenExternalIds = new Set<string>();
      let stagedCount = 0;
      let duplicateCount = 0;
      let unsupportedCount = 0;
      const unsupportedBreakdown: Record<string, number> = {};

      for (const chunk of chunks) {
        const activities = await adapter.fetchActivityForRange({
          decryptedCredential,
          flexQueryId: connection.flexQueryId,
          providerConfig: connection.providerConfig,
          fromDate: chunk.from,
          toDate: chunk.to,
          reportTimezone: connection.reportTimezone,
          now,
        });
        for (const parsed of activities) {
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
              cryptoIdentityCache,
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

      let autoApprovedCount = 0;
      if (stagedCount > 0) {
        const preApproveConn = await this.prisma.brokerConnection.findUnique({
          where: { id: connection.id },
          select: {
            encryptedToken: true,
            flexQueryId: true,
            providerConfig: true,
            autoApproveEnabled: true,
          },
        });
        if (
          connectionSnapshotMatches(preApproveConn, connection) &&
          preApproveConn?.autoApproveEnabled === true
        ) {
          try {
            const approved = await this.approveService.autoApproveSyncRunItems(
              userId,
              runId,
            );
            autoApprovedCount = approved.approvedCount;
          } catch (error) {
            this.logger.error(
              `Auto-approve failed for ${connection.provider} sync run ${runId}; items left pending: ` +
                `${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }

      const remainingStagedCount = Math.max(0, stagedCount - autoApprovedCount);
      const finishedAt = new Date();

      const completedRun = await this.prisma.$transaction(async (tx) => {
        const updatedRun = await tx.brokerSyncRun.update({
          where: { id: runId },
          data: {
            status: BrokerSyncRunStatus.COMPLETED,
            stagedCount: remainingStagedCount,
            autoApprovedCount,
            duplicateCount,
            unsupportedCount,
            unsupportedBreakdown:
              unsupportedBreakdown as unknown as Prisma.InputJsonValue,
            errorCode: null,
            errorDetail: null,
            finishedAt,
          },
        });
        const liveConn = await tx.brokerConnection.findUnique({
          where: { id: connection.id },
          select: {
            encryptedToken: true,
            flexQueryId: true,
            providerConfig: true,
          },
        });
        if (connectionSnapshotMatches(liveConn, connection)) {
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

      this.logger.log(
        `Completed ${connection.provider} sync run ${runId} (${fromDate}..${toDate}) in ${Date.now() - runStartedMs}ms: staged=${remainingStagedCount}, autoApproved=${autoApprovedCount}, duplicates=${duplicateCount}, unsupported=${unsupportedCount}`,
      );

      if (remainingStagedCount > 0 || autoApprovedCount > 0) {
        await this.sendNotification(userId, (locale) =>
          renderBrokerSyncNewItemsNotification(
            locale,
            remainingStagedCount,
            connection.provider,
            autoApprovedCount,
          ),
        );
      }

      return mapSyncRunToDto(completedRun, connection.provider);
    } catch (error) {
      const { errorCode, message, isTokenExpired } =
        adapter.mapSyncError(error);
      const errorDetail = sanitizeErrorDetail(message);
      this.logger.warn(
        `${connection.provider} sync run ${runId} (${fromDate}..${toDate}) failed (${errorCode}): ${errorDetail ?? message}`,
      );
      const finishedAt = new Date();

      const { updatedRun: failedRun, shouldNotifyTokenExpired } =
        await this.prisma.$transaction(async (tx) => {
          const updatedRun = await tx.brokerSyncRun.update({
            where: { id: runId },
            data: {
              status: BrokerSyncRunStatus.FAILED,
              errorCode,
              errorDetail,
              finishedAt,
            },
          });
          const liveConn = await tx.brokerConnection.findUnique({
            where: { id: connection.id },
            select: {
              encryptedToken: true,
              flexQueryId: true,
              providerConfig: true,
              lastSyncStatus: true,
            },
          });
          const connectionStillMatches = connectionSnapshotMatches(
            liveConn,
            connection,
          );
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
              liveConn!.lastSyncStatus !== BrokerConnectionStatus.TOKEN_EXPIRED,
          };
        });

      if (shouldNotifyTokenExpired) {
        await this.sendNotification(userId, (locale) =>
          renderBrokerTokenExpiredNotification(locale, connection.provider),
        );
      }

      return mapSyncRunToDto(failedRun, connection.provider);
    }
  }

  async listSyncRuns(
    userId: string,
    query: ListBrokerSyncRunsQueryDto,
  ): Promise<PaginatedBrokerSyncRunsDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const skip = (page - 1) * pageSize;
    const where: Prisma.BrokerSyncRunWhereInput = {
      userId,
      ...(query.provider ? { connection: { provider: query.provider } } : {}),
    };

    const [rows, totalItems] = await Promise.all([
      this.prisma.brokerSyncRun.findMany({
        where,
        include: { connection: { select: { provider: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.brokerSyncRun.count({ where }),
    ]);

    return {
      data: rows.map((row) => mapSyncRunToDto(row)),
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
      ...(query.provider ? { connection: { provider: query.provider } } : {}),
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
        include: { connection: { select: { provider: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.brokerPendingItem.count({ where }),
    ]);

    return {
      data: rows.map((row) => mapPendingItemToDto(row)),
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
      include: { connection: { select: { provider: true } } },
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

    const isCashLogKind =
      existing.recordKind === BrokerPendingRecordKind.CASHFLOW ||
      existing.recordKind === BrokerPendingRecordKind.DIVIDEND;
    const currencyConfirmed =
      isCashLogKind && dto.draft?.currency !== undefined;
    const validationErrors = preserveCurrencyUnconfirmed(
      existing.validationErrors,
      resolved.validationErrors,
      currencyConfirmed,
    );

    const updatedCount = await this.prisma.brokerPendingItem.updateMany({
      where: { id, userId, status: BrokerPendingItemStatus.PENDING },
      data: {
        draftPayload: resolved.draft as unknown as Prisma.InputJsonValue,
        targetMode: resolved.targetMode,
        targetPositionId: resolved.targetPositionId,
        newPositionGroupKey: resolved.newPositionGroupKey,
        validationErrors: validationErrors as unknown as Prisma.InputJsonValue,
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
      include: { connection: { select: { provider: true } } },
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
      include: { connection: { select: { provider: true } } },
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
    const validationErrors = preserveCurrencyUnconfirmed(
      existing.validationErrors,
      resolved.validationErrors,
      false,
    );

    const updated = await this.prisma.brokerPendingItem.updateMany({
      where: { id, userId, status: BrokerPendingItemStatus.DISMISSED },
      data: {
        status: BrokerPendingItemStatus.PENDING,
        resolvedAt: null,
        draftPayload: resolved.draft as unknown as Prisma.InputJsonValue,
        targetMode: resolved.targetMode,
        targetPositionId: resolved.targetPositionId,
        newPositionGroupKey: resolved.newPositionGroupKey,
        validationErrors: validationErrors as unknown as Prisma.InputJsonValue,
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
      include: { connection: { select: { provider: true } } },
    });
    return mapPendingItemToDto(restored);
  }

  private getAdapter(provider: BrokerProvider): BrokerSyncAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) {
      throw new Error(`No sync adapter registered for provider ${provider}`);
    }
    return adapter;
  }

  private resolveSyncWindow(
    connection: BrokerConnection,
    adapter: BrokerSyncAdapter,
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
          now.getUTCFullYear() - adapter.maxBulkYears,
          now.getUTCMonth(),
          now.getUTCDate(),
        ),
      )
        .toISOString()
        .slice(0, 10);
      if (dto.fromDate! < minFrom) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.DATE_RANGE_TOO_LONG,
          message: `${connection.provider} bulk sync cannot go back more than ${adapter.maxBulkYears} years (earliest: ${minFrom}).`,
        });
      }
      return {
        trigger: BrokerSyncTrigger.BULK_PERIOD,
        fromDate: dto.fromDate!,
        toDate: dto.toDate!,
      };
    }

    if (!connection.lastSyncCursorDate) {
      throw new BadRequestException({
        errorCode: BrokerSyncError.INITIAL_SYNC_RANGE_REQUIRED,
        message:
          'No previous successful sync found. Specify fromDate and toDate for the initial sync.',
      });
    }

    const { fromDate, toDate } = computeIncrementalSyncWindow(
      connection.lastSyncCursorDate,
      now,
      connection.provider,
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
