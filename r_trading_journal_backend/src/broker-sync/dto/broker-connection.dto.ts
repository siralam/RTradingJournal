import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BrokerConnectionStatus, BrokerProvider } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsIanaTimezone } from '../../common/validators/is-iana-timezone.validator';
import {
  BROKER_FLEX_QUERY_ID_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MIN_LENGTH,
} from '../broker-sync.constants';

const FLEX_QUERY_ID_PATTERN = /^[0-9A-Za-z_-]{1,64}$/;
const NO_WHITESPACE_PATTERN = /^\S+$/;

export class UpsertIbkrConnectionDto {
  @ApiPropertyOptional({
    description:
      'Read-only IBKR Flex Web Service token. Required when creating a connection; omit on update to keep the saved token.',
    minLength: BROKER_FLEX_TOKEN_MIN_LENGTH,
    maxLength: BROKER_FLEX_TOKEN_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MinLength(BROKER_FLEX_TOKEN_MIN_LENGTH)
  @MaxLength(BROKER_FLEX_TOKEN_MAX_LENGTH)
  @Matches(NO_WHITESPACE_PATTERN, {
    message: 'token must not contain whitespace',
  })
  token?: string;

  @ApiProperty({
    description: 'IBKR Activity Flex Query ID.',
    maxLength: BROKER_FLEX_QUERY_ID_MAX_LENGTH,
    example: '123456',
  })
  @IsString()
  @MaxLength(BROKER_FLEX_QUERY_ID_MAX_LENGTH)
  @Matches(FLEX_QUERY_ID_PATTERN, {
    message: 'flexQueryId must contain only letters, digits, "_", or "-"',
  })
  flexQueryId: string;

  @ApiPropertyOptional({
    description:
      'IANA timezone configured on the IBKR Flex Query (default: America/New_York).',
    example: 'America/New_York',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @IsIanaTimezone()
  reportTimezone?: string;

  @ApiPropertyOptional({
    description: 'Whether daily scheduled auto-sync is enabled.',
    default: true,
  })
  @IsOptional()
  // Read the raw payload value because global enableImplicitConversion coerces "false" to true before @IsBoolean runs.
  @Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
  )
  @IsBoolean()
  autoSyncEnabled?: boolean;
}

export class TestIbkrConnectionDto {
  @ApiPropertyOptional({
    description:
      'Optional token to test before saving. Omit to test the saved token.',
    minLength: BROKER_FLEX_TOKEN_MIN_LENGTH,
    maxLength: BROKER_FLEX_TOKEN_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MinLength(BROKER_FLEX_TOKEN_MIN_LENGTH)
  @MaxLength(BROKER_FLEX_TOKEN_MAX_LENGTH)
  @Matches(NO_WHITESPACE_PATTERN, {
    message: 'token must not contain whitespace',
  })
  token?: string;

  @ApiPropertyOptional({
    description:
      'Optional Flex Query ID to test before saving. Omit to test the saved ID.',
    maxLength: BROKER_FLEX_QUERY_ID_MAX_LENGTH,
    example: '123456',
  })
  @IsOptional()
  @IsString()
  @MaxLength(BROKER_FLEX_QUERY_ID_MAX_LENGTH)
  @Matches(FLEX_QUERY_ID_PATTERN, {
    message: 'flexQueryId must contain only letters, digits, "_", or "-"',
  })
  flexQueryId?: string;
}

export class BrokerConnectionResponseDto {
  @ApiProperty({ example: true })
  connected: boolean;

  @ApiProperty({ enum: BrokerProvider, example: BrokerProvider.IBKR })
  provider: BrokerProvider;

  @ApiProperty({ type: String, nullable: true, example: '1234' })
  tokenLast4: string | null;

  @ApiProperty({ type: String, nullable: true, example: '123456' })
  flexQueryId: string | null;

  @ApiProperty({ example: 'America/New_York' })
  reportTimezone: string;

  @ApiProperty({ example: true })
  autoSyncEnabled: boolean;

  @ApiProperty({ type: String, nullable: true })
  lastSyncedAt: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-21' })
  lastSyncCursorDate: string | null;

  @ApiProperty({
    enum: BrokerConnectionStatus,
    nullable: true,
    example: BrokerConnectionStatus.OK,
  })
  lastSyncStatus: BrokerConnectionStatus | null;

  @ApiProperty({ type: String, nullable: true })
  lastSyncErrorCode: string | null;

  @ApiProperty({ type: String, nullable: true })
  createdAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}

export class TestIbkrConnectionResponseDto {
  @ApiProperty({ example: true })
  ok: boolean;
}
