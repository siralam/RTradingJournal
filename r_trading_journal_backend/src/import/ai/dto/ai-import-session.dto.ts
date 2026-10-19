import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ImportSessionResponseDto } from '../../dto';
import { AI_IMPORT_MAX_INSTRUCTION_CHARS } from '../import-ai.constants';

/** One uploaded file as the UI shows it — name + size, never the converted text. */
export class AiImportFileDto {
  @ApiProperty({ example: 'trades.csv' })
  filename: string;

  @ApiProperty({ description: 'Original file size in bytes', example: 20480 })
  bytes: number;
}

/** One stored conversation turn. The system message is server-owned and never
 * sent over the wire. */
export class AiImportMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'], example: 'assistant' })
  role: 'user' | 'assistant';

  @ApiProperty({ description: 'The turn text' })
  content: string;
}

/**
 * A resumable AI-import (source=AI) session. A SUPERSET of the shared CSV preview
 * DTO — `status` is AI_CHATTING / AI_EXTRACTING / AWAITING_CONFIRMATION / …, and
 * the inherited `rows`/`symbols`/`totalRows`/… carry the staged extraction preview
 * (the right pane reuses the same `ImportReview` the CSV flow renders) — PLUS the
 * chat `files` + `messages` for the left pane. One GET feeds both panes; Confirm
 * commits via the shared, source-blind `POST /import/sessions/:id/commit`.
 */
export class AiImportSessionDto extends ImportSessionResponseDto {
  @ApiProperty({ type: [AiImportFileDto] })
  files: AiImportFileDto[];

  @ApiProperty({ type: [AiImportMessageDto] })
  messages: AiImportMessageDto[];
}

/** Body for a follow-up turn (`POST /import/ai/sessions/:id/messages`). The
 * server already holds the files + history, so only the new question is sent. */
export class AiAppendMessageDto {
  @ApiProperty({ description: 'The next question about the uploaded files' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AI_IMPORT_MAX_INSTRUCTION_CHARS)
  message: string;
}
