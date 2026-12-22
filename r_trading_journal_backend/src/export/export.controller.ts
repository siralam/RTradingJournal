import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import {
  ExportPerformanceQueryDto,
  ExportPerformanceResponseDto,
  ExportTransactionsQueryDto,
  ExportTransactionsResponseDto,
} from './dto';
import type { CsvFile } from './csv';
import {
  ExportService,
  type TransactionsExportFilters,
} from './export.service';

/**
 * Per-account budget for the export routes. It must name EVERY registered
 * throttler: a registered one left out keeps its global default (`sustained`
 * = 5 per 15 min), far too low for a page that asks for up to 4 files per
 * click. Counted per route, so each export route has its own budget.
 */
export const EXPORT_THROTTLE = {
  short: { ttl: seconds(60), limit: 20 },
  sustained: { ttl: seconds(15 * 60), limit: 90 },
};

/**
 * Data export. Read-only. The JSON response is the default; `format=csv`
 * returns the same rows as one CSV file to download.
 *
 * The routes only check who is asking (JWT or scoped API token via
 * `JwtOrApiTokenGuard`). All the work stays in `ExportService` (user id +
 * filters), so the web app, scripts, and MCP share one path.
 */
@ApiTags('export')
@Controller('export')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class ExportController {
  constructor(private readonly exportService: ExportService) {}

  @Get('transactions')
  @AllowApiToken('export:read')
  // UserThrottlerGuard keys on req.user.id, so it must run after the
  // controller-level JwtOrApiTokenGuard (which it does: class guards run first).
  @UseGuards(UserThrottlerGuard)
  @Throttle(EXPORT_THROTTLE)
  @ApiOperation({
    summary: 'Export transactions, cashflows and FX conversions',
    description:
      'Rows are oldest first and never include deleted records. All dates ' +
      'are UTC: instants in JSON, `YYYY-MM-DD HH:mm:ss` under a ' +
      '`date (UTC)` header in CSV (the CSV import reads that header in UTC). ' +
      'A CSV response is one file: ask for one kind, or set `merge=true`.',
  })
  @ApiProduces('application/json', 'text/csv')
  @ApiResponse({ status: 200, type: ExportTransactionsResponseDto })
  @ApiResponse({ status: 400, description: 'Bad dates or filter combination' })
  @ApiResponse({ status: 429, description: 'Too many exports by this user' })
  async exportTransactions(
    @Request() req: AuthenticatedRequest,
    @Query() query: ExportTransactionsQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ExportTransactionsResponseDto | string> {
    // A user's whole financial history, in either format: never kept by a
    // browser or shared cache.
    void reply.header('Cache-Control', 'private, no-store');
    const filters: TransactionsExportFilters = {
      types: query.types,
      from: query.from ?? null,
      to: query.to ?? null,
    };
    if (query.format === 'csv') {
      const file = await this.exportService.exportTransactionsCsv(
        req.user.id,
        filters,
        query.merge === 'true',
      );
      return sendCsv(reply, file);
    }
    if (query.merge === 'true') {
      throw new BadRequestException(
        '`merge` only applies to format=csv (JSON keeps each kind in its own list)',
      );
    }
    return this.exportService.exportTransactions(req.user.id, filters);
  }

  @Get('performance')
  @AllowApiToken('export:read')
  // Same per-user budget and guard order as the transactions export.
  @UseGuards(UserThrottlerGuard)
  @Throttle(EXPORT_THROTTLE)
  @ApiOperation({
    summary: 'Export daily NAV, P&L and time-weighted return (TWRR)',
    description:
      'One row per UTC day, in the portfolio base currency, computed with ' +
      'the same shared maths as the dashboard performance chart. P&L and ' +
      'return are measured from the close of `anchorDate` (the window ' +
      'start, or the day before the first event). Today, when included, ' +
      'uses the live NAV and has `dayComplete: false`. A day with no data ' +
      'has null values. No benchmarks.',
  })
  @ApiProduces('application/json', 'text/csv')
  @ApiResponse({ status: 200, type: ExportPerformanceResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Bad dates (or `to` in the future)',
  })
  @ApiResponse({ status: 429, description: 'Too many exports by this user' })
  async exportPerformance(
    @Request() req: AuthenticatedRequest,
    @Query() query: ExportPerformanceQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ExportPerformanceResponseDto | string> {
    void reply.header('Cache-Control', 'private, no-store');
    const filters = { from: query.from ?? null, to: query.to ?? null };
    if (query.format === 'csv') {
      return sendCsv(
        reply,
        await this.exportService.exportPerformanceCsv(req.user.id, filters),
      );
    }
    return this.exportService.exportPerformance(req.user.id, filters);
  }
}

function sendCsv(reply: FastifyReply, file: CsvFile): string {
  void reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${file.filename}"`);
  return file.body;
}
