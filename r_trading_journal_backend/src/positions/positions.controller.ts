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
import { PositionsService } from './positions.service';
import {
  CreatePositionDto,
  UpdatePositionDto,
  BulkDeletePositionsDto,
  PaginatedPositionsDto,
  PositionResponseDto,
} from './dto';

@ApiTags('positions')
@Controller('positions')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class PositionsController {
  constructor(private readonly positionsService: PositionsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all positions',
    description: 'Retrieve paginated list of positions for authenticated user',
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
    description: 'Search by ticker or remarks',
    example: 'AAPL',
  })
  @ApiResponse({
    status: 200,
    description: 'Positions retrieved successfully',
    type: PaginatedPositionsDto,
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
  ): Promise<PaginatedPositionsDto> {
    const userId = req.user.id;
    return this.positionsService.findAll(userId, page, pageSize, search);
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
    @Body() createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    const userId = req.user.id;
    return this.positionsService.create(userId, createPositionDto);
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
    description: 'Position not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updatePositionDto: UpdatePositionDto,
  ): Promise<PositionResponseDto> {
    const userId = req.user.id;
    return this.positionsService.update(id, userId, updatePositionDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete position',
    description: 'Delete a position for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'Position deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Position not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.positionsService.delete(id, userId);
  }

  @Post('bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete positions',
    description: 'Delete multiple positions for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Positions deleted successfully',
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
    @Body() bulkDeleteDto: BulkDeletePositionsDto,
  ): Promise<{ deleted: number }> {
    const userId = req.user.id;
    return this.positionsService.bulkDelete(bulkDeleteDto.ids, userId);
  }
}
