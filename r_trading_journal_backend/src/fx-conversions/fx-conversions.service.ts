import { Injectable, NotFoundException } from '@nestjs/common';
import { FXConversion, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { buildDateRangeFilter } from '../common/date-range-filter';
import {
  applyFXConversionToBalance,
  reverseFXConversionFromBalance,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import { CreateFXConversionDto } from './dto/create-fx-conversion.dto';
import { UpdateFXConversionDto } from './dto/update-fx-conversion.dto';
import type {
  FxConversionSortBy,
  FxConversionSortDir,
} from './dto/fx-conversions-query.dto';

export interface FXConversionResponseDto {
  id: string;
  portfolioId: string;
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
  constructor(
    private prisma: PrismaService,
    private portfolio: PortfolioService,
  ) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
    currency?: string,
    sortBy?: FxConversionSortBy,
    sortDir?: FxConversionSortDir,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<PaginatedFXConversionsDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const trimmedSearch = search?.trim();

    // Both the search and the currency filter are OR conditions (search spans
    // from/to/remarks; currency matches from OR to). Two `OR` keys cannot live
    // on the same Prisma object, so each goes into the top-level `AND` array —
    // they compose as (search-OR) AND (currency-OR).
    const andConditions: Prisma.FXConversionWhereInput[] = [];

    // ── Search: from/to currency code / remarks ────────────────────────────
    if (trimmedSearch) {
      andConditions.push({
        OR: [
          {
            fromCurrency: {
              contains: trimmedSearch,
              mode: 'insensitive' as const,
            },
          },
          {
            toCurrency: {
              contains: trimmedSearch,
              mode: 'insensitive' as const,
            },
          },
          {
            remarks: { contains: trimmedSearch, mode: 'insensitive' as const },
          },
        ],
      });
    }

    // ── Currency filter: row touches this currency on either leg ───────────
    if (currency) {
      andConditions.push({
        OR: [{ fromCurrency: currency }, { toCurrency: currency }],
      });
    }

    // Half-open [dateFrom, dateTo) on `date` (ADR-30) — shared SSOT builder.
    const dateRange = buildDateRangeFilter(dateFrom, dateTo);

    const where: Prisma.FXConversionWhereInput = {
      portfolioId,
      deletedAt: null,
      ...(dateRange ? { date: dateRange } : {}),
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
    };

    // `date` is the only sortable column today (FxConversionSortBy = 'date');
    // the param keeps the contract symmetric with cashflows / transactions and
    // leaves room for future columns. createdAt is the deterministic tiebreak
    // and follows the same direction so an ascending sort fully reverses.
    const dir = sortDir ?? 'desc';
    const sortField = sortBy ?? 'date';
    const orderBy: Prisma.FXConversionOrderByWithRelationInput[] = [
      { [sortField]: dir },
      { createdAt: dir },
    ];

    const totalItems = await this.prisma.fXConversion.count({ where });
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    const fxConversions = await this.prisma.fXConversion.findMany({
      where,
      orderBy,
      skip,
      take: pageSize,
    });

    return {
      data: fxConversions.map(toResponseDto),
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  async create(
    userId: string,
    dto: CreateFXConversionDto,
  ): Promise<FXConversionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.fXConversion.create({
        data: {
          portfolioId,
          date: new Date(dto.date),
          fromCurrency: dto.fromCurrency,
          fromAmount: dto.fromAmount,
          toCurrency: dto.toCurrency,
          toAmount: dto.toAmount,
          transactionCostCurrency: dto.transactionCostCurrency,
          transactionCost: dto.transactionCost,
          remarks: dto.remarks ?? null,
          tags: dto.tags,
          // Linkage to a recurring template is generator-internal only — the
          // public API can never set it (multi-tenancy quota integrity).
          recurringFXConversionId: null,
        },
      });
      await applyFXConversionToBalance(tx, row);
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([row.date]),
      );
      return row;
    });

    return toResponseDto(created);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdateFXConversionDto,
  ): Promise<FXConversionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.fXConversion.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`FX conversion with ID ${id} not found`);
      }

      const updateData: Prisma.FXConversionUpdateInput = {};
      if (dto.date !== undefined) updateData.date = new Date(dto.date);
      if (dto.fromCurrency !== undefined)
        updateData.fromCurrency = dto.fromCurrency;
      if (dto.fromAmount !== undefined) updateData.fromAmount = dto.fromAmount;
      if (dto.toCurrency !== undefined) updateData.toCurrency = dto.toCurrency;
      if (dto.toAmount !== undefined) updateData.toAmount = dto.toAmount;
      if (dto.transactionCostCurrency !== undefined)
        updateData.transactionCostCurrency = dto.transactionCostCurrency;
      if (dto.transactionCost !== undefined)
        updateData.transactionCost = dto.transactionCost;
      if (dto.remarks !== undefined) updateData.remarks = dto.remarks;
      if (dto.tags !== undefined) updateData.tags = dto.tags;

      // Reverse-then-apply: collapses any combination of currency/amount/cost
      // changes into one consistent path with no special-cases.
      await reverseFXConversionFromBalance(tx, existing);
      const next = await tx.fXConversion.update({
        where: { id },
        data: updateData,
      });
      await applyFXConversionToBalance(tx, next);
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
      const existing = await tx.fXConversion.findUnique({ where: { id } });
      if (
        !existing ||
        existing.portfolioId !== portfolioId ||
        existing.deletedAt !== null
      ) {
        throw new NotFoundException(`FX conversion with ID ${id} not found`);
      }
      await reverseFXConversionFromBalance(tx, existing);
      // Soft-delete: archive the row, keep audit trail. See convention #13 (soft delete).
      await tx.fXConversion.update({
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
      const existing = await tx.fXConversion.findMany({
        where: { id: { in: ids }, portfolioId, deletedAt: null },
      });
      if (existing.length === 0) return { deleted: 0 };
      for (const fx of existing) {
        await reverseFXConversionFromBalance(tx, fx);
      }
      const now = new Date();
      const result = await tx.fXConversion.updateMany({
        where: { id: { in: existing.map((fx) => fx.id) } },
        data: { deletedAt: now },
      });
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay(existing.map((fx) => fx.date)),
      );
      return { deleted: result.count };
    });
  }
}

function toResponseDto(fx: FXConversion): FXConversionResponseDto {
  return {
    id: fx.id,
    portfolioId: fx.portfolioId,
    date: fx.date.toISOString(),
    fromCurrency: fx.fromCurrency,
    fromAmount: fx.fromAmount.toFixed(),
    toCurrency: fx.toCurrency,
    toAmount: fx.toAmount.toFixed(),
    transactionCostCurrency: fx.transactionCostCurrency,
    transactionCost: fx.transactionCost.toFixed(),
    remarks: fx.remarks,
    tags: fx.tags,
    recurringFXConversionId: fx.recurringFXConversionId,
    createdAt: fx.createdAt.toISOString(),
  };
}
