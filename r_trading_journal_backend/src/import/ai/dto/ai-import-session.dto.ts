import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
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

/** A resumable AI-import (source=AI) chat session. */
export class AiImportSessionDto {
  @ApiProperty()
  id: string;

  @ApiProperty({
    description: 'AI_CHATTING while active; DISCARDED once started over',
    example: 'AI_CHATTING',
  })
  status: string;

  @ApiProperty({ type: [AiImportFileDto] })
  files: AiImportFileDto[];

  @ApiProperty({ type: [AiImportMessageDto] })
  messages: AiImportMessageDto[];

  @ApiProperty({ example: '2026-06-19T08:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-06-26T08:00:00.000Z' })
  expiresAt: string;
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
