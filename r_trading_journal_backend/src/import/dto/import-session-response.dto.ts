import { ApiProperty } from '@nestjs/swagger';
import {
  ImportPositionMatching,
  ImportSessionStatus,
  ImportSource,
} from '@prisma/client';
import type {
  StagedImportRow,
  StagedImportSymbol,
} from '../parsing/import-row.types';

/**
 * The preview the client renders and later confirms. `rows` / `symbols` are the
 * canonical staged shapes (IMPORT_DESIGN.md §4/§6) passed straight through —
 * they already follow the decimal-string + null-not-fabricated contracts.
 */
export class ImportSessionResponseDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  id: string;

  @ApiProperty({ enum: ImportSource })
  source: ImportSource;

  @ApiProperty({ enum: ImportSessionStatus })
  status: ImportSessionStatus;

  @ApiProperty({ example: 'Asia/Tokyo' })
  timezone: string;

  @ApiProperty({ enum: ImportPositionMatching })
  positionMatching: ImportPositionMatching;

  @ApiProperty({
    description:
      'Full parsed row count. Null until validation completes (VALIDATING / VALIDATION_FAILED) — never a fabricated 0.',
    nullable: true,
    example: 152,
  })
  totalRows: number | null;

  @ApiProperty({
    description:
      'Rows carrying ≥1 error (skipped at commit). Null until validation completes; non-null on AWAITING_CONFIRMATION onward.',
    nullable: true,
    example: 3,
  })
  errorCount: number | null;

  @ApiProperty({
    description:
      'Transactions created — set only once COMMITTED. Null otherwise (never a fabricated 0).',
    nullable: true,
    example: null,
  })
  committedCount: number | null;

  @ApiProperty({
    description: 'Machine failure code, set only on FAILED. Null otherwise.',
    nullable: true,
    example: null,
  })
  failureReason: string | null;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  rows: StagedImportRow[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  symbols: StagedImportSymbol[];

  @ApiProperty({
    description:
      'Header columns that were unrecognised and dropped (deduped). Shown as a non-fatal note in the preview — an unrecognised column never fails the upload. Empty while VALIDATING and when every column was recognised.',
    type: 'array',
    items: { type: 'string' },
    example: ['broker', 'account'],
  })
  ignoredColumns: string[];

  @ApiProperty({ example: '2026-06-13T00:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-06-20T00:00:00.000Z' })
  expiresAt: string;
}
