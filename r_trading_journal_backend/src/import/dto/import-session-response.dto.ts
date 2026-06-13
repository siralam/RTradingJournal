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

  @ApiProperty({ example: 152 })
  totalRows: number;

  @ApiProperty({
    description: 'Rows carrying ≥1 error. Commit is blocked while this is > 0.',
    example: 3,
  })
  errorCount: number;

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

  @ApiProperty({ example: '2026-06-13T00:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-06-20T00:00:00.000Z' })
  expiresAt: string;
}
