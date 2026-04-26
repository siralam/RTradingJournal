import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCashflowDto,
  UpdateCashflowDto,
  PaginatedCashflowsDto,
  CashflowResponseDto,
} from './dto';

@Injectable()
export class CashflowsService {
  constructor(private prisma: PrismaService) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedCashflowsDto> {
    // Build search filter
    const searchFilter = search
      ? {
          OR: [
            { type: { contains: search, mode: 'insensitive' as const } },
            { currency: { contains: search, mode: 'insensitive' as const } },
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
    const totalItems = await this.prisma.cashflow.count({ where });

    // Calculate pagination
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    // Fetch cashflows
    const cashflows = await this.prisma.cashflow.findMany({
      where,
      orderBy: {
        date: 'desc',
      },
      skip,
      take: pageSize,
    });

    // Map to response DTOs
    const data: CashflowResponseDto[] = cashflows.map((cashflow) => ({
      id: cashflow.id,
      userId: cashflow.userId,
      type: cashflow.type,
      date: cashflow.date.toISOString(),
      currency: cashflow.currency,
      amount: cashflow.amount.toString(),
      remarks: cashflow.remarks,
      tags: cashflow.tags,
      recurringCashflowId: cashflow.recurringCashflowId,
      createdAt: cashflow.createdAt.toISOString(),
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
    createCashflowDto: CreateCashflowDto,
  ): Promise<CashflowResponseDto> {
    // Create cashflow in database
    const cashflow = await this.prisma.cashflow.create({
      data: {
        type: createCashflowDto.type,
        date: new Date(createCashflowDto.date),
        currency: createCashflowDto.currency,
        amount: createCashflowDto.amount,
        remarks: createCashflowDto.remarks ?? null,
        tags: createCashflowDto.tags,
        recurringCashflowId: createCashflowDto.recurringCashflowId ?? null,
        user: {
          connect: { id: userId },
        },
      },
    });

    // Map to response DTO
    return {
      id: cashflow.id,
      userId: cashflow.userId,
      type: cashflow.type,
      date: cashflow.date.toISOString(),
      currency: cashflow.currency,
      amount: cashflow.amount.toString(),
      remarks: cashflow.remarks,
      tags: cashflow.tags,
      recurringCashflowId: cashflow.recurringCashflowId,
      createdAt: cashflow.createdAt.toISOString(),
    };
  }

  async update(
    id: string,
    userId: string,
    updateCashflowDto: UpdateCashflowDto,
  ): Promise<CashflowResponseDto> {
    // Verify ownership
    const cashflow = await this.prisma.cashflow.findUnique({
      where: { id },
    });

    if (!cashflow) {
      throw new NotFoundException(`Cashflow with ID ${id} not found`);
    }

    if (cashflow.userId !== userId) {
      throw new NotFoundException(`Cashflow with ID ${id} not found`);
    }

    // Build update data
    const updateData: Prisma.CashflowUpdateInput = {};

    if (updateCashflowDto.type !== undefined) {
      updateData.type = updateCashflowDto.type;
    }
    if (updateCashflowDto.date !== undefined) {
      updateData.date = new Date(updateCashflowDto.date);
    }
    if (updateCashflowDto.currency !== undefined) {
      updateData.currency = updateCashflowDto.currency;
    }
    if (updateCashflowDto.amount !== undefined) {
      updateData.amount = updateCashflowDto.amount;
    }
    if (updateCashflowDto.remarks !== undefined) {
      updateData.remarks = updateCashflowDto.remarks;
    }
    if (updateCashflowDto.tags !== undefined) {
      updateData.tags = updateCashflowDto.tags;
    }
    if (updateCashflowDto.recurringCashflowId !== undefined) {
      updateData.recurringCashflowId = updateCashflowDto.recurringCashflowId;
    }

    // Update cashflow
    const updatedCashflow = await this.prisma.cashflow.update({
      where: { id },
      data: updateData,
    });

    // Map to response DTO
    return {
      id: updatedCashflow.id,
      userId: updatedCashflow.userId,
      type: updatedCashflow.type,
      date: updatedCashflow.date.toISOString(),
      currency: updatedCashflow.currency,
      amount: updatedCashflow.amount.toString(),
      remarks: updatedCashflow.remarks,
      tags: updatedCashflow.tags,
      recurringCashflowId: updatedCashflow.recurringCashflowId,
      createdAt: updatedCashflow.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const cashflow = await this.prisma.cashflow.findUnique({
      where: { id },
    });

    if (!cashflow) {
      throw new NotFoundException(`Cashflow with ID ${id} not found`);
    }

    if (cashflow.userId !== userId) {
      throw new NotFoundException(`Cashflow with ID ${id} not found`);
    }

    // Delete cashflow
    await this.prisma.cashflow.delete({
      where: { id },
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    // Verify all cashflows belong to the user
    const cashflows = await this.prisma.cashflow.findMany({
      where: {
        id: { in: ids },
        userId,
      },
      select: { id: true },
    });

    const validIds = cashflows.map((c) => c.id);

    // Delete only the cashflows that belong to the user
    const result = await this.prisma.cashflow.deleteMany({
      where: {
        id: { in: validIds },
        userId,
      },
    });

    return { deleted: result.count };
  }
}
