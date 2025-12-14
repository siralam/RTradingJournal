import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Request,
  ParseIntPipe,
  DefaultValuePipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PositionsService } from './positions.service';
import {
  CreatePositionDto,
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
    @Request() req: any,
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
    @Request() req: any,
    @Body() createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    const userId = req.user.id;
    return this.positionsService.create(userId, createPositionDto);
  }
}
