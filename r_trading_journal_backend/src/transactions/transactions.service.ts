import { Injectable, NotFoundException } from '@nestjs/common';
import { Position, Prisma, Transaction, TransactionType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  applyTransactionToBalance,
  archiveTransactionsForPosition,
  recomputePositionDenormalized,
  reverseTransactionFromBalance,
} from '../portfolio/write-hooks';
import {
  CreateTransactionDto,
  UpdateTransactionDto,
  PaginatedTransactionsDto,
  TransactionResponseDto,
} from './dto';

type Tx = Prisma.TransactionClient;

@Injectable()
export class TransactionsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedTransactionsDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    // `type` is now a Postgres enum, so substring search no longer applies;
    // include it in the OR only when the (case-insensitive) search term is
    // an exact enum value.
    const txTypes = Object.values(TransactionType) as string[];
    const upperSearch = search?.toUpperCase();
    const typeOr: Prisma.TransactionWhereInput[] =
      upperSearch && txTypes.includes(upperSearch)
        ? [{ type: upperSearch as TransactionType }]
        : [];

    const searchFilter: Prisma.TransactionWhereInput = search
      ? {
          OR: [
            { ticker: { contains: search, mode: 'insensitive' as const } },
            ...typeOr,
            { remarks: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const where: Prisma.TransactionWhereInput = {
      portfolioId,
      deletedAt: null,
      ...searchFilter,
    };

    const totalItems = await this.prisma.transaction.count({ where });
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    const transactions = await this.prisma.transaction.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: pageSize,
    });

    return {
      data: transactions.map(toResponseDto),
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  async findByPositionId(
    userId: string,
    positionId: string,
  ): Promise<TransactionResponseDto[]> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const position = await this.prisma.position.findUnique({
      where: { id: positionId },
      select: { portfolioId: true, deletedAt: true },
    });
    if (
      !position ||
      position.portfolioId !== portfolioId ||
      position.deletedAt !== null
    ) {
      throw new NotFoundException(`Position with ID ${positionId} not found`);
    }

    const transactions = await this.prisma.transaction.findMany({
      where: { positionId, deletedAt: null },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });

    return transactions.map(toResponseDto);
  }

  async create(
    userId: string,
    dto: CreateTransactionDto,
  ): Promise<TransactionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const created = await this.prisma.$transaction(async (tx) => {
      const position = await loadPositionForWrite(
        tx,
        dto.positionId,
        portfolioId,
      );

      const row = await tx.transaction.create({
        data: {
          portfolioId,
          positionId: position.id,
          type: dto.type,
          ticker: dto.ticker,
          assetType: dto.assetType,
          date: new Date(dto.date),
          quantity: dto.quantity ?? null,
          price: dto.price ?? null,
          fees: dto.fees,
          amount: dto.amount,
          remarks: dto.remarks ?? null,
          tags: dto.tags,
        },
      });

      // Apply this txn's cash effect to the position-currency Balance row.
      await applyTransactionToBalance(tx, {
        ...row,
        portfolioId,
        currency: position.currency,
      });

      // Recompute Position denormalized columns from full transaction replay.
      // Replay is path-dependent (realisedPnl depends on avgEntry at each
      // close) — see CLAUDE.md soft-delete note + spec §write-path-contract.
      await recomputePositionDenormalized(tx, position.id);

      return row;
    });

    return toResponseDto(created);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateTransactionDto,
  ): Promise<TransactionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.transaction.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`Transaction with ID ${id} not found`);
      }

      const position = await loadPositionForWrite(
        tx,
        existing.positionId,
        portfolioId,
      );

      const updateData: Prisma.TransactionUpdateInput = {};
      if (dto.type !== undefined) updateData.type = dto.type;
      if (dto.ticker !== undefined) updateData.ticker = dto.ticker;
      if (dto.assetType !== undefined) updateData.assetType = dto.assetType;
      if (dto.date !== undefined) updateData.date = new Date(dto.date);
      if (dto.quantity !== undefined) updateData.quantity = dto.quantity;
      if (dto.price !== undefined) updateData.price = dto.price;
      if (dto.fees !== undefined) updateData.fees = dto.fees;
      if (dto.amount !== undefined) updateData.amount = dto.amount;
      if (dto.remarks !== undefined) updateData.remarks = dto.remarks;
      if (dto.tags !== undefined) updateData.tags = dto.tags;

      // Reverse-then-apply: collapses any combination of type/quantity/price/
      // fees/amount changes into one path. Replay (below) handles denormalized
      // columns regardless of what changed.
      await reverseTransactionFromBalance(tx, {
        ...existing,
        portfolioId,
        currency: position.currency,
      });

      const next = await tx.transaction.update({
        where: { id },
        data: updateData,
      });

      await applyTransactionToBalance(tx, {
        ...next,
        portfolioId,
        currency: position.currency,
      });

      await recomputePositionDenormalized(tx, position.id);

      return next;
    });

    return toResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.transaction.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`Transaction with ID ${id} not found`);
      }

      const position = await loadPositionForWrite(
        tx,
        existing.positionId,
        portfolioId,
      );

      // Single source of truth for txn archival (shared with Position
      // cascade-archive). Reverses Balance impact + sets deletedAt.
      await archiveTransactionsForPosition(tx, position, [existing]);
      await recomputePositionDenormalized(tx, position.id);
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.transaction.findMany({
        where: { id: { in: ids }, portfolioId, deletedAt: null },
      });
      if (existing.length === 0) return { deleted: 0 };

      // Group txns by position so the shared archive helper sees a clean
      // (position, txns) batch each call, and so each position is recomputed
      // exactly once at the end.
      const byPositionId = new Map<string, typeof existing>();
      for (const t of existing) {
        const list = byPositionId.get(t.positionId) ?? [];
        list.push(t);
        byPositionId.set(t.positionId, list);
      }

      const positions = await tx.position.findMany({
        where: { id: { in: [...byPositionId.keys()] } },
      });
      const positionById = new Map(positions.map((p) => [p.id, p]));

      for (const [positionId, txnsForPosition] of byPositionId) {
        const position = positionById.get(positionId);
        if (!position) continue;
        await archiveTransactionsForPosition(tx, position, txnsForPosition);
      }

      for (const positionId of byPositionId.keys()) {
        await recomputePositionDenormalized(tx, positionId);
      }

      return { deleted: existing.length };
    });
  }
}

