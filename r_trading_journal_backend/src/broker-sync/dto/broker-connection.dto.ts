import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BrokerConnectionStatus, BrokerProvider } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsIanaTimezone } from '../../common/validators/is-iana-timezone.validator';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import {
  BROKER_FLEX_QUERY_ID_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MAX_LENGTH,
  BROKER_FLEX_TOKEN_MIN_LENGTH,
  FUTU_APP_KEY_MAX_LENGTH,
  FUTU_APP_KEY_MIN_LENGTH,
  FUTU_PRIVATE_KEY_MAX_LENGTH,
} from '../broker-sync.constants';

const FLEX_QUERY_ID_PATTERN = /^[0-9A-Za-z_-]{1,64}$/;
const NO_WHITESPACE_PATTERN = /^\S+$/;
const NUMERIC_ID_PATTERN = /^\d{1,32}$/;
const MAX_FUTU_SELECTED_ACCOUNTS = 50;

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

  @ApiPropertyOptional({
    description:
      'Whether valid synced items are automatically approved and imported without manual review.',
    default: false,
  })
  @IsOptional()
  // Read the raw payload value because global enableImplicitConversion coerces "false" to true before @IsBoolean runs.
  @Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
  )
  @IsBoolean()
  autoApproveEnabled?: boolean;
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

export class FutuAuthorizedAccountDto {
  @ApiProperty({ example: '281756455988247916' })
  accountId: string;

  @ApiProperty({ example: 'Margin Account' })
  displayName: string;

  @ApiProperty({ example: 'FUTU_HK' })
  securityFirm: string;

  @ApiProperty({ type: [Number], example: [1, 2] })
  enableMarkets: number[];

  @ApiProperty({ example: 'MARGIN' })
  accType: string;

  @ApiProperty({ example: false })
  isCrypto: boolean;
}

export class FutuProviderConfigDto {
  @ApiProperty({ type: String, nullable: true })
  publicKeyPem: string | null;

  @ApiProperty({ type: [FutuAuthorizedAccountDto] })
  authorizedAccounts: FutuAuthorizedAccountDto[];

  @ApiProperty({ type: [String] })
  selectedAccountIds: string[];

  @ApiProperty({ example: 'HKD' })
  defaultCashLogCurrency: string;
}

export class GenerateFutuKeyPairResponseDto {
  @ApiProperty()
  publicKeyPem: string;

  @ApiProperty()
  privateKeyPem: string;
}

export class UpsertFutuConnectionDto {
  @ApiPropertyOptional({
    description:
      'Read-only Futu OpenAPI AppKey ID. Required when creating a connection; omit on update to keep the saved AppKey.',
    minLength: FUTU_APP_KEY_MIN_LENGTH,
    maxLength: FUTU_APP_KEY_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MinLength(FUTU_APP_KEY_MIN_LENGTH)
  @MaxLength(FUTU_APP_KEY_MAX_LENGTH)
  @Matches(NO_WHITESPACE_PATTERN, {
    message: 'appKey must not contain whitespace',
  })
  appKey?: string;

  @ApiPropertyOptional({
    description:
      'Unencrypted Ed25519 or RSA private key PEM matching the public key uploaded to Futu Console. Required when creating a connection; omit on update to keep the saved key.',
    maxLength: FUTU_PRIVATE_KEY_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(FUTU_PRIVATE_KEY_MAX_LENGTH)
  privateKeyPem?: string;

  @ApiPropertyOptional({
    description:
      'Subset of authorized account_id_str values to sync. Empty array syncs all authorized accounts.',
    type: [String],
    maxItems: MAX_FUTU_SELECTED_ACCOUNTS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FUTU_SELECTED_ACCOUNTS)
  @IsString({ each: true })
  @Matches(NUMERIC_ID_PATTERN, {
    each: true,
    message: 'selectedAccountIds entries must contain only digits',
  })
  selectedAccountIds?: string[];

  @ApiPropertyOptional({
    description:
      'Default currency assumed when Futu cash logs omit a currency and no security symbol is present (default: HKD).',
    enum: SUPPORTED_CURRENCIES,
    example: 'HKD',
  })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  defaultCashLogCurrency?: string;

  @ApiPropertyOptional({
    description:
      'IANA timezone used for Futu cash log timestamps (default: Asia/Hong_Kong).',
    example: 'Asia/Hong_Kong',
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

  @ApiPropertyOptional({
    description:
      'Whether valid synced items are automatically approved and imported without manual review.',
    default: false,
  })
  @IsOptional()
  // Read the raw payload value because global enableImplicitConversion coerces "false" to true before @IsBoolean runs.
  @Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
  )
  @IsBoolean()
  autoApproveEnabled?: boolean;
}

export class TestFutuConnectionDto {
  @ApiPropertyOptional({
    description:
      'Optional AppKey to test before saving. Omit to test the saved AppKey.',
    minLength: FUTU_APP_KEY_MIN_LENGTH,
    maxLength: FUTU_APP_KEY_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MinLength(FUTU_APP_KEY_MIN_LENGTH)
  @MaxLength(FUTU_APP_KEY_MAX_LENGTH)
  @Matches(NO_WHITESPACE_PATTERN, {
    message: 'appKey must not contain whitespace',
  })
  appKey?: string;

  @ApiPropertyOptional({
    description:
      'Optional private key PEM to test before saving. Omit to test the saved key.',
    maxLength: FUTU_PRIVATE_KEY_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(FUTU_PRIVATE_KEY_MAX_LENGTH)
  privateKeyPem?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_FUTU_SELECTED_ACCOUNTS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FUTU_SELECTED_ACCOUNTS)
  @IsString({ each: true })
  @Matches(NUMERIC_ID_PATTERN, {
    each: true,
    message: 'selectedAccountIds entries must contain only digits',
  })
  selectedAccountIds?: string[];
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

  @ApiProperty({ example: false })
  autoApproveEnabled: boolean;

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

  @ApiProperty({ type: FutuProviderConfigDto, nullable: true })
  providerConfig: FutuProviderConfigDto | null;

  @ApiProperty({ type: String, nullable: true })
  createdAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  updatedAt: string | null;
}

export class TestIbkrConnectionResponseDto {
  @ApiProperty({ example: true })
  ok: boolean;
}

export class TestFutuConnectionResponseDto {
  @ApiProperty({ example: true })
  ok: boolean;

  @ApiProperty({ type: [FutuAuthorizedAccountDto] })
  accounts: FutuAuthorizedAccountDto[];
}
