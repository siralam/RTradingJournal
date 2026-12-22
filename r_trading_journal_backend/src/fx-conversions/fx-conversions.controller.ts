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
import { FxConversionsService } from './fx-conversions.service';
import { CreateFXConversionDto } from './dto/create-fx-conversion.dto';
import { UpdateFXConversionDto } from './dto/update-fx-conversion.dto';
import { BulkDeleteDto } from './dto/bulk-delete.dto';
import { FxConversionsQueryDto } from './dto/fx-conversions-query.dto';

@ApiTags('fx-conversions')
@Controller('fx-conversions')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class FxConversionsController {
  constructor(private readonly fxConversionsService: FxConversionsService) {}

  @Get()
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get all FX conversions',
    description:
      'Retrieve paginated, filtered, sorted list of FX conversions for the ' +
      'authenticated user',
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
    @Query() query: FxConversionsQueryDto,
  ) {
    const userId = req.user.id;
    return this.fxConversionsService.findAll(
      userId,
      query.page,
      query.pageSize,
      query.search,
      query.currency,
      query.sortBy,
      query.sortDir,
      query.dateFrom,
      query.dateTo,
    );
  }

  @Post()
  @AllowApiToken('journal:write')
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
  @AllowApiToken('journal:write')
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
  @AllowApiToken('journal:write')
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
