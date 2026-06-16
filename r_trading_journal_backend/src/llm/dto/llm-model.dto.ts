import { ApiProperty } from '@nestjs/swagger';
import type { LlmModel } from '../llm.types';

export class LlmModelDto implements LlmModel {
  @ApiProperty({ example: 'meta-llama/llama-3.3-70b-instruct:free' })
  id: string;

  @ApiProperty({
    description: 'Human-readable name for the dropdown',
    example: 'Meta: Llama 3.3 70B Instruct (free)',
  })
  label: string;

  @ApiProperty({
    description: 'Usable context window in tokens, or null when unknown',
    nullable: true,
    example: 65536,
  })
  contextLength: number | null;
}
