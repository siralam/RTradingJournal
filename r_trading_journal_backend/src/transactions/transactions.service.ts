import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AssetType,
  Position,
  Prisma,
  Transaction,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { buildDateRangeFilter } from '../common/date-range-filter';
import {
  applyTransactionToBalance,
  archiveTransactionsForPosition,
  recomputePositionDenormalized,
  reverseTransactionFromBalance,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
  customAnchorReachBackDate,
  syncCustomManualPriceFromTrade,
} from '../portfolio/write-hooks';
import {
  CreateTransactionDto,
  UpdateTransactionDto,
  PaginatedTransactionsDto,
  TransactionResponseDto,
} from './dto';
import type {
  TransactionFilter,
  TransactionSortBy,
  TransactionSortDir,
} from './dto';

type Tx = Prisma.TransactionClient;

/** Maps the wire-level type filter to the Prisma enum. `all` is handled apart. */
const TX_FILTER_TO_TYPE: Record<
  Exclude<TransactionFilter, 'all'>,
  TransactionType
> = {
  buy: TransactionType.BUY,
  sell: TransactionType.SELL,
  dividend: TransactionType.DIVIDEND,
  others: TransactionType.OTHERS,
};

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
    filter?: TransactionFilter,
    sortBy?: TransactionSortBy,
    sortDir?: TransactionSortDir,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<PaginatedTransactionsDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const trimmedSearch = search?.trim();

    // ── Transaction-type filter ────────────────────────────────────────────
    const typeFilter: Prisma.TransactionWhereInput =
      filter && filter !== 'all' ? { type: TX_FILTER_TO_TYPE[filter] } : {};

    // ── Search: ticker / type (exact enum) / remarks / company name ────────
    // `type` is a Postgres enum, so substring search no longer applies; include
    // it in the OR only when the (case-insensitive) term is an exact enum value.
    const txTypes = Object.values(TransactionType) as string[];
    const upperSearch = trimmedSearch?.toUpperCase();
    const typeOr: Prisma.TransactionWhereInput[] =
      upperSearch && txTypes.includes(upperSearch)
        ? [{ type: upperSearch as TransactionType }]
        : [];

    // The asset (company) name lives on the StockAsset / CryptoAsset master,
    // not on Transaction. Resolve the positions whose name matches and fold
    // their ids into the OR (positionId IN …) — robust against ticker /
    // canonicalSymbol normalisation differences. Mirrors getClosedPositions.
    const nameMatchOr: Prisma.TransactionWhereInput[] = [];
    if (trimmedSearch) {
      const [stockHits, cryptoHits] = await Promise.all([
        this.prisma.stockAsset.findMany({
          where: { name: { contains: trimmedSearch, mode: 'insensitive' } },
          select: { canonicalSymbol: true },
        }),
        this.prisma.cryptoAsset.findMany({
          where: { name: { contains: trimmedSearch, mode: 'insensitive' } },
          select: { id: true },
        }),
      ]);
      const stockSymbols = stockHits.map((s) => s.canonicalSymbol);
      const cryptoIds = cryptoHits.map((c) => c.id);
      if (stockSymbols.length > 0 || cryptoIds.length > 0) {
        const nameMatchPositionWhere: Prisma.PositionWhereInput[] = [];
        if (stockSymbols.length > 0) {
          nameMatchPositionWhere.push({
            canonicalSymbol: { in: stockSymbols },
          });
          // Legacy null-canonicalSymbol fallback is STOCK-only (see ADR / the
          // getClosedPositions note) so a CRYPTO ticker can't match a STOCK.
          nameMatchPositionWhere.push({
            canonicalSymbol: null,
            ticker: { in: stockSymbols },
            assetType: AssetType.STOCK,
          });
        }
        if (cryptoIds.length > 0) {
          nameMatchPositionWhere.push({ cryptoAssetId: { in: cryptoIds } });
        }
        const matchedPositions = await this.prisma.position.findMany({
          where: { portfolioId, OR: nameMatchPositionWhere },
          select: { id: true },
        });
        if (matchedPositions.length > 0) {
          nameMatchOr.push({
            positionId: { in: matchedPositions.map((p) => p.id) },
          });
        }
      }
    }

    const searchFilter: Prisma.TransactionWhereInput = trimmedSearch
      ? {
          OR: [
            {
              ticker: { contains: trimmedSearch, mode: 'insensitive' as const },
            },
            ...typeOr,
            {
              remarks: {
                contains: trimmedSearch,
                mode: 'insensitive' as const,
              },
            },
            ...nameMatchOr,
          ],
        }
      : {};

    // Half-open [dateFrom, dateTo) on `date` (ADR-30) — shared SSOT builder.
    const dateRange = buildDateRangeFilter(dateFrom, dateTo);

    const where: Prisma.TransactionWhereInput = {
      portfolioId,
      deletedAt: null,
      ...typeFilter,
      ...(dateRange ? { date: dateRange } : {}),
      ...searchFilter,
    };

    const dir = sortDir ?? 'desc';
    // `date` is the only sortable column today (TransactionSortBy = 'date');
    // the param keeps the contract symmetric with closed positions and leaves
    // room for future columns. createdAt is the deterministic tiebreak and
    // follows the same direction so an ascending sort fully reverses.
    const sortField = sortBy ?? 'date';
    const orderBy: Prisma.TransactionOrderByWithRelationInput[] = [
      { [sortField]: dir },
      { createdAt: dir },
    ];
    const totalItems = await this.prisma.transaction.count({ where });
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    const transactions = await this.prisma.transaction.findMany({
      where,
      orderBy,
      skip,
      take: pageSize,
    });

    // Batch-resolve currency + display name for the page's positions.
    const positionIds = [...new Set(transactions.map((t) => t.positionId))];
    const positions =
      positionIds.length > 0
        ? await this.prisma.position.findMany({
            // portfolioId is redundant (the ids come from this portfolio's
            // transactions) but kept explicit per the multi-tenancy convention.
            where: { id: { in: positionIds }, portfolioId },
            select: {
              id: true,
              currency: true,
              assetType: true,
              ticker: true,
              canonicalSymbol: true,
              cryptoAssetId: true,
              customName: true,
            },
          })
        : [];
    const currencyByPosition = new Map(
      positions.map((p) => [p.id, p.currency]),
    );
    const assetNames =
      positions.length > 0
        ? await this.portfolio.resolveAssetNamesByPosition(positions)
        : new Map<string, string | null>();

    return {
      data: transactions.map((t) =>
        toResponseDto(
          t,
          currencyByPosition.get(t.positionId) ?? null,
          assetNames.get(t.positionId) ?? null,
        ),
      ),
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
      select: { portfolioId: true, deletedAt: true, currency: true },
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

    // assetName is omitted here (this single-position read doesn't need the
    // company name); currency comes from the owning position.
    return transactions.map((t) => toResponseDto(t, position.currency));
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

      // CUSTOM write-through (ADR-51): the latest trade observation also
      // updates the stored manualPrice, so the "last known price" the user
      // sees is never out of step with the trade they just logged.
      const sync = await syncCustomManualPriceFromTrade(tx, position, row);

      // Invalidate the NAV snapshot store from this txn's date forward — for
      // a CUSTOM position the trade is an interpolation anchor, so also reach
      // back to the previous anchor (the preceding segment reshapes, ADR-51).
      // A sync that moved the manual anchor off its old day un-masks any
      // same-day trade there, so the old anchor's own reach-back is folded in
      // too (same masked-trade rule as the manual-price endpoint).
      const reachBack = await customAnchorReachBackDate(tx, position, row.date);
      const syncReachBack = sync.previousAnchorDate
        ? await customAnchorReachBackDate(tx, position, sync.previousAnchorDate)
        : null;
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([
          row.date,
          ...(reachBack ? [reachBack] : []),
          ...(syncReachBack ? [syncReachBack] : []),
        ]),
      );

      return { row, currency: position.currency };
    });

    return toResponseDto(created.row, created.currency);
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

      // CUSTOM write-through (ADR-51): the edited trade — in its NEW state —
      // syncs the stored manualPrice when it is the latest observation. When
      // the edited trade WAS the anchor source (pre-edit date == anchor), the
      // anchor is re-derived from the now-latest observation instead, so
      // backdating that trade can't orphan its old synced price.
      const anchorWasThisTrade =
        position.manualPriceUpdatedAt !== null &&
        existing.date.getTime() === position.manualPriceUpdatedAt.getTime();
      const sync = await syncCustomManualPriceFromTrade(tx, position, next, {
        rederiveFromLatest: anchorWasThisTrade,
      });

      // Edit → evict from the EARLIER of the old and new date (a moved date
      // changes NAV from whichever is earlier). CUSTOM: also reach back to
      // the anchor before that day (the preceding segment reshapes, ADR-51),
      // and — when the sync moved the manual anchor — before the OLD anchor
      // day too (its same-day trade gets un-masked).
      const earliestMutated =
        existing.date < next.date ? existing.date : next.date;
      const reachBack = await customAnchorReachBackDate(
        tx,
        position,
        earliestMutated,
      );
      const syncReachBack = sync.previousAnchorDate
        ? await customAnchorReachBackDate(tx, position, sync.previousAnchorDate)
        : null;
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([
          existing.date,
          next.date,
          ...(reachBack ? [reachBack] : []),
          ...(syncReachBack ? [syncReachBack] : []),
        ]),
      );

      return { row: next, currency: position.currency };
    });

    return toResponseDto(updated.row, updated.currency);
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
      // CUSTOM: a removed trade anchor re-straightens the line toward the
      // NEXT anchor from the PREVIOUS one — reach back to it (ADR-51).
      const reachBack = await customAnchorReachBackDate(
        tx,
        position,
        existing.date,
      );
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([existing.date, ...(reachBack ? [reachBack] : [])]),
      );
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

      // Evict from the earliest date across all removed txns. CUSTOM
      // positions additionally reach back one anchor per position (the
      // preceding interpolation segment reshapes, ADR-51).
      const evictionDates = existing.map((t) => t.date);
      for (const [positionId, txnsForPosition] of byPositionId) {
        const position = positionById.get(positionId);
        if (!position) continue;
        const reachBack = await customAnchorReachBackDate(
          tx,
          position,
          txnsForPosition.map((t) => t.date).reduce((m, d) => (d < m ? d : m)),
        );
        if (reachBack) evictionDates.push(reachBack);
      }
      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay(evictionDates),
      );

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

function toResponseDto(
  t: Transaction,
  currency: string | null = null,
  assetName: string | null = null,
): TransactionResponseDto {
  return {
    id: t.id,
    portfolioId: t.portfolioId,
    positionId: t.positionId,
    type: t.type,
    ticker: t.ticker,
    assetType: t.assetType,
    currency,
    assetName,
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
