import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateTransactionDto,
  UpdateTransactionDto,
  PaginatedTransactionsDto,
  TransactionResponseDto,
} from './dto';

@Injectable()
export class TransactionsService {
  constructor(private prisma: PrismaService) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedTransactionsDto> {
    // Build search filter
    const searchFilter = search
      ? {
          OR: [
            { ticker: { contains: search, mode: 'insensitive' as const } },
            { type: { contains: search, mode: 'insensitive' as const } },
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
    const totalItems = await this.prisma.transaction.count({ where });

    // Calculate pagination
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    // Fetch transactions
    const transactions = await this.prisma.transaction.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: pageSize,
    });

    // Map to response DTOs
    const data: TransactionResponseDto[] = transactions.map((transaction) => ({
      id: transaction.id,
      userId: transaction.userId,
      positionId: transaction.positionId,
      type: transaction.type,
      ticker: transaction.ticker,
      assetType: transaction.assetType,
      date: transaction.date.toISOString(),
      quantity: transaction.quantity?.toString() ?? null,
      price: transaction.price?.toString() ?? null,
      fees: transaction.fees.toString(),
      amount: transaction.amount.toString(),
      remarks: transaction.remarks,
      tags: transaction.tags,
      createdAt: transaction.createdAt.toISOString(),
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
    createTransactionDto: CreateTransactionDto,
  ): Promise<TransactionResponseDto> {
    // Verify that the position exists and belongs to the user
    const position = await this.prisma.position.findUnique({
      where: { id: createTransactionDto.positionId },
    });

    if (!position) {
      throw new NotFoundException(
        `Position with ID ${createTransactionDto.positionId} not found`,
      );
    }

    if (position.userId !== userId) {
      throw new BadRequestException(
        'Position does not belong to the authenticated user',
      );
    }

    // Create transaction in database
    const transaction = await this.prisma.transaction.create({
      data: {
        type: createTransactionDto.type,
        ticker: createTransactionDto.ticker,
        assetType: createTransactionDto.assetType,
        date: new Date(createTransactionDto.date),
        quantity: createTransactionDto.quantity ?? null,
        price: createTransactionDto.price ?? null,
        fees: createTransactionDto.fees,
        amount: createTransactionDto.amount,
        remarks: createTransactionDto.remarks ?? null,
        tags: createTransactionDto.tags,
        user: {
          connect: { id: userId },
        },
        position: {
          connect: { id: createTransactionDto.positionId },
        },
      },
    });

    // Map to response DTO
    return {
      id: transaction.id,
      userId: transaction.userId,
      positionId: transaction.positionId,
      type: transaction.type,
      ticker: transaction.ticker,
      assetType: transaction.assetType,
      date: transaction.date.toISOString(),
      quantity: transaction.quantity?.toString() ?? null,
      price: transaction.price?.toString() ?? null,
      fees: transaction.fees.toString(),
      amount: transaction.amount.toString(),
      remarks: transaction.remarks,
      tags: transaction.tags,
      createdAt: transaction.createdAt.toISOString(),
    };
  }

  async update(
    id: string,
    userId: string,
    updateTransactionDto: UpdateTransactionDto,
  ): Promise<TransactionResponseDto> {
    // Verify ownership
    const transaction = await this.prisma.transaction.findUnique({
      where: { id },
    });

    if (!transaction) {
      throw new NotFoundException(`Transaction with ID ${id} not found`);
    }

    if (transaction.userId !== userId) {
      throw new NotFoundException(`Transaction with ID ${id} not found`);
    }

    // If positionId is being updated, verify the new position exists and belongs to user
    if (updateTransactionDto.positionId) {
      const position = await this.prisma.position.findUnique({
        where: { id: updateTransactionDto.positionId },
      });

      if (!position) {
        throw new NotFoundException(
          `Position with ID ${updateTransactionDto.positionId} not found`,
        );
      }

      if (position.userId !== userId) {
        throw new BadRequestException(
          'Position does not belong to the authenticated user',
        );
      }
    }

    // Build update data
    const updateData: Prisma.TransactionUpdateInput = {};

    if (updateTransactionDto.type !== undefined) {
      updateData.type = updateTransactionDto.type;
    }
    if (updateTransactionDto.ticker !== undefined) {
      updateData.ticker = updateTransactionDto.ticker;
    }
    if (updateTransactionDto.assetType !== undefined) {
      updateData.assetType = updateTransactionDto.assetType;
    }
    if (updateTransactionDto.date !== undefined) {
      updateData.date = new Date(updateTransactionDto.date);
    }
    if (updateTransactionDto.quantity !== undefined) {
      updateData.quantity = updateTransactionDto.quantity;
    }
    if (updateTransactionDto.price !== undefined) {
      updateData.price = updateTransactionDto.price;
    }
    if (updateTransactionDto.fees !== undefined) {
      updateData.fees = updateTransactionDto.fees;
    }
    if (updateTransactionDto.amount !== undefined) {
      updateData.amount = updateTransactionDto.amount;
    }
    if (updateTransactionDto.remarks !== undefined) {
      updateData.remarks = updateTransactionDto.remarks;
    }
    if (updateTransactionDto.tags !== undefined) {
      updateData.tags = updateTransactionDto.tags;
    }
    if (updateTransactionDto.positionId !== undefined) {
      updateData.position = {
        connect: { id: updateTransactionDto.positionId },
      };
    }

    // Update transaction
    const updatedTransaction = await this.prisma.transaction.update({
      where: { id },
      data: updateData,
    });

    // Map to response DTO
    return {
      id: updatedTransaction.id,
      userId: updatedTransaction.userId,
      positionId: updatedTransaction.positionId,
      type: updatedTransaction.type,
      ticker: updatedTransaction.ticker,
      assetType: updatedTransaction.assetType,
      date: updatedTransaction.date.toISOString(),
      quantity: updatedTransaction.quantity?.toString() ?? null,
      price: updatedTransaction.price?.toString() ?? null,
      fees: updatedTransaction.fees.toString(),
      amount: updatedTransaction.amount.toString(),
      remarks: updatedTransaction.remarks,
      tags: updatedTransaction.tags,
      createdAt: updatedTransaction.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const transaction = await this.prisma.transaction.findUnique({
      where: { id },
    });

    if (!transaction) {
      throw new NotFoundException(`Transaction with ID ${id} not found`);
    }

    if (transaction.userId !== userId) {
      throw new NotFoundException(`Transaction with ID ${id} not found`);
    }

    // Delete transaction
    await this.prisma.transaction.delete({
      where: { id },
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    // Verify all transactions belong to the user
    const transactions = await this.prisma.transaction.findMany({
      where: {
        id: { in: ids },
        userId,
      },
      select: { id: true },
    });

    const validIds = transactions.map((t) => t.id);

    // Delete only the transactions that belong to the user
    const result = await this.prisma.transaction.deleteMany({
      where: {
        id: { in: validIds },
        userId,
      },
    });

    return { deleted: result.count };
  }
}
