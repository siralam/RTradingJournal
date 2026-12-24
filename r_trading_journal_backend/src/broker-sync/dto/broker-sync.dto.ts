import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BrokerPendingItemStatus,
  BrokerPendingRecordKind,
  BrokerProvider,
  BrokerSyncRunStatus,
  BrokerSyncTrigger,
  BrokerTargetMode,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationMetadata } from '../../common/dto/pagination.dto';
import {
  MAX_BROKER_PENDING_ITEMS_PAGE_SIZE,
  MAX_BROKER_SYNC_RUNS_PAGE_SIZE,
} from '../../common/pagination.constants';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import {
  BROKER_BATCH_IDS_MAX_COUNT,
  BROKER_PENDING_REMARKS_MAX_LENGTH,
  BROKER_PENDING_TAGS_MAX_COUNT,
  type BrokerValidationErrorCode,
} from '../broker-sync.constants';
import type { BrokerRawPayload, StagedBrokerDraft } from '../broker-sync.types';

const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class TriggerBrokerSyncDto {
  @ApiPropertyOptional({
    description: 'UTC start date (YYYY-MM-DD) for bulk period sync.',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DAY_PATTERN, { message: 'fromDate must be YYYY-MM-DD' })
  fromDate?: string;

  @ApiPropertyOptional({
    description: 'UTC end date (YYYY-MM-DD) for bulk period sync.',
    example: '2026-12-22',
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DAY_PATTERN, { message: 'toDate must be YYYY-MM-DD' })
  toDate?: string;
}

export class ListBrokerSyncRunsQueryDto {
  @ApiPropertyOptional({ enum: BrokerProvider })
  @IsOptional()
  @IsEnum(BrokerProvider)
  provider?: BrokerProvider;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    default: 20,
    minimum: 1,
    maximum: MAX_BROKER_SYNC_RUNS_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_BROKER_SYNC_RUNS_PAGE_SIZE)
  pageSize: number = 20;
}

export class ListBrokerPendingItemsQueryDto {
  @ApiPropertyOptional({ enum: BrokerProvider })
  @IsOptional()
  @IsEnum(BrokerProvider)
  provider?: BrokerProvider;

  @ApiPropertyOptional({ enum: BrokerPendingItemStatus })
  @IsOptional()
  @IsEnum(BrokerPendingItemStatus)
  status?: BrokerPendingItemStatus;

  @ApiPropertyOptional({ enum: BrokerPendingRecordKind })
  @IsOptional()
  @IsEnum(BrokerPendingRecordKind)
  recordKind?: BrokerPendingRecordKind;

  @ApiPropertyOptional({ description: 'Filter to a single sync run UUID.' })
  @IsOptional()
  @IsUUID()
  syncRunId?: string;

  @ApiPropertyOptional({
    description: 'When true, return only items with validation errors.',
    type: Boolean,
  })
  @IsOptional()
  // Read the raw query value because global enableImplicitConversion coerces "false" to true before @Transform runs.
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
    const raw = obj[key];
    if (raw === 'true' || raw === true) return true;
    if (raw === 'false' || raw === false) return false;
    return raw;
  })
  @IsIn([true, false])
  hasErrors?: boolean;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    default: 50,
    minimum: 1,
    maximum: MAX_BROKER_PENDING_ITEMS_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_BROKER_PENDING_ITEMS_PAGE_SIZE)
  pageSize: number = 50;
}

