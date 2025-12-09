import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePositionDto,
  PaginatedPositionsDto,
  PositionResponseDto,
} from './dto';

@Injectable()
export class PositionsService {
  constructor(private prisma: PrismaService) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedPositionsDto> {
    // Build search filter
    const searchFilter = search
      ? {
          OR: [
            { ticker: { contains: search, mode: 'insensitive' as const } },
            { remarks: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    // Build where clause
    const where = {
      userId,
      ...searchFilter,
    };

    // Get total count for pagination
    const totalItems = await this.prisma.position.count({ where });

    // Calculate pagination
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    // Fetch positions
    const positions = await this.prisma.position.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
      skip,
      take: pageSize,
    });

    // Map to response DTOs
    const data: PositionResponseDto[] = positions.map((position) => ({
      id: position.id,
      userId: position.userId,
      ticker: position.ticker,
      assetType: position.assetType,
      exchange: position.exchange,
      entryDate: position.entryDate.toISOString(),
      exitDate: position.exitDate ? position.exitDate.toISOString() : null,
      initialStopLoss: position.initialStopLoss,
      currentStopLoss: position.currentStopLoss,
      tags: position.tags,
      remarks: position.remarks,
      createdAt: position.createdAt.toISOString(),
    }));

    return {
      data,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages,
      },
    };
  }

  async create(
    userId: string,
    createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    // Create position in database
    const position = await this.prisma.position.create({
      data: {
        ticker: createPositionDto.ticker,
        assetType: createPositionDto.assetType,
        exchange: createPositionDto.exchange,
        entryDate: new Date(createPositionDto.entryDate),
        exitDate: createPositionDto.exitDate
          ? new Date(createPositionDto.exitDate)
          : null,
        initialStopLoss: createPositionDto.initialStopLoss ?? null,
        currentStopLoss: createPositionDto.currentStopLoss ?? null,
        tags: createPositionDto.tags,
        remarks: createPositionDto.remarks ?? null,
        user: {
          connect: { id: userId },
        },
      },
    });

    // Map to response DTO
    return {
      id: position.id,
      userId: position.userId,
      ticker: position.ticker,
      assetType: position.assetType,
      exchange: position.exchange,
      entryDate: position.entryDate.toISOString(),
      exitDate: position.exitDate ? position.exitDate.toISOString() : null,
      initialStopLoss: position.initialStopLoss,
      currentStopLoss: position.currentStopLoss,
      tags: position.tags,
      remarks: position.remarks,
      createdAt: position.createdAt.toISOString(),
    };
  }
}
