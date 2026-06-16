import {
  Body,
  Controller,
  Get,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { LlmService } from './llm.service';
import { ChatRequestDto, ChatResponseDto, LlmModelDto } from './dto';

/**
 * The plain-chat surface for the AI features (milestone 1, no import context).
 * Both endpoints return 503 when `OPENROUTER_API_KEY` is unset (AI off).
 */
@ApiTags('llm')
@Controller('llm')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class LlmController {
  constructor(private readonly llmService: LlmService) {}

  @Get('models')
  @ApiOperation({
    summary: 'List the models a user may pick from',
    description:
      'The live free (`:free`, zero-priced) models from the OpenRouter catalog, cached server-side. 503 when AI is not configured.',
  })
  @ApiResponse({ status: 200, type: [LlmModelDto] })
  @ApiResponse({ status: 503, description: 'AI features are not configured' })
  async listModels(): Promise<LlmModelDto[]> {
    return this.llmService.listModels();
  }

  @Post('chat')
  @ApiOperation({
    summary: 'Send a chat and get a single (non-streaming) reply',
    description:
      'Accepts any model id the client sends (no free-only restriction). Returns the assistant reply text. ' +
      '503 when AI is not configured, 429 when the provider is rate limited, 502 on an upstream provider failure.',
  })
  @ApiResponse({ status: 201, type: ChatResponseDto })
  @ApiResponse({ status: 429, description: 'Provider rate limited' })
  @ApiResponse({ status: 502, description: 'Upstream provider failure' })
  @ApiResponse({ status: 503, description: 'AI features are not configured' })
  async chat(
    @Request() req: AuthenticatedRequest,
    @Body() body: ChatRequestDto,
  ): Promise<ChatResponseDto> {
    return this.llmService.chat(req.user.id, {
      model: body.model,
      messages: body.messages,
    });
  }
}