export class PendingItemDraftPatchDto {
  @ApiPropertyOptional({ example: '2026-12-20T14:30:00.000Z' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ example: 'AAPL' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  symbol?: string;

  @ApiPropertyOptional({ enum: ['BUY', 'SELL'] })
  @IsOptional()
  @IsIn(['BUY', 'SELL'])
  side?: 'BUY' | 'SELL';

  @ApiPropertyOptional({ type: String, example: '10' })
  @IsOptional()
  @IsDecimalString()
  quantity?: string;

  @ApiPropertyOptional({ type: String, example: '190.5' })
  @IsOptional()
  @IsDecimalString()
  price?: string;

  @ApiPropertyOptional({ type: String, example: '1' })
  @IsOptional()
  @IsDecimalString()
  fees?: string;

  @ApiPropertyOptional({ enum: ['DEPOSIT', 'WITHDRAWAL', 'COST', 'PROFIT'] })
  @IsOptional()
  @IsIn(['DEPOSIT', 'WITHDRAWAL', 'COST', 'PROFIT'])
  type?: 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';

  @ApiPropertyOptional({ type: String, example: '100' })
  @IsOptional()
  @IsDecimalString()
  amount?: string;

  @ApiPropertyOptional({ enum: SUPPORTED_CURRENCIES })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @ApiPropertyOptional({ enum: SUPPORTED_CURRENCIES })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  fromCurrency?: string;

  @ApiPropertyOptional({ type: String, example: '1000' })
  @IsOptional()
  @IsDecimalString()
  fromAmount?: string;

  @ApiPropertyOptional({ enum: SUPPORTED_CURRENCIES })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  toCurrency?: string;

  @ApiPropertyOptional({ type: String, example: '7800' })
  @IsOptional()
  @IsDecimalString()
  toAmount?: string;

  @ApiPropertyOptional({ type: String, example: '2' })
  @IsOptional()
  @IsDecimalString()
  transactionCost?: string;

  @ApiPropertyOptional({ enum: SUPPORTED_CURRENCIES })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  transactionCostCurrency?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: BROKER_PENDING_REMARKS_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(BROKER_PENDING_REMARKS_MAX_LENGTH)
  remarks?: string | null;

  @ApiPropertyOptional({
    type: [String],
    maxItems: BROKER_PENDING_TAGS_MAX_COUNT,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(BROKER_PENDING_TAGS_MAX_COUNT)
  @IsUUID('all', { each: true })
  tags?: string[];
}

export class UpdateBrokerPendingItemDto {
  @ApiPropertyOptional({ type: PendingItemDraftPatchDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PendingItemDraftPatchDto)
  draft?: PendingItemDraftPatchDto;

  @ApiPropertyOptional({ enum: BrokerTargetMode })
  @IsOptional()
  @IsEnum(BrokerTargetMode)
  targetMode?: BrokerTargetMode;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Target position UUID. Pass null to clear (CREATE_NEW for TRADE; re-auto-match for DIVIDEND).',
  })
  @IsOptional()
  @IsUUID()
  targetPositionId?: string | null;
}

export class BrokerPendingItemIdsDto {
  @ApiProperty({ type: [String], maxItems: BROKER_BATCH_IDS_MAX_COUNT })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BROKER_BATCH_IDS_MAX_COUNT)
  @IsUUID('all', { each: true })
  ids: string[];
}

export class BrokerSyncRunResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  connectionId: string;

  @ApiProperty({ enum: BrokerProvider })
  provider: BrokerProvider;

  @ApiProperty({ enum: BrokerSyncTrigger })
  trigger: BrokerSyncTrigger;

  @ApiProperty({ example: '2026-12-01' })
  fromDate: string;

  @ApiProperty({ example: '2026-12-22' })
  toDate: string;

  @ApiProperty({ enum: BrokerSyncRunStatus })
  status: BrokerSyncRunStatus;

  @ApiProperty({ type: Number, nullable: true })
  stagedCount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  autoApprovedCount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  duplicateCount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  unsupportedCount: number | null;

  @ApiProperty({ type: Object, nullable: true })
  unsupportedBreakdown: Record<string, number> | null;

  @ApiProperty({ type: String, nullable: true })
  errorCode: string | null;

  @ApiProperty({ type: String, nullable: true })
  errorDetail: string | null;

  @ApiProperty()
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  finishedAt: string | null;
}

export class PaginatedBrokerSyncRunsDto {
  @ApiProperty({ type: [BrokerSyncRunResponseDto] })
  data: BrokerSyncRunResponseDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}

export class BrokerPendingItemResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  connectionId: string;

  @ApiProperty({ enum: BrokerProvider })
  provider: BrokerProvider;

  @ApiProperty({ type: String, nullable: true })
  syncRunId: string | null;

  @ApiProperty()
  externalId: string;

  @ApiProperty({ enum: BrokerPendingRecordKind })
  recordKind: BrokerPendingRecordKind;

  @ApiProperty({ enum: BrokerPendingItemStatus })
  status: BrokerPendingItemStatus;

  @ApiProperty({ type: Object })
  rawPayload: BrokerRawPayload;

  @ApiProperty({ type: Object })
  draftPayload: StagedBrokerDraft;

  @ApiProperty({ enum: BrokerTargetMode, nullable: true })
  targetMode: BrokerTargetMode | null;

  @ApiProperty({ type: String, nullable: true })
  targetPositionId: string | null;

  @ApiProperty({ type: String, nullable: true })
  newPositionGroupKey: string | null;

  @ApiProperty({ type: [String] })
  validationErrors: BrokerValidationErrorCode[];

  @ApiProperty({ type: String, nullable: true })
  committedEntityType: string | null;

  @ApiProperty({ type: String, nullable: true })
  committedEntityId: string | null;

  @ApiProperty({ type: String, nullable: true })
  resolvedAt: string | null;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;
}

export class PaginatedBrokerPendingItemsDto {
  @ApiProperty({ type: [BrokerPendingItemResponseDto] })
  data: BrokerPendingItemResponseDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}

export class ApproveBrokerPendingItemsResponseDto {
  @ApiProperty({ example: 3 })
  approvedCount: number;

  @ApiProperty({ example: 1 })
  createdPositionCount: number;
}

export class DismissBrokerPendingItemsResponseDto {
  @ApiProperty({ example: 2 })
  dismissedCount: number;
}
