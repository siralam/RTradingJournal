import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { ImportService } from './import.service';
import { readCsvUpload } from './import-upload.reader';
import {
  ImportSessionResponseDto,
  LatestImportSessionResponseDto,
} from './dto';

@ApiTags('import')
@Controller('import')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  @Post('csv')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'timezone', 'positionMatching'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'The CSV file (UTF-8). Header row required.',
        },
        timezone: {
          type: 'string',
          example: 'Asia/Tokyo',
          description: 'IANA timezone the dates are interpreted in.',
        },
        positionMatching: {
          type: 'string',
          enum: ['MERGE', 'CREATE_NEW'],
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload a CSV and stage an import session (synchronous preview)',
    description:
      'multipart/form-data: a `file` part plus `timezone` + `positionMatching` fields. ' +
      'Parses + validates + resolves the CSV and returns the staged preview (rows capped — failed rows first). ' +
      'File-level problems (bad header, too many rows, oversized file, malformed CSV) return 4xx with no session. ' +
      'A Finnhub rate limit during symbol resolution returns 503 with no session.',
  })
  @ApiResponse({ status: 201, type: ImportSessionResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Upload / file-level validation failure',
  })
  @ApiResponse({ status: 413, description: 'File too large or too many rows' })
  @ApiResponse({
    status: 503,
    description: 'Symbol resolution provider unavailable',
  })
  async createCsvImport(
    @Request() req: AuthenticatedRequest,
  ): Promise<ImportSessionResponseDto> {
    const upload = await readCsvUpload(req);
    return this.importService.createCsvImport(req.user.id, upload);
  }

  @Get('sessions/latest')
  @ApiOperation({
    summary: 'Get the latest actionable import session (or null)',
    description:
      'Returns the newest session in AWAITING_CONFIRMATION or COMMITTING so the import page can restore an in-flight import. Finished/discarded sessions are not returned.',
  })
  @ApiResponse({ status: 200, type: LatestImportSessionResponseDto })
  async getLatest(
    @Request() req: AuthenticatedRequest,
  ): Promise<LatestImportSessionResponseDto> {
    return this.importService.getLatest(req.user.id);
  }

  @Get('sessions/:id')
  @ApiOperation({
    summary: 'Get an import session by id',
    description:
      'Full session preview; also the poll target for commit progress. 404 if not owned by the caller.',
  })
  @ApiResponse({ status: 200, type: ImportSessionResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found' })
  async getById(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<ImportSessionResponseDto> {
    return this.importService.getById(req.user.id, id);
  }

  @Post('sessions/:id/commit')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Confirm an import — commits asynchronously',
    description:
      'AWAITING_CONFIRMATION → COMMITTING (exactly-once claim), then commits in the background. ' +
      'Returns 202 with the session in COMMITTING; the client polls GET /import/sessions/:id and ' +
      'is notified on completion. 422 if the preview still has errors, 409 if not committable, 404 if not owned.',
  })
  @ApiResponse({ status: 202, type: ImportSessionResponseDto })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 409, description: 'Session not committable' })
  @ApiResponse({ status: 422, description: 'Preview still has row errors' })
  async commit(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<ImportSessionResponseDto> {
    return this.importService.requestCommit(req.user.id, id);
  }

  @Post('sessions/:id/discard')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Discard an uncommitted import session',
    description:
      'AWAITING_CONFIRMATION → DISCARDED. 409 if the session is no longer in a discardable state, 404 if not owned.',
  })
  @ApiResponse({ status: 204, description: 'Session discarded' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 409, description: 'Session not discardable' })
  async discard(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    return this.importService.discard(req.user.id, id);
  }
}
