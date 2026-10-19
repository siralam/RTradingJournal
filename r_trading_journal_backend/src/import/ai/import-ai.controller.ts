import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { ImportAiService } from './import-ai.service';
import { readAiChatUpload } from './import-ai-chat.reader';
import {
  AiAppendMessageDto,
  AiImportSessionDto,
} from './dto/ai-import-session.dto';

/**
 * The AI file-read verification chat (IMPORT_DESIGN §10, ADR-43 M3) — now a
 * **resumable server-side session**. The user uploads csv/xlsx + a question; the
 * files are converted to text server-side and the model answers ABOUT them. The
 * conversation + the files' text persist (`ImportSession(source=AI)` + child
 * tables), so leaving and returning resumes it; "Start over" discards via the
 * shared `POST /import/sessions/:id/discard`. NO structured extraction / preview /
 * commit yet (deferred). 503 when AI is not configured.
 */
@ApiTags('import')
@Controller('import/ai')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class ImportAiController {
  constructor(private readonly importAiService: ImportAiService) {}

  @Post('sessions')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files', 'payload'],
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description: 'One or more .csv / .xlsx files (combined ≤ 2 MB).',
        },
        payload: {
          type: 'string',
          description:
            'JSON `{ message }` — the first question about the files.',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Start an AI file-chat session (first message + files)',
    description:
      'multipart/form-data: `files` parts + a `payload` JSON `{ message }`. Converts the ' +
      'files to text, runs the opening turn, and PERSISTS a resumable session. Single-WIP ' +
      '(shared with CSV) — 409 if an unfinished import already exists. Request-malformed ' +
      'problems return 4xx with a machine `errorCode`.',
  })
  @ApiResponse({ status: 201, type: AiImportSessionDto })
  @ApiResponse({ status: 400, description: 'Upload / payload malformed' })
  @ApiResponse({
    status: 409,
    description: 'An unfinished import already exists',
  })
  @ApiResponse({ status: 413, description: 'Files too large' })
  @ApiResponse({ status: 429, description: 'Provider rate limited' })
  @ApiResponse({ status: 502, description: 'Upstream provider failure' })
  @ApiResponse({ status: 503, description: 'AI features are not configured' })
  async createSession(
    @Request() req: AuthenticatedRequest,
  ): Promise<AiImportSessionDto> {
    const upload = await readAiChatUpload(req);
    return this.importAiService.createSession(req.user.id, upload);
  }

  @Post('sessions/:id/messages')
  @ApiOperation({
    summary: 'Send a follow-up question in an AI file-chat session',
    description:
      'JSON `{ message }`. The server already holds the files + history, so only the new ' +
      'question is sent. Appends the user + assistant turn. 404 if not owned / not active.',
  })
  @ApiResponse({ status: 201, type: AiImportSessionDto })
  @ApiResponse({ status: 404, description: 'Session not found / not active' })
  @ApiResponse({ status: 409, description: 'Conversation too long' })
  @ApiResponse({ status: 429, description: 'Provider rate limited' })
  @ApiResponse({ status: 502, description: 'Upstream provider failure' })
  async appendMessage(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: AiAppendMessageDto,
  ): Promise<AiImportSessionDto> {
    return this.importAiService.appendMessage(req.user.id, id, body.message);
  }

  @Get('sessions/:id')
  @ApiOperation({
    summary: 'Read an AI file-chat session (for resume)',
    description:
      'The conversation + the file names/sizes (never the file text). 404 if not owned ' +
      'or not an AI session.',
  })
  @ApiResponse({ status: 200, type: AiImportSessionDto })
  @ApiResponse({ status: 404, description: 'Session not found' })
  async getSession(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<AiImportSessionDto> {
    return this.importAiService.getSession(req.user.id, id);
  }
}