/**
 * Loads a position for a write operation. Verifies portfolio ownership and
 * that the position is not archived. Per CLAUDE.md (Architecture & Patterns →
 * Error handling), all three failure modes (missing / wrong portfolio /
 * archived) collapse to a single NotFoundException so cross-tenant probes
 * cannot distinguish "exists but not yours" from "doesn't exist".
 */
async function loadPositionForWrite(
  tx: Tx,
  positionId: string,
  portfolioId: string,
): Promise<Position> {
  const position = await tx.position.findUnique({ where: { id: positionId } });
  if (
    !position ||
    position.portfolioId !== portfolioId ||
    position.deletedAt !== null
  ) {
    throw new NotFoundException(`Position with ID ${positionId} not found`);
  }
  return position;
}

function toResponseDto(t: Transaction): TransactionResponseDto {
  return {
    id: t.id,
    portfolioId: t.portfolioId,
    positionId: t.positionId,
    type: t.type,
    ticker: t.ticker,
    assetType: t.assetType,
    date: t.date.toISOString(),
    quantity: t.quantity?.toString() ?? null,
    price: t.price?.toString() ?? null,
    fees: t.fees.toString(),
    amount: t.amount.toString(),
    remarks: t.remarks,
    tags: t.tags,
    createdAt: t.createdAt.toISOString(),
  };
}
