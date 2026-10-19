import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  MAX_CHAT_CONTENT_CHARS,
  MAX_CHAT_MESSAGES,
  MAX_MODEL_ID_CHARS,
} from '../llm.constants';
import type { LlmRole } from '../llm.types';

const LLM_ROLES: readonly LlmRole[] = ['system', 'user', 'assistant'];

export class ChatMessageDto {
  @ApiProperty({
    description: 'Message author role',
    enum: LLM_ROLES,
    example: 'user',
  })
  @IsIn(LLM_ROLES)
  role: LlmRole;

  @ApiProperty({
    description: 'Message text',
    example: 'Hello! Can you hear me?',
    maxLength: MAX_CHAT_CONTENT_CHARS,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CHAT_CONTENT_CHARS)
  content: string;
}

export class ChatRequestDto {
  @ApiProperty({
    description:
      'Model id — MUST be in the configured allow-list (`llm.config.ts`); any other id is rejected with 400.',
    example: 'deepseek/deepseek-v4-flash',
    maxLength: MAX_MODEL_ID_CHARS,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_MODEL_ID_CHARS)
  model: string;

  @ApiProperty({
    description: 'The conversation so far, oldest first',
    type: [ChatMessageDto],
    minItems: 1,
    maxItems: MAX_CHAT_MESSAGES,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CHAT_MESSAGES)
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages: ChatMessageDto[];
}
