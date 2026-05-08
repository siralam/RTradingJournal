import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  ParseIntPipe,
  DefaultValuePipe,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { PositionsService } from './positions.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { toEnrichedPositionDto } from '../portfolio/adapters/calc-to-dto';
import { toClosedPositionDto } from '../portfolio/adapters/position-to-closed-dto';
import { MAX_CLOSED_POSITION_PAGE_SIZE } from '../common/pagination.constants';
import {
  CreatePositionDto,
  UpdatePositionDto,
  BulkDeletePositionsDto,
  PositionResponseDto,
  OpenPositionResponseDto,
  PaginatedClosedPositionsDto,
  CLOSED_POSITION_SORT_BY,
  CLOSED_POSITION_SORT_DIR,
  ClosedPositionSortBy,
  ClosedPositionSortDir,
} from './dto';

@ApiTags('positions')
@Controller('positions')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class PositionsController {
  constructor(
    private readonly positionsService: PositionsService,
    private readonly portfolioService: PortfolioService,
  ) {}

  @Get('open')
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
  @ApiOperation({
    summary: 'Get closed positions (server-sorted, server-paginated)',
    description:
      'Pure indexed Postgres query against denormalized columns. Sortable by entryDate, lastTransactionDate, or realisedPnl.',
  })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: CLOSED_POSITION_SORT_BY,
    description: 'Sort column (default: lastTransactionDate)',
  })
  @ApiQuery({
    name: 'sortDir',
    required: false,
    enum: CLOSED_POSITION_SORT_DIR,
    description: 'Sort direction (default: desc)',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, type: Number, example: 50 })
  @ApiResponse({
    status: 200,
    description: 'Closed positions retrieved successfully',
    type: PaginatedClosedPositionsDto,
  })
  async findClosed(
    @Request() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(50), ParseIntPipe) pageSize: number,
    @Query('sortBy', new DefaultValuePipe('lastTransactionDate'))
    sortBy: string,
    @Query('sortDir', new DefaultValuePipe('desc')) sortDir: string,
  ): Promise<PaginatedClosedPositionsDto> {
    if (!CLOSED_POSITION_SORT_BY.includes(sortBy as ClosedPositionSortBy)) {
      throw new BadRequestException(
        `Invalid sortBy. Allowed: ${CLOSED_POSITION_SORT_BY.join(', ')}`,
      );
    }
    if (!CLOSED_POSITION_SORT_DIR.includes(sortDir as ClosedPositionSortDir)) {
      throw new BadRequestException(
        `Invalid sortDir. Allowed: ${CLOSED_POSITION_SORT_DIR.join(', ')}`,
      );
    }
    // Cap pageSize so a malicious / buggy client can't OOM the JSON
    // serializer with `?pageSize=10000`.
    if (pageSize < 1 || pageSize > MAX_CLOSED_POSITION_PAGE_SIZE) {
      throw new BadRequestException(
        `pageSize must be between 1 and ${MAX_CLOSED_POSITION_PAGE_SIZE}`,
      );
    }
    const portfolioId = await this.portfolioService.getDefaultPortfolioId(
      req.user.id,
    );
    const result = await this.portfolioService.getClosedPositions(
      portfolioId,
      sortBy as ClosedPositionSortBy,
      sortDir as ClosedPositionSortDir,
      page,
      pageSize,
    );
    return {
      data: result.positions.map(toClosedPositionDto),
      pagination: result.pagination,
    };
  }

  @Post()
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

  @Delete(':id')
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
}
