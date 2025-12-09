import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateTransactionDto,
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
      orderBy: {
        createdAt: 'desc',
      },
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
      units: transaction.units,
      price: transaction.price,
      fees: transaction.fees,
      amount: transaction.amount,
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
        units: createTransactionDto.units ?? null,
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
      units: transaction.units,
      price: transaction.price,
      fees: transaction.fees,
      amount: transaction.amount,
      remarks: transaction.remarks,
      tags: transaction.tags,
      createdAt: transaction.createdAt.toISOString(),
    };
  }
}
