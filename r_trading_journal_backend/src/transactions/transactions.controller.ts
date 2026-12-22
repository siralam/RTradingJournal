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
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { TransactionsService } from './transactions.service';
import {
  CreateTransactionDto,
  UpdateTransactionDto,
  BulkDeleteTransactionsDto,
  PaginatedTransactionsDto,
  TransactionResponseDto,
  TransactionsQueryDto,
} from './dto';

@ApiTags('transactions')
@Controller('transactions')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Get()
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get all transactions',
    description:
      'Retrieve paginated list of transactions for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Transactions retrieved successfully',
    type: PaginatedTransactionsDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async findAll(
    @Request() req: AuthenticatedRequest,
    @Query() query: TransactionsQueryDto,
  ): Promise<PaginatedTransactionsDto> {
    const userId = req.user.id;
    return this.transactionsService.findAll(
      userId,
      query.page,
      query.pageSize,
      query.search,
      query.filter,
      query.sortBy,
      query.sortDir,
      query.dateFrom,
      query.dateTo,
    );
  }

  @Post()
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Create transaction',
    description: 'Create a new transaction for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'Transaction created successfully',
    type: TransactionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input or position not found',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async create(
    @Request() req: AuthenticatedRequest,
    @Body() createTransactionDto: CreateTransactionDto,
  ): Promise<TransactionResponseDto> {
    const userId = req.user.id;
    return this.transactionsService.create(userId, createTransactionDto);
  }

  @Get('by-position/:positionId')
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get transactions by position',
    description:
      'Retrieve all transactions for a given position, sorted by date desc then creation date desc',
  })
  @ApiResponse({
    status: 200,
    description: 'Transactions retrieved successfully',
    type: [TransactionResponseDto],
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Position not found' })
  async findByPositionId(
    @Request() req: AuthenticatedRequest,
    @Param('positionId') positionId: string,
  ): Promise<TransactionResponseDto[]> {
    return this.transactionsService.findByPositionId(req.user.id, positionId);
  }

  @Put(':id')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Update transaction',
    description: 'Update an existing transaction for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Transaction updated successfully',
    type: TransactionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input or position not found',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Transaction not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateTransactionDto: UpdateTransactionDto,
  ): Promise<TransactionResponseDto> {
    const userId = req.user.id;
    return this.transactionsService.update(id, userId, updateTransactionDto);
  }

  @Delete(':id')
  @AllowApiToken('journal:write')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete transaction',
    description: 'Delete a transaction for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'Transaction deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Transaction not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.transactionsService.delete(id, userId);
  }

  @Post('bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete transactions',
    description: 'Delete multiple transactions for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Transactions deleted successfully',
    schema: {
      type: 'object',
      properties: {
        deleted: {
          type: 'number',
          example: 5,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async bulkDelete(
    @Request() req: AuthenticatedRequest,
    @Body() bulkDeleteDto: BulkDeleteTransactionsDto,
  ): Promise<{ deleted: number }> {
    const userId = req.user.id;
    return this.transactionsService.bulkDelete(bulkDeleteDto.ids, userId);
  }
}
