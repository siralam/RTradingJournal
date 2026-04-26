import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFXConversionDto } from './dto/create-fx-conversion.dto';
import { UpdateFXConversionDto } from './dto/update-fx-conversion.dto';

export interface FXConversionResponseDto {
  id: string;
  userId: string;
  date: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCostCurrency: string;
  transactionCost: string;
  remarks: string | null;
  tags: string[];
  recurringFXConversionId: string | null;
  createdAt: string;
}

export interface PaginatedFXConversionsDto {
  data: FXConversionResponseDto[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

@Injectable()
export class FxConversionsService {
  constructor(private prisma: PrismaService) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedFXConversionsDto> {
    // Build search filter
    const searchFilter = search
      ? {
          OR: [
            {
              fromCurrency: { contains: search, mode: 'insensitive' as const },
            },
            { toCurrency: { contains: search, mode: 'insensitive' as const } },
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
    const totalItems = await this.prisma.fXConversion.count({ where });

    // Calculate pagination
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    // Fetch FX conversions
    const fxConversions = await this.prisma.fXConversion.findMany({
      where,
      orderBy: {
        date: 'desc',
      },
      skip,
      take: pageSize,
    });

    // Map to response DTOs
    const data: FXConversionResponseDto[] = fxConversions.map((fx) => ({
      id: fx.id,
      userId: fx.userId,
      date: fx.date.toISOString(),
      fromCurrency: fx.fromCurrency,
      fromAmount: fx.fromAmount.toString(),
      toCurrency: fx.toCurrency,
      toAmount: fx.toAmount.toString(),
      transactionCostCurrency: fx.transactionCostCurrency,
      transactionCost: fx.transactionCost.toString(),
      remarks: fx.remarks,
      tags: fx.tags,
      recurringFXConversionId: fx.recurringFXConversionId,
      createdAt: fx.createdAt.toISOString(),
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
    createDto: CreateFXConversionDto,
  ): Promise<FXConversionResponseDto> {
    // Create FX conversion in database
    const fxConversion = await this.prisma.fXConversion.create({
      data: {
        date: new Date(createDto.date),
        fromCurrency: createDto.fromCurrency,
        fromAmount: createDto.fromAmount,
        toCurrency: createDto.toCurrency,
        toAmount: createDto.toAmount,
        transactionCostCurrency: createDto.transactionCostCurrency,
        transactionCost: createDto.transactionCost,
        remarks: createDto.remarks ?? null,
        tags: createDto.tags,
        recurringFXConversionId: createDto.recurringFXConversionId ?? null,
        user: {
          connect: { id: userId },
        },
      },
    });

    // Map to response DTO
    return {
      id: fxConversion.id,
      userId: fxConversion.userId,
      date: fxConversion.date.toISOString(),
      fromCurrency: fxConversion.fromCurrency,
      fromAmount: fxConversion.fromAmount.toString(),
      toCurrency: fxConversion.toCurrency,
      toAmount: fxConversion.toAmount.toString(),
      transactionCostCurrency: fxConversion.transactionCostCurrency,
      transactionCost: fxConversion.transactionCost.toString(),
      remarks: fxConversion.remarks,
      tags: fxConversion.tags,
      recurringFXConversionId: fxConversion.recurringFXConversionId,
      createdAt: fxConversion.createdAt.toISOString(),
    };
  }

  async update(
    id: string,
    userId: string,
    updateDto: UpdateFXConversionDto,
  ): Promise<FXConversionResponseDto> {
    // Verify ownership
    const fxConversion = await this.prisma.fXConversion.findUnique({
      where: { id },
    });

    if (!fxConversion) {
      throw new NotFoundException(`FX conversion with ID ${id} not found`);
    }

    if (fxConversion.userId !== userId) {
      throw new NotFoundException(`FX conversion with ID ${id} not found`);
    }

    // Build update data
    const updateData: Prisma.FXConversionUpdateInput = {};

    if (updateDto.date !== undefined) {
      updateData.date = new Date(updateDto.date);
    }
    if (updateDto.fromCurrency !== undefined) {
      updateData.fromCurrency = updateDto.fromCurrency;
    }
    if (updateDto.fromAmount !== undefined) {
      updateData.fromAmount = updateDto.fromAmount;
    }
    if (updateDto.toCurrency !== undefined) {
      updateData.toCurrency = updateDto.toCurrency;
    }
    if (updateDto.toAmount !== undefined) {
      updateData.toAmount = updateDto.toAmount;
    }
    if (updateDto.transactionCostCurrency !== undefined) {
      updateData.transactionCostCurrency = updateDto.transactionCostCurrency;
    }
    if (updateDto.transactionCost !== undefined) {
      updateData.transactionCost = updateDto.transactionCost;
    }
    if (updateDto.remarks !== undefined) {
      updateData.remarks = updateDto.remarks;
    }
    if (updateDto.tags !== undefined) {
      updateData.tags = updateDto.tags;
    }
    if (updateDto.recurringFXConversionId !== undefined) {
      updateData.recurringFXConversionId = updateDto.recurringFXConversionId;
    }

    // Update FX conversion
    const updated = await this.prisma.fXConversion.update({
      where: { id },
      data: updateData,
    });

    // Map to response DTO
    return {
      id: updated.id,
      userId: updated.userId,
      date: updated.date.toISOString(),
      fromCurrency: updated.fromCurrency,
      fromAmount: updated.fromAmount.toString(),
      toCurrency: updated.toCurrency,
      toAmount: updated.toAmount.toString(),
      transactionCostCurrency: updated.transactionCostCurrency,
      transactionCost: updated.transactionCost.toString(),
      remarks: updated.remarks,
      tags: updated.tags,
      recurringFXConversionId: updated.recurringFXConversionId,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const fxConversion = await this.prisma.fXConversion.findUnique({
      where: { id },
    });

    if (!fxConversion) {
      throw new NotFoundException(`FX conversion with ID ${id} not found`);
    }

    if (fxConversion.userId !== userId) {
      throw new NotFoundException(`FX conversion with ID ${id} not found`);
    }

    // Delete FX conversion
    await this.prisma.fXConversion.delete({
      where: { id },
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    // Verify all FX conversions belong to the user
    const fxConversions = await this.prisma.fXConversion.findMany({
      where: {
        id: { in: ids },
        userId,
      },
      select: { id: true },
    });

    const validIds = fxConversions.map((fx) => fx.id);

    // Delete only the FX conversions that belong to the user
    const result = await this.prisma.fXConversion.deleteMany({
      where: {
        id: { in: validIds },
        userId,
      },
    });

    return { deleted: result.count };
  }
}
