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
import { RecurringCashflowsService } from './recurring-cashflows.service';
import {
  CreateRecurringCashflowDto,
  UpdateRecurringCashflowDto,
  RecurringCashflowResponseDto,
} from './dto';

@ApiTags('recurring-cashflows')
@Controller('recurring-cashflows')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class RecurringCashflowsController {
  constructor(
    private readonly recurringCashflowsService: RecurringCashflowsService,
  ) {}

  @Get()
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary: 'Get all recurring cashflows',
    description: 'Retrieve all recurring cashflows for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Recurring cashflows retrieved successfully',
    type: [RecurringCashflowResponseDto],
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async findAll(
    @Request() req: AuthenticatedRequest,
  ): Promise<RecurringCashflowResponseDto[]> {
    const userId = req.user.id;
    return this.recurringCashflowsService.findAll(userId);
  }

  @Post()
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Create recurring cashflow',
    description: 'Create a new recurring cashflow for authenticated user',
  })
  @ApiResponse({
    status: 201,
    description: 'Recurring cashflow created successfully',
    type: RecurringCashflowResponseDto,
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
    @Body() createDto: CreateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    const userId = req.user.id;
    return this.recurringCashflowsService.create(userId, createDto);
  }

  @Put(':id')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Update recurring cashflow',
    description: 'Update an existing recurring cashflow for authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Recurring cashflow updated successfully',
    type: RecurringCashflowResponseDto,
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
    description: 'Recurring cashflow not found',
  })
  async update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateDto: UpdateRecurringCashflowDto,
  ): Promise<RecurringCashflowResponseDto> {
    const userId = req.user.id;
    return this.recurringCashflowsService.update(id, userId, updateDto);
  }

  @Delete(':id')
  @AllowApiToken('journal:write')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete recurring cashflow',
    description: 'Delete a recurring cashflow for authenticated user',
  })
  @ApiResponse({
    status: 204,
    description: 'Recurring cashflow deleted successfully',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Recurring cashflow not found',
  })
  async delete(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    const userId = req.user.id;
    return this.recurringCashflowsService.delete(id, userId);
  }

  @Post('regenerate')
  @AllowApiToken('journal:write')
  @ApiOperation({
    summary: 'Regenerate cashflows from recurring rules',
    description:
      'Generate cashflows from all active recurring cashflows up to the current date',
  })
  @ApiResponse({
    status: 200,
    description: 'Cashflows regenerated successfully',
    schema: {
      type: 'object',
      properties: {
        generated: {
          type: 'number',
          example: 15,
          description: 'Number of cashflows generated',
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
    return this.recurringCashflowsService.regenerate(userId);
  }
}
