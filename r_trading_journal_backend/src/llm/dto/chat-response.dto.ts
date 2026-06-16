import { ApiProperty } from '@nestjs/swagger';
import type { LlmChatResult, LlmUsage } from '../llm.types';

export class LlmUsageDto implements LlmUsage {
  @ApiProperty({ example: 12 })
  promptTokens: number;

  @ApiProperty({ example: 34 })
  completionTokens: number;

  @ApiProperty({ example: 46 })
  totalTokens: number;
}

export class ChatResponseDto implements LlmChatResult {
  @ApiProperty({
    description: 'The model that actually served the reply',
    example: 'meta-llama/llama-3.3-70b-instruct:free',
  })
  model: string;

  @ApiProperty({ description: 'The assistant reply text' })
  content: string;

  @ApiProperty({
    description: 'Why generation stopped (e.g. "stop", "length")',
    nullable: true,
    example: 'stop',
  })
  finishReason: string | null;

  @ApiProperty({
    description: 'Token usage, or null when the provider did not report it',
    type: LlmUsageDto,
    nullable: true,
  })
  usage: LlmUsageDto | null;
}
