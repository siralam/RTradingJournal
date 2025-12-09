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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PositionsService } from './positions.service';
import {
  CreatePositionDto,
  PaginatedPositionsDto,
  PositionResponseDto,
} from './dto';

@Controller('positions')
@UseGuards(JwtAuthGuard)
export class PositionsController {
  constructor(private readonly positionsService: PositionsService) {}

  @Get()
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
  async create(
    @Request() req: any,
    @Body() createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    const userId = req.user.id;
    return this.positionsService.create(userId, createPositionDto);
  }
}
