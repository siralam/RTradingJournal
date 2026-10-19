import { ApiProperty } from '@nestjs/swagger';
import type { LlmModel } from '../llm.types';

export class LlmModelDto implements LlmModel {
  @ApiProperty({ example: 'deepseek/deepseek-v4-flash' })
  id: string;

  @ApiProperty({
    description: 'Human-readable name shown in the UI',
    example: 'DeepSeek V4 Flash',
  })
  label: string;

  @ApiProperty({
    description: 'Usable context window in tokens, or null when unknown',
    nullable: true,
    example: 1048576,
  })
  contextLength: number | null;
}
