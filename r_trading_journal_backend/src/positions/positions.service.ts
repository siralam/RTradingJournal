import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePositionDto,
  UpdatePositionDto,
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
      currency: position.currency,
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
        currency: createPositionDto.currency ?? 'USD',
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
      currency: position.currency,
      entryDate: position.entryDate.toISOString(),
      exitDate: position.exitDate ? position.exitDate.toISOString() : null,
      initialStopLoss: position.initialStopLoss,
      currentStopLoss: position.currentStopLoss,
      tags: position.tags,
      remarks: position.remarks,
      createdAt: position.createdAt.toISOString(),
    };
  }

  async update(
    id: string,
    userId: string,
    updatePositionDto: UpdatePositionDto,
  ): Promise<PositionResponseDto> {
    // Verify ownership
    const position = await this.prisma.position.findUnique({
      where: { id },
    });

    if (!position) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    if (position.userId !== userId) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    // Build update data
    const updateData: any = {};
    
    if (updatePositionDto.ticker !== undefined) {
      updateData.ticker = updatePositionDto.ticker;
    }
    if (updatePositionDto.assetType !== undefined) {
      updateData.assetType = updatePositionDto.assetType;
    }
    if (updatePositionDto.exchange !== undefined) {
      updateData.exchange = updatePositionDto.exchange;
    }
    if (updatePositionDto.currency !== undefined) {
      updateData.currency = updatePositionDto.currency;
    }
    if (updatePositionDto.entryDate !== undefined) {
      updateData.entryDate = new Date(updatePositionDto.entryDate);
    }
    if (updatePositionDto.exitDate !== undefined) {
      updateData.exitDate = updatePositionDto.exitDate ? new Date(updatePositionDto.exitDate) : null;
    }
    if (updatePositionDto.initialStopLoss !== undefined) {
      updateData.initialStopLoss = updatePositionDto.initialStopLoss;
    }
    if (updatePositionDto.currentStopLoss !== undefined) {
      updateData.currentStopLoss = updatePositionDto.currentStopLoss;
    }
    if (updatePositionDto.tags !== undefined) {
      updateData.tags = updatePositionDto.tags;
    }
    if (updatePositionDto.remarks !== undefined) {
      updateData.remarks = updatePositionDto.remarks;
    }

    // Update position
    const updatedPosition = await this.prisma.position.update({
      where: { id },
      data: updateData,
    });

    // Map to response DTO
    return {
      id: updatedPosition.id,
      userId: updatedPosition.userId,
      ticker: updatedPosition.ticker,
      assetType: updatedPosition.assetType,
      exchange: updatedPosition.exchange,
      currency: updatedPosition.currency,
      entryDate: updatedPosition.entryDate.toISOString(),
      exitDate: updatedPosition.exitDate ? updatedPosition.exitDate.toISOString() : null,
      initialStopLoss: updatedPosition.initialStopLoss,
      currentStopLoss: updatedPosition.currentStopLoss,
      tags: updatedPosition.tags,
      remarks: updatedPosition.remarks,
      createdAt: updatedPosition.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const position = await this.prisma.position.findUnique({
      where: { id },
    });

    if (!position) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    if (position.userId !== userId) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    // Delete position (cascade will delete related transactions)
    await this.prisma.position.delete({
      where: { id },
    });
  }

  async bulkDelete(ids: string[], userId: string): Promise<{ deleted: number }> {
    // Verify all positions belong to the user
    const positions = await this.prisma.position.findMany({
      where: {
        id: { in: ids },
        userId,
      },
      select: { id: true },
    });

    const validIds = positions.map(p => p.id);

    // Delete only the positions that belong to the user
    const result = await this.prisma.position.deleteMany({
      where: {
        id: { in: validIds },
        userId,
      },
    });

    return { deleted: result.count };
  }
}
