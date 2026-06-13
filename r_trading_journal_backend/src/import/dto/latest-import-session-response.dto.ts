import { ApiProperty } from '@nestjs/swagger';
import { ImportSessionResponseDto } from './import-session-response.dto';

/**
 * Wraps the latest actionable session (or null) so the import page can decide
 * between restoring an in-flight import and showing a fresh upload screen
 * (IMPORT_DESIGN.md §7). A plain nullable body keeps the "no session" case
 * unambiguous on the wire.
 */
export class LatestImportSessionResponseDto {
  @ApiProperty({
    type: ImportSessionResponseDto,
    nullable: true,
    description:
      'Newest session in an actionable state (AWAITING_CONFIRMATION or COMMITTING), or null.',
  })
  session: ImportSessionResponseDto | null;
}
