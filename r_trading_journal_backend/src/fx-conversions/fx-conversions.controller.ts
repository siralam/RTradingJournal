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
import { FxConversionsService } from './fx-conversions.service';
import { CreateFXConversionDto } from './dto/create-fx-conversion.dto';
import { UpdateFXConversionDto } from './dto/update-fx-conversion.dto';
import { BulkDeleteDto } from './dto/bulk-delete.dto';

@ApiTags('fx-conversions')
@Controller('fx-conversions')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class FxConversionsController {
  constructor(private readonly fxConversionsService: FxConversionsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all FX conversions',
    description:
      'Retrieve paginated list of FX conversions for authenticated user',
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
    description: 'Search by currency or remarks',
    example: 'USD',
  })
  @ApiResponse({
    status: 200,
    description: 'FX conversions retrieved successfully',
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
  ) {
    const userId = req.user.id;
    return this.fxConversionsService.findAll(userId, page, pageSize, search);
  }

  @Post()
  @ApiOperation({
    summary: 'Create FX conversion',
    description: 'Create a new FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'FX conversion created successfully',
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
    @Body() createDto: CreateFXConversionDto,
  ) {
    const userId = req.user.id;
    return this.fxConversionsService.create(userId, createDto);
  }

  @Put(':id')
  @ApiOperation({
    summary: 'Update FX conversion',
    description: 'Update an existing FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'FX conversion updated successfully',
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
    description: 'FX conversion not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateDto: UpdateFXConversionDto,
  ) {
    const userId = req.user.id;
    return this.fxConversionsService.update(id, userId, updateDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete FX conversion',
    description: 'Delete an FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'FX conversion deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'FX conversion not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.fxConversionsService.delete(id, userId);
  }

  @Post('bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete FX conversions',
    description: 'Delete multiple FX conversions for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'FX conversions deleted successfully',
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
    @Body() bulkDeleteDto: BulkDeleteDto,
  ): Promise<{ deleted: number }> {
    const userId = req.user.id;
    return this.fxConversionsService.bulkDelete(bulkDeleteDto.ids, userId);
  }
}
