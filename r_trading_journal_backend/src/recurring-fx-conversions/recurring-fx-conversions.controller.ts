import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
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
import { RecurringFxConversionsService } from './recurring-fx-conversions.service';
import { CreateRecurringFXConversionDto } from './dto/create-recurring-fx-conversion.dto';
import { UpdateRecurringFXConversionDto } from './dto/update-recurring-fx-conversion.dto';

@ApiTags('recurring-fx-conversions')
@Controller('recurring-fx-conversions')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class RecurringFxConversionsController {
  constructor(
    private readonly recurringFxConversionsService: RecurringFxConversionsService,
  ) {}

  @Get()
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get all recurring FX conversions',
    description: 'Retrieve all recurring FX conversions for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Recurring FX conversions retrieved successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async findAll(@Request() req: AuthenticatedRequest) {
    const userId = req.user.id;
    return this.recurringFxConversionsService.findAll(userId);
  }

  @Post()
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Create recurring FX conversion',
    description: 'Create a new recurring FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'Recurring FX conversion created successfully',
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
    @Body() createDto: CreateRecurringFXConversionDto,
  ) {
    const userId = req.user.id;
    return this.recurringFxConversionsService.create(userId, createDto);
  }

  @Put(':id')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Update recurring FX conversion',
    description:
      'Update an existing recurring FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Recurring FX conversion updated successfully',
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
    description: 'Recurring FX conversion not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateDto: UpdateRecurringFXConversionDto,
  ) {
    const userId = req.user.id;
    return this.recurringFxConversionsService.update(id, userId, updateDto);
  }

  @Delete(':id')
  @AllowApiToken('journal:write')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete recurring FX conversion',
    description: 'Delete a recurring FX conversion for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'Recurring FX conversion deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Recurring FX conversion not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.recurringFxConversionsService.delete(id, userId);
  }

  @Post('regenerate')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Regenerate FX conversions from recurring rules',
    description:
      'Generate FX conversions from all active recurring FX conversions up to the current date',
  })
  @ApiResponse({
    status: 200,
    description: 'FX conversions regenerated successfully',
    schema: {
      type: 'object',
      properties: {
        generated: {
          type: 'number',
          example: 15,
          description: 'Number of FX conversions generated',
        },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async regenerate(
    @Request() req: AuthenticatedRequest,
  ): Promise<{ generated: number }> {
    const userId = req.user.id;
    return this.recurringFxConversionsService.regenerate(userId);
  }
}
