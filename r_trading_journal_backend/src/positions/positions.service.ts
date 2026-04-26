import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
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

@Injectable()
export class PositionsService {
  private readonly logger = new Logger(PositionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
  ) {}

  async findAll(
    userId: string,
    page: number = 1,
    pageSize: number = 50,
    search?: string,
  ): Promise<PaginatedPositionsDto> {
    // Build search filter
    const searchFilter = search
      ? {
          OR: [
            { ticker: { contains: search, mode: 'insensitive' as const } },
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
    const totalItems = await this.prisma.position.count({ where });

    // Calculate pagination
    const totalPages = Math.ceil(totalItems / pageSize);
    const skip = (page - 1) * pageSize;

    // Fetch positions
    const positions = await this.prisma.position.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
      skip,
      take: pageSize,
    });

    // Map to response DTOs
    const data: PositionResponseDto[] = positions.map((position) => ({
      id: position.id,
      userId: position.userId,
      ticker: position.ticker,
      assetType: position.assetType,
      exchange: position.exchange,
      currency: position.currency,
      entryDate: position.entryDate.toISOString(),
      exitDate: position.exitDate ? position.exitDate.toISOString() : null,
      initialStopLoss: position.initialStopLoss?.toString() ?? null,
      currentStopLoss: position.currentStopLoss?.toString() ?? null,
      tags: position.tags,
      remarks: position.remarks,
      coinGeckoId: position.coinGeckoId,
      exchangeId: position.exchangeId,
      finnhubSymbolId: position.finnhubSymbolId,
      createdAt: position.createdAt.toISOString(),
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
    createPositionDto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    // Validate stock ticker against Finnhub and prime Redis cache before creating the DB row.
    // This ensures: (a) invalid symbols are rejected immediately, (b) prices are available
    // without waiting for the next background refresh cycle.
    // STOCK positions require both exchangeId and finnhubSymbolId (resolved by the symbol-search
    // flow); CRYPTO positions must not supply them.
    let resolvedExchangeName: string | null = null;
    if (createPositionDto.assetType === AssetType.STOCK) {
      if (!createPositionDto.exchangeId || !createPositionDto.finnhubSymbolId) {
        throw new BadRequestException({
          errorCode: 'MISSING_EXCHANGE_RESOLUTION',
          message:
            'STOCK positions require both exchangeId and finnhubSymbolId.',
        });
      }
      const exchange = await this.prisma.exchange.findUnique({
        where: { id: createPositionDto.exchangeId },
      });
      if (!exchange) {
        throw new BadRequestException({
          errorCode: 'INVALID_EXCHANGE_ID',
          message: `Unknown exchangeId: ${createPositionDto.exchangeId}`,
        });
      }
      resolvedExchangeName = exchange.name;
    } else if (
      createPositionDto.exchangeId ||
      createPositionDto.finnhubSymbolId
    ) {
      throw new BadRequestException({
        errorCode: 'EXCHANGE_FIELDS_NOT_ALLOWED',
        message:
          'exchangeId and finnhubSymbolId are only valid for STOCK positions.',
      });
    }

    if (createPositionDto.assetType === AssetType.STOCK) {
      try {
        const outcome = await this.stockRefresh.primeCacheIfMissing(
          createPositionDto.ticker,
          createPositionDto.finnhubSymbolId,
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
            `Cannot validate new ticker ${createPositionDto.ticker} — Finnhub rate limit exhausted`,
          );
          throw new ServiceUnavailableException({
            errorCode: 'FINNHUB_RATE_LIMITED',
            message:
              'Too many requests are being processed. Please try creating your position again in a moment.',
          });
        }

        if (outcome === 'FETCH_ERROR') {
          this.logger.warn(
            `Cannot validate new ticker ${createPositionDto.ticker} — transient Finnhub error`,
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
            `Rejected position creation for invalid stock symbol: ${createPositionDto.ticker}`,
          );
          throw new BadRequestException({
            errorCode: 'INVALID_STOCK_SYMBOL',
            ticker: createPositionDto.ticker,
            message: `Stock symbol "${createPositionDto.ticker}" could not be found. Please check the ticker and try again.`,
          });
        }
        if (
          error instanceof ServiceUnavailableException ||
          error instanceof BadRequestException
        ) {
          throw error;
        }
        this.logger.error(
          `Unexpected error in primeCacheIfMissing for ${createPositionDto.ticker}: ` +
            `${error instanceof Error ? error.message : error}`,
        );
        throw new InternalServerErrorException({ errorCode: 'INTERNAL_ERROR' });
      }
    }

    // Create position in database. For STOCK, exchange display name is derived from
    // the Exchange row. For CRYPTO, the field is empty (no exchange concept).
    const position = await this.prisma.position.create({
      data: {
        ticker: createPositionDto.ticker,
        assetType: createPositionDto.assetType,
        exchange: resolvedExchangeName ?? '',
        currency: createPositionDto.currency ?? 'USD',
        entryDate: new Date(createPositionDto.entryDate),
        exitDate: createPositionDto.exitDate
          ? new Date(createPositionDto.exitDate)
          : null,
        initialStopLoss: createPositionDto.initialStopLoss ?? null,
        currentStopLoss: createPositionDto.currentStopLoss ?? null,
        tags: createPositionDto.tags,
        remarks: createPositionDto.remarks ?? null,
        coinGeckoId: createPositionDto.coinGeckoId ?? null,
        finnhubSymbolId: createPositionDto.finnhubSymbolId ?? null,
        user: {
          connect: { id: userId },
        },
        ...(createPositionDto.exchangeId
          ? { exchangeRef: { connect: { id: createPositionDto.exchangeId } } }
          : {}),
      },
    });

    // Prime Redis cache for the new CRYPTO position so the price is available
    // immediately — without this, the frontend would see a missing price for up to
    // 5 minutes until the next CryptoRefreshService cycle runs.
    if (position.assetType === 'CRYPTO' && position.coinGeckoId) {
      await this.cryptoRefresh.primeCacheForCoin(
        position.ticker,
        position.coinGeckoId,
      );
    }

    // Map to response DTO
    return {
      id: position.id,
      userId: position.userId,
      ticker: position.ticker,
      assetType: position.assetType,
      exchange: position.exchange,
      currency: position.currency,
      entryDate: position.entryDate.toISOString(),
      exitDate: position.exitDate ? position.exitDate.toISOString() : null,
      initialStopLoss: position.initialStopLoss?.toString() ?? null,
      currentStopLoss: position.currentStopLoss?.toString() ?? null,
      tags: position.tags,
      remarks: position.remarks,
      coinGeckoId: position.coinGeckoId,
      exchangeId: position.exchangeId,
      finnhubSymbolId: position.finnhubSymbolId,
      createdAt: position.createdAt.toISOString(),
    };
  }

  async update(
    id: string,
    userId: string,
    updatePositionDto: UpdatePositionDto,
  ): Promise<PositionResponseDto> {
    // Verify ownership
    const position = await this.prisma.position.findUnique({
      where: { id },
    });

    if (!position) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    if (position.userId !== userId) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    // Build update data — only mutable fields; ticker/assetType/exchange/currency are immutable
    const updateData: Prisma.PositionUpdateInput = {};

    if (updatePositionDto.entryDate !== undefined) {
      updateData.entryDate = new Date(updatePositionDto.entryDate);
    }
    if (updatePositionDto.initialStopLoss !== undefined) {
      updateData.initialStopLoss = updatePositionDto.initialStopLoss;
    }
    if (updatePositionDto.currentStopLoss !== undefined) {
      updateData.currentStopLoss = updatePositionDto.currentStopLoss;
    }
    if (updatePositionDto.tags !== undefined) {
      updateData.tags = updatePositionDto.tags;
    }
    if (updatePositionDto.remarks !== undefined) {
      updateData.remarks = updatePositionDto.remarks;
    }

    // Update position
    const updatedPosition = await this.prisma.position.update({
      where: { id },
      data: updateData,
    });

    // Map to response DTO
    return {
      id: updatedPosition.id,
      userId: updatedPosition.userId,
      ticker: updatedPosition.ticker,
      assetType: updatedPosition.assetType,
      exchange: updatedPosition.exchange,
      currency: updatedPosition.currency,
      entryDate: updatedPosition.entryDate.toISOString(),
      exitDate: updatedPosition.exitDate
        ? updatedPosition.exitDate.toISOString()
        : null,
      initialStopLoss: updatedPosition.initialStopLoss?.toString() ?? null,
      currentStopLoss: updatedPosition.currentStopLoss?.toString() ?? null,
      tags: updatedPosition.tags,
      remarks: updatedPosition.remarks,
      coinGeckoId: updatedPosition.coinGeckoId,
      exchangeId: updatedPosition.exchangeId,
      finnhubSymbolId: updatedPosition.finnhubSymbolId,
      createdAt: updatedPosition.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership
    const position = await this.prisma.position.findUnique({
      where: { id },
    });

    if (!position) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    if (position.userId !== userId) {
      throw new NotFoundException(`Position with ID ${id} not found`);
    }

    // Delete position (cascade will delete related transactions)
    await this.prisma.position.delete({
      where: { id },
    });
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number }> {
    // Verify all positions belong to the user
    const positions = await this.prisma.position.findMany({
      where: {
        id: { in: ids },
        userId,
      },
      select: { id: true },
    });

    const validIds = positions.map((p) => p.id);

    // Delete only the positions that belong to the user
    const result = await this.prisma.position.deleteMany({
      where: {
        id: { in: validIds },
        userId,
      },
    });

    return { deleted: result.count };
  }
}
