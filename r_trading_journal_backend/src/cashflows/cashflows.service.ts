import { Injectable, NotFoundException } from '@nestjs/common';
import { Cashflow, CashflowType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  applyCashflowToBalance,
  reverseCashflowFromBalance,
} from '../portfolio/write-hooks';
import {
  CreateCashflowDto,
  UpdateCashflowDto,
  PaginatedCashflowsDto,
  CashflowResponseDto,
} from './dto';

@Injectable()
export class CashflowsService {
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedCashflowsDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    // `type` is now a Postgres enum, so substring search no longer applies;
    // include it in the OR only when the (case-insensitive) search term is
    // an exact enum value.
    const cashflowTypes = Object.values(CashflowType) as string[];
    const upperSearch = search?.toUpperCase();
    const typeOr: Prisma.CashflowWhereInput[] =
      upperSearch && cashflowTypes.includes(upperSearch)
        ? [{ type: upperSearch as CashflowType }]
        : [];

    const searchFilter: Prisma.CashflowWhereInput = search
      ? {
          OR: [
            ...typeOr,
            { currency: { contains: search, mode: 'insensitive' as const } },
            { remarks: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const where: Prisma.CashflowWhereInput = {
      portfolioId,
      deletedAt: null,
      ...searchFilter,
    };

    const totalItems = await this.prisma.cashflow.count({ where });
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    const cashflows = await this.prisma.cashflow.findMany({
      where,
      orderBy: { date: 'desc' },
      skip,
      take: pageSize,
    });

    return {
      data: cashflows.map(toResponseDto),
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  async create(
    userId: string,
    dto: CreateCashflowDto,
  ): Promise<CashflowResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const cashflow = await this.prisma.$transaction(async (tx) => {
      const created = await tx.cashflow.create({
        data: {
          portfolioId,
          type: dto.type,
          date: new Date(dto.date),
          currency: dto.currency,
          amount: dto.amount,
          remarks: dto.remarks ?? null,
          tags: dto.tags,
          recurringCashflowId: dto.recurringCashflowId ?? null,
        },
      });
      await applyCashflowToBalance(tx, created);
      return created;
    });

    return toResponseDto(cashflow);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateCashflowDto,
  ): Promise<CashflowResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.cashflow.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`Cashflow with ID ${id} not found`);
      }

      const updateData: Prisma.CashflowUpdateInput = {};
      if (dto.type !== undefined) updateData.type = dto.type;
      if (dto.date !== undefined) updateData.date = new Date(dto.date);
      if (dto.currency !== undefined) updateData.currency = dto.currency;
      if (dto.amount !== undefined) updateData.amount = dto.amount;
      if (dto.remarks !== undefined) updateData.remarks = dto.remarks;
      if (dto.tags !== undefined) updateData.tags = dto.tags;
      if (dto.recurringCashflowId !== undefined) {
        updateData.recurringCashflowId = dto.recurringCashflowId;
      }

      // Reverse the old impact, write the change, then apply the new impact.
      // Using the raw "existing" / "next" rows keeps cash-effect math in one
      // place — no fragile "did currency change?" branching here.
      await reverseCashflowFromBalance(tx, existing);
      const next = await tx.cashflow.update({
        where: { id },
        data: updateData,
      });
      await applyCashflowToBalance(tx, next);
      return next;
    });

    return toResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.cashflow.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`Cashflow with ID ${id} not found`);
      }
      await reverseCashflowFromBalance(tx, existing);
      // Soft-delete: archive the row, keep audit trail. See CLAUDE.md §12.
      await tx.cashflow.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.cashflow.findMany({
        where: { id: { in: ids }, portfolioId, deletedAt: null },
      });
      for (const cf of existing) {
        await reverseCashflowFromBalance(tx, cf);
      }
      const now = new Date();
      const result = await tx.cashflow.updateMany({
        where: { id: { in: existing.map((c) => c.id) } },
        data: { deletedAt: now },
      });
      return { deleted: result.count };
    });
  }
}

function toResponseDto(c: Cashflow): CashflowResponseDto {
  return {
    id: c.id,
    portfolioId: c.portfolioId,
    type: c.type,
    date: c.date.toISOString(),
    currency: c.currency,
    amount: c.amount.toString(),
    remarks: c.remarks,
    tags: c.tags,
    recurringCashflowId: c.recurringCashflowId,
    createdAt: c.createdAt.toISOString(),
  };
}
