import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Position, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetType,
  CreatePositionDto,
  UpdatePositionDto,
  PaginatedPositionsDto,
  PositionResponseDto,
} from './dto';
import { StockRefreshService } from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { InvalidStockSymbolError } from '../market-data/errors/invalid-stock-symbol.error';
import { PortfolioService } from '../portfolio/portfolio.service';
import { archiveTransactionsForPosition } from '../portfolio/write-hooks';

@Injectable()
export class PositionsService {
  private readonly logger = new Logger(PositionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
    private readonly portfolio: PortfolioService,
  ) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedPositionsDto> {
    // NOTE: Step C will rewrite this to read from /positions/open and
    // /positions/closed. For Step B we keep a thin pass-through that returns
    // raw Position rows (no enrichment) so the existing endpoint compiles.
    // The frontend will switch to the new endpoints in Step D.
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const where: Prisma.PositionWhereInput = {
      portfolioId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { ticker: { contains: search, mode: 'insensitive' as const } },
              { remarks: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const totalItems = await this.prisma.position.count({ where });
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const skip = (page - 1) * pageSize;

    const rows = await this.prisma.position.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize,
    });

    return {
      data: rows.map(toResponseDto),
      pagination: { page, pageSize, totalItems, totalPages },
    };
  }

  async create(
    userId: string,
    dto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    let resolvedExchangeName: string | null = null;
    if (dto.assetType === AssetType.STOCK) {
      if (!dto.exchangeId || !dto.canonicalSymbol) {
        throw new BadRequestException({
          errorCode: 'MISSING_EXCHANGE_RESOLUTION',
          message:
            'STOCK positions require both exchangeId and canonicalSymbol.',
        });
      }
      const exchange = await this.prisma.exchange.findUnique({
        where: { id: dto.exchangeId },
      });
      if (!exchange) {
        throw new BadRequestException({
          errorCode: 'INVALID_EXCHANGE_ID',
          message: `Unknown exchangeId: ${dto.exchangeId}`,
        });
      }
      resolvedExchangeName = exchange.name;
    } else if (dto.exchangeId || dto.canonicalSymbol) {
      throw new BadRequestException({
        errorCode: 'EXCHANGE_FIELDS_NOT_ALLOWED',
        message:
          'exchangeId and canonicalSymbol are only valid for STOCK positions.',
      });
    }

    // CRYPTO positions require a coinGeckoId to be priceable. Without it we
    // can't prime the cache or fetch live price, and the position would
    // silently render with no current price. Reject upfront.
    // (CoinGecko is the current provider; renaming this to a provider-agnostic
    //  field is a P3 follow-up — see TODO.md.)
    if (dto.assetType === AssetType.CRYPTO && !dto.coinGeckoId) {
      throw new BadRequestException({
        errorCode: 'MISSING_COIN_GECKO_ID',
        message: 'CRYPTO positions require coinGeckoId.',
      });
    }

    if (dto.assetType === AssetType.STOCK) {
      try {
        const outcome = await this.stockRefresh.primeCacheIfMissing(
          dto.ticker,
          dto.canonicalSymbol,
        );
        if (outcome === 'NOT_CONFIGURED') {
          this.logger.error(
            `Cannot create STOCK position — Finnhub is not configured`,
          );
          throw new ServiceUnavailableException({
            errorCode: 'MARKET_DATA_SERVICE_UNAVAILABLE',
            message:
              'Market data service is not available. Please contact support.',
          });
        }
        if (outcome === 'RATE_LIMITED') {
          this.logger.warn(
            `Cannot validate new ticker ${dto.ticker} — Finnhub rate limit exhausted`,
          );
          throw new ServiceUnavailableException({
            errorCode: 'FINNHUB_RATE_LIMITED',
            message:
              'Too many requests are being processed. Please try creating your position again in a moment.',
          });
        }
        if (outcome === 'FETCH_ERROR') {
          this.logger.warn(
            `Cannot validate new ticker ${dto.ticker} — transient Finnhub error`,
          );
          throw new ServiceUnavailableException({
            errorCode: 'FINNHUB_FETCH_ERROR',
            message:
              'Unable to reach market data service. Please try creating your position again shortly.',
          });
        }
        // CACHED / ALREADY_CACHED → proceed silently
      } catch (error) {
        if (error instanceof InvalidStockSymbolError) {
          this.logger.warn(
            `Rejected position creation for invalid stock symbol: ${dto.ticker}`,
          );
          throw new BadRequestException({
            errorCode: 'INVALID_STOCK_SYMBOL',
            ticker: dto.ticker,
            message: `Stock symbol "${dto.ticker}" could not be found. Please check the ticker and try again.`,
          });
        }
        if (
          error instanceof ServiceUnavailableException ||
          error instanceof BadRequestException
        ) {
          throw error;
        }
        this.logger.error(
          `Unexpected error in primeCacheIfMissing for ${dto.ticker}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
        throw new InternalServerErrorException({ errorCode: 'INTERNAL_ERROR' });
      }
    }

    const position = await this.prisma.position.create({
      data: {
        portfolioId,
        ticker: dto.ticker,
        assetType: dto.assetType,
        exchange: resolvedExchangeName ?? '',
        currency: dto.currency ?? 'USD',
        entryDate: new Date(dto.entryDate),
        exitDate: dto.exitDate ? new Date(dto.exitDate) : null,
        initialStopLoss: dto.initialStopLoss ?? null,
        currentStopLoss: dto.currentStopLoss ?? null,
        tags: dto.tags,
        remarks: dto.remarks ?? null,
        coinGeckoId: dto.coinGeckoId ?? null,
        canonicalSymbol: dto.canonicalSymbol ?? null,
        exchangeId: dto.exchangeId ?? null,
      },
    });

    if (position.assetType === 'CRYPTO' && position.coinGeckoId) {
      await this.cryptoRefresh.primeCacheForCoin(
        position.ticker,
        position.coinGeckoId,
      );
    }

    return toResponseDto(position);
  }

  async update(
    id: string,
    userId: string,
    dto: UpdatePositionDto,
  ): Promise<PositionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    const position = await this.prisma.position.findUnique({ where: { id } });
    if (
      !position ||
      position.portfolioId !== portfolioId ||
      position.deletedAt !== null
    ) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    const updateData: Prisma.PositionUpdateInput = {};
    if (dto.entryDate !== undefined)
      updateData.entryDate = new Date(dto.entryDate);
    if (dto.initialStopLoss !== undefined)
      updateData.initialStopLoss = dto.initialStopLoss;
    if (dto.currentStopLoss !== undefined)
      updateData.currentStopLoss = dto.currentStopLoss;
    if (dto.tags !== undefined) updateData.tags = dto.tags;
    if (dto.remarks !== undefined) updateData.remarks = dto.remarks;

    const updated = await this.prisma.position.update({
      where: { id },
      data: updateData,
    });

    return toResponseDto(updated);
  }

  async delete(id: string, userId: string): Promise<void> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    await this.prisma.$transaction(async (tx) => {
      const position = await tx.position.findUnique({ where: { id } });
      if (
        !position ||
        position.portfolioId !== portfolioId ||
        position.deletedAt !== null
      ) {
        throw new NotFoundException(`Position with ID ${id} not found`);
      }

      // Cascade-archive: every live transaction is archived through the same
      // helper Transactions.delete uses, so Balance impact is reversed
      // identically. Then archive the position itself.
      //
      // Deliberately DO NOT call `recomputePositionDenormalized` here — once
      // every txn is archived the replay would zero out the denormalized
      // columns, destroying the historical realisedPnl that audit tooling
      // (or a future "restore archived position" feature) may want to read
      // off the archived row.
      const liveTxns = await tx.transaction.findMany({
        where: { positionId: position.id, deletedAt: null },
      });
      await archiveTransactionsForPosition(tx, position, liveTxns);

      await tx.position.update({
        where: { id: position.id },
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
      const positions = await tx.position.findMany({
        where: { id: { in: ids }, portfolioId, deletedAt: null },
      });
      if (positions.length === 0) return { deleted: 0 };

      // Archive each position's live transactions through the shared helper
      // (each call sees a clean position, txns batch).
      // No `recomputePositionDenormalized` call here — see PositionsService.delete
      // for the rationale: post-archive zeroing would destroy realisedPnl history.
      for (const position of positions) {
        const liveTxns = await tx.transaction.findMany({
          where: { positionId: position.id, deletedAt: null },
        });
        await archiveTransactionsForPosition(tx, position, liveTxns);
      }

      const now = new Date();
      const result = await tx.position.updateMany({
        where: { id: { in: positions.map((p) => p.id) } },
        data: { deletedAt: now },
      });

      return { deleted: result.count };
    });
  }
}

function toResponseDto(p: Position): PositionResponseDto {
  return {
    id: p.id,
    portfolioId: p.portfolioId,
    ticker: p.ticker,
    assetType: p.assetType,
    exchange: p.exchange,
    currency: p.currency,
    entryDate: p.entryDate.toISOString(),
    exitDate: p.exitDate ? p.exitDate.toISOString() : null,
    initialStopLoss: p.initialStopLoss?.toString() ?? null,
    currentStopLoss: p.currentStopLoss?.toString() ?? null,
    tags: p.tags,
    remarks: p.remarks,
    coinGeckoId: p.coinGeckoId,
    exchangeId: p.exchangeId,
    canonicalSymbol: p.canonicalSymbol,
    createdAt: p.createdAt.toISOString(),
  };
}
