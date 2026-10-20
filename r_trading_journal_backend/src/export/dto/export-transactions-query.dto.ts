import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';

/** The record kinds the transactions export can include. */
export const EXPORT_RECORD_TYPES = [
  'transactions',
  'cashflows',
  'fxConversions',
] as const;
export type ExportRecordType = (typeof EXPORT_RECORD_TYPES)[number];

export const EXPORT_FORMATS = ['json', 'csv'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * Query string for `GET /export/transactions`.
 *
 * `merge` is a string on purpose: the global ValidationPipe converts types
 * before it validates, and it turns the string "false" into `true` for a
 * boolean field (see `validation-pipe.options.ts`).
 */
export class ExportTransactionsQueryDto {
  @ApiProperty({
    description:
      'Comma-separated record kinds to export: transactions, cashflows, ' +
      'fxConversions. At least one.',
    example: 'transactions,cashflows',
    type: String,
  })
  // Accepts `?types=a,b` and the repeated form `?types=a&types=b` (which
  // arrives as an array); both are split, trimmed and de-duplicated. A value
  // that is not a string is left for the validators to reject.
  @Transform(({ value }: { value: unknown }) => {
    const parts =
      typeof value === 'string'
        ? [value]
        : Array.isArray(value) &&
            value.every((v): v is string => typeof v === 'string')
          ? value
          : null;
    if (parts === null) return value;
    return [
      ...new Set(
        parts
          .flatMap((part) => part.split(','))
          .map((t) => t.trim())
          .filter((t) => t.length > 0),
      ),
    ];
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(EXPORT_RECORD_TYPES, { each: true })
  types: ExportRecordType[];

  @ApiPropertyOptional({
    description:
      'First day to include, YYYY-MM-DD, in the user JOURNAL timezone ' +
      '(ADR-30). Omit for no lower limit.',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({
    description:
      'Last day to include (inclusive), YYYY-MM-DD, in the user JOURNAL ' +
      'timezone. Omit for no upper limit.',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: EXPORT_FORMATS, default: 'json' })
  @IsOptional()
  @IsIn(EXPORT_FORMATS)
  format?: ExportFormat;

  @ApiPropertyOptional({
    enum: ['true', 'false'],
    default: 'false',
    description:
      'CSV only. `true` puts every requested kind into ONE file with a ' +
      '`recordType` column. A CSV request for more than one kind needs it, ' +
      'because one response is one file.',
  })
  @IsOptional()
  @IsIn(['true', 'false'])
  merge?: 'true' | 'false';
}
