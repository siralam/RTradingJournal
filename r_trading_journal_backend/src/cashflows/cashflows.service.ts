import { Injectable, NotFoundException } from '@nestjs/common';
import { Cashflow, CashflowType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { buildDateRangeFilter } from '../common/date-range-filter';
import {
  applyCashflowToBalance,
  reverseCashflowFromBalance,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import {
  CreateCashflowDto,
  UpdateCashflowDto,
  PaginatedCashflowsDto,
  CashflowResponseDto,
} from './dto';
import type { CashflowFilter, CashflowSortBy, CashflowSortDir } from './dto';

/** Maps the wire-level type filter to the Prisma enum. `all` is handled apart. */
const CF_FILTER_TO_TYPE: Record<
  Exclude<CashflowFilter, 'all'>,
  CashflowType
> = {
  deposit: CashflowType.DEPOSIT,
  withdrawal: CashflowType.WITHDRAWAL,
  cost: CashflowType.COST,
  profit: CashflowType.PROFIT,
};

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
    filter?: CashflowFilter,
    sortBy?: CashflowSortBy,
    sortDir?: CashflowSortDir,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<PaginatedCashflowsDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const trimmedSearch = search?.trim();

    // ── Cashflow-type filter ───────────────────────────────────────────────
    const typeFilter: Prisma.CashflowWhereInput =
      filter && filter !== 'all' ? { type: CF_FILTER_TO_TYPE[filter] } : {};

    // ── Search: type (exact enum) / currency / remarks ─────────────────────
    // `type` is a Postgres enum, so substring search no longer applies;
    // include it in the OR only when the (case-insensitive) search term is
    // an exact enum value.
    const cashflowTypes = Object.values(CashflowType) as string[];
    const upperSearch = trimmedSearch?.toUpperCase();
    const typeOr: Prisma.CashflowWhereInput[] =
      upperSearch && cashflowTypes.includes(upperSearch)
        ? [{ type: upperSearch as CashflowType }]
        : [];

    const searchFilter: Prisma.CashflowWhereInput = trimmedSearch
      ? {
          OR: [
            ...typeOr,
            {
              currency: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
            {
              remarks: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
          ],
        }
      : {};

    // Half-open [dateFrom, dateTo) on `date` (ADR-30) — shared SSOT builder.
    const dateRange = buildDateRangeFilter(dateFrom, dateTo);

    const where: Prisma.CashflowWhereInput = {
      portfolioId,
      deletedAt: null,
      ...typeFilter,
      ...(dateRange ? { date: dateRange } : {}),
      ...searchFilter,
    };

    // `date` is the only sortable column today (CashflowSortBy = 'date'); the
    // param keeps the contract symmetric with transactions and leaves room for
    // future columns. createdAt is the deterministic tiebreak and follows the
    // same direction so an ascending sort fully reverses.
    const dir = sortDir ?? 'desc';
    const sortField = sortBy ?? 'date';
    const orderBy: Prisma.CashflowOrderByWithRelationInput[] = [
      { [sortField]: dir },
      { createdAt: dir },
    ];

    const totalItems = await this.prisma.cashflow.count({ where });
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    const cashflows = await this.prisma.cashflow.findMany({
      where,
      orderBy,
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
          // Linkage to a recurring template is generator-internal only — the
          // public API can never set it (multi-tenancy quota integrity).
          recurringCashflowId: null,
        },
      });
      await applyCashflowToBalance(tx, created);
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([created.date]),
      );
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

      // Reverse the old impact, write the change, then apply the new impact.
      // Using the raw "existing" / "next" rows keeps cash-effect math in one
      // place — no fragile "did currency change?" branching here.
      await reverseCashflowFromBalance(tx, existing);
      const next = await tx.cashflow.update({
        where: { id },
        data: updateData,
      });
      await applyCashflowToBalance(tx, next);
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([existing.date, next.date]),
      );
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
      // Soft-delete: archive the row, keep audit trail. See convention #13 (soft delete).
      await tx.cashflow.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([existing.date]),
      );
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
      if (existing.length === 0) return { deleted: 0 };
      for (const cf of existing) {
        await reverseCashflowFromBalance(tx, cf);
      }
      const now = new Date();
      const result = await tx.cashflow.updateMany({
        where: { id: { in: existing.map((c) => c.id) } },
        data: { deletedAt: now },
      });
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay(existing.map((c) => c.date)),
      );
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
    amount: c.amount.toFixed(),
    remarks: c.remarks,
    tags: c.tags,
    recurringCashflowId: c.recurringCashflowId,
    createdAt: c.createdAt.toISOString(),
  };
}
