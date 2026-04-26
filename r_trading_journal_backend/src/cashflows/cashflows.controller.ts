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
import { CashflowsService } from './cashflows.service';
import {
  CreateCashflowDto,
  UpdateCashflowDto,
  BulkDeleteCashflowsDto,
  PaginatedCashflowsDto,
  CashflowResponseDto,
} from './dto';

@ApiTags('cashflows')
@Controller('cashflows')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class CashflowsController {
  constructor(private readonly cashflowsService: CashflowsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all cashflows',
    description: 'Retrieve paginated list of cashflows for authenticated user',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (default: 1)',
    example: 1,
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    description: 'Number of items per page (default: 50)',
    example: 50,
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description: 'Search by type, currency, or remarks',
    example: 'DEPOSIT',
  })
  @ApiResponse({
    status: 200,
    description: 'Cashflows retrieved successfully',
    type: PaginatedCashflowsDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async findAll(
    @Request() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(50), ParseIntPipe) pageSize: number,
    @Query('search') search?: string,
  ): Promise<PaginatedCashflowsDto> {
    const userId = req.user.id;
    return this.cashflowsService.findAll(userId, page, pageSize, search);
  }

  @Post()
  @ApiOperation({
    summary: 'Create cashflow',
    description: 'Create a new cashflow for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'Cashflow created successfully',
    type: CashflowResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async create(
    @Request() req: AuthenticatedRequest,
    @Body() createCashflowDto: CreateCashflowDto,
  ): Promise<CashflowResponseDto> {
    const userId = req.user.id;
    return this.cashflowsService.create(userId, createCashflowDto);
  }

  @Put(':id')
  @ApiOperation({
    summary: 'Update cashflow',
    description: 'Update an existing cashflow for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Cashflow updated successfully',
    type: CashflowResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Cashflow not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateCashflowDto: UpdateCashflowDto,
  ): Promise<CashflowResponseDto> {
    const userId = req.user.id;
    return this.cashflowsService.update(id, userId, updateCashflowDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete cashflow',
    description: 'Delete a cashflow for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'Cashflow deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Cashflow not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.cashflowsService.delete(id, userId);
  }

  @Post('bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete cashflows',
    description: 'Delete multiple cashflows for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Cashflows deleted successfully',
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
    @Body() bulkDeleteDto: BulkDeleteCashflowsDto,
  ): Promise<{ deleted: number }> {
    const userId = req.user.id;
    return this.cashflowsService.bulkDelete(bulkDeleteDto.ids, userId);
  }
}
