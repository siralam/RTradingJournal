import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  EXPORT_FORMATS,
  type ExportFormat,
} from './export-transactions-query.dto';

/** Query string for `GET /export/performance`. */
export class ExportPerformanceQueryDto {
  @ApiPropertyOptional({
    description:
      'Window start, YYYY-MM-DD (UTC): P&L and return are measured from its ' +
      'close, or from the next day with a value when it has none (the ' +
      'response `anchorDate` says which). Omit to start before the first ' +
      'event (inception); an earlier day is moved up to it.',
    example: '2025-12-31',
  })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({
    description: 'Last day (inclusive), YYYY-MM-DD (UTC). Default: today.',
    example: '2026-10-20',
  })
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: EXPORT_FORMATS, default: 'json' })
  @IsOptional()
  @IsIn(EXPORT_FORMATS)
  format?: ExportFormat;
}
