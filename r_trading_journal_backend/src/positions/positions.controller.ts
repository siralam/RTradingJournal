import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { PositionsService } from './positions.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { toEnrichedPositionDto } from '../portfolio/adapters/calc-to-dto';
import { toClosedPositionDto } from '../portfolio/adapters/position-to-closed-dto';
import {
  CreatePositionDto,
  UpdatePositionDto,
  UpdateManualPriceDto,
  BulkDeletePositionsDto,
  PositionResponseDto,
  OpenPositionResponseDto,
  PaginatedClosedPositionsDto,
  ClosedPositionsQueryDto,
} from './dto';

@ApiTags('positions')
@Controller('positions')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class PositionsController {
  constructor(
    private readonly positionsService: PositionsService,
    private readonly portfolioService: PortfolioService,
    private readonly configService: ConfigService,
  ) {}

  @Get('open')
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get all open positions (enriched + NAV-aware)',
    description:
      'Returns currently-open positions enriched with live price, market value, P&L, %NAV, and R units. No pagination — open lists are bounded.',
  })
  @ApiResponse({
    status: 200,
    description: 'Open positions retrieved successfully',
    type: [OpenPositionResponseDto],
  })
  async findOpen(
    @Request() req: AuthenticatedRequest,
  ): Promise<OpenPositionResponseDto[]> {
    const portfolioId = await this.portfolioService.getDefaultPortfolioId(
      req.user.id,
    );
    const calcPositions =
      await this.portfolioService.getOpenPositions(portfolioId);
    return calcPositions.map((p) => toEnrichedPositionDto(p, portfolioId));
  }

  @Get('closed')
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get closed positions (server-sorted, server-paginated)',
    description:
      'Pure indexed Postgres query against denormalized columns. Sortable by entryDate, lastTransactionDate, or realisedPnl.',
  })
  @ApiResponse({
    status: 200,
    description: 'Closed positions retrieved successfully',
    type: PaginatedClosedPositionsDto,
  })
  async findClosed(
    @Request() req: AuthenticatedRequest,
    @Query() query: ClosedPositionsQueryDto,
  ): Promise<PaginatedClosedPositionsDto> {
    const portfolioId = await this.portfolioService.getDefaultPortfolioId(
      req.user.id,
    );
    const result = await this.portfolioService.getClosedPositions(
      portfolioId,
      query.sortBy,
      query.sortDir,
      query.page,
      query.pageSize,
      query.search,
      query.filter,
      query.dateFrom,
      query.dateTo,
      query.tagIds,
    );
    return {
      data: result.positions.map((p) =>
        toClosedPositionDto(p, result.assetNames.get(p.id) ?? null),
      ),
      pagination: result.pagination,
    };
  }

  @Post()
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Create position',
    description: 'Create a new position for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'Position created successfully',
    type: PositionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Bad request - Invalid input' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async create(
    @Request() req: AuthenticatedRequest,
    @Body() createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    return this.positionsService.create(req.user.id, createPositionDto);
  }

  @Put(':id')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Update position',
    description: 'Update an existing position for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Position updated successfully',
    type: PositionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Bad request - Invalid input' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({ status: 404, description: 'Position not found' })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updatePositionDto: UpdatePositionDto,
  ): Promise<PositionResponseDto> {
    return this.positionsService.update(id, req.user.id, updatePositionDto);
  }

  @Patch(':id/manual-price')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Set the manual price of a CUSTOM position',
    description:
      'CUSTOM positions only (ADR-51). Updates manualPrice, stamps ' +
      'manualPriceUpdatedAt = now, and evicts NAV snapshots for the reshaped ' +
      'historical segment — all in one transaction.',
  })
  @ApiResponse({
    status: 200,
    description: 'Manual price updated',
    type: PositionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Not a CUSTOM position, or invalid price',
  })
  @ApiResponse({ status: 404, description: 'Position not found' })
  async updateManualPrice(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateManualPriceDto,
  ): Promise<PositionResponseDto> {
    return this.positionsService.updateManualPrice(id, req.user.id, dto);
  }

  @Delete(':id')
  @AllowApiToken('journal:write')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete position',
    description:
      'Soft-deletes a position. Cascade-archives its live transactions and reverses Balance impact.',
  })
  @ApiResponse({ status: 204, description: 'Position archived successfully' })
  @ApiResponse({ status: 404, description: 'Position not found' })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    return this.positionsService.delete(id, req.user.id);
  }

  @Post('bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete positions',
    description: 'Soft-delete multiple positions; cascade applies per row.',
  })
  @ApiResponse({
    status: 200,
    description: 'Positions archived successfully',
    schema: {
      type: 'object',
      properties: { deleted: { type: 'number', example: 5 } },
    },
  })
  async bulkDelete(
    @Request() req: AuthenticatedRequest,
    @Body() bulkDeleteDto: BulkDeletePositionsDto,
  ): Promise<{ deleted: number }> {
    return this.positionsService.bulkDelete(bulkDeleteDto.ids, req.user.id);
  }

  @Post('debug/nuke-all')
  @ApiOperation({
    summary: 'Wipe ALL positions + transactions (DEV ONLY)',
    description:
      'Development-only endpoint backing the Developer Tools "nuke" widget. ' +
      'Soft-deletes every position for the authenticated user and cascade-archives ' +
      'its transactions (reversing Balance impact + evicting NAV snapshots). ' +
      'Cashflows / FX conversions are left untouched. Returns 404 in production.',
  })
  @ApiResponse({
    status: 200,
    description: 'Positions + transactions wiped',
    schema: {
      type: 'object',
      properties: { deleted: { type: 'number', example: 12 } },
    },
  })
  @ApiResponse({ status: 404, description: 'Not available in production' })
  async nukeAll(
    @Request() req: AuthenticatedRequest,
  ): Promise<{ deleted: number }> {
    // Mirrors the notifications dev-endpoint convention: anything other than
    // explicit production counts as development. 404 (not 403) so the endpoint
    // is indistinguishable from non-existent in production.
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    if (nodeEnv === 'production') {
      throw new NotFoundException();
    }
    return this.positionsService.deleteAllForUser(req.user.id);
  }
}
