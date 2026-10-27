import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Position, Prisma } from '@prisma/client';
import { serializeDecimal, Decimal } from '../common/decimal';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetType,
  CreatePositionDto,
  UpdatePositionDto,
  UpdateManualPriceDto,
  PositionResponseDto,
} from './dto';
import { StockRefreshService } from '../market-data/stock-refresh.service';
import type { NewListingCheck } from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { CryptoLivePriceRouter } from '../market-data/crypto-live-price.router';
import { StockAssetService } from '../market-data/stock-asset.service';
import { InvalidStockSymbolError } from '../market-data/errors/invalid-stock-symbol.error';
import { PortfolioService } from '../portfolio/portfolio.service';
import {
  archiveTransactionsForPosition,
  evictNavSnapshotsFrom,
  earliestAffectedDay,
} from '../portfolio/write-hooks';
import { isoDay } from '../common/nearest-prior-resolver';
import {
  BackfillService,
  PRIME_SYNC_TIMEOUT_MS,
} from '../historical-data/backfill.service';
import { stockListingSymbol } from '../market-data/stock-price-cache';

@Injectable()
export class PositionsService {
  private readonly logger = new Logger(PositionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
    private readonly cryptoLivePrices: CryptoLivePriceRouter,
    private readonly stockAsset: StockAssetService,
    private readonly portfolio: PortfolioService,
    private readonly backfillService: BackfillService,
  ) {}

  async create(
    userId: string,
    dto: CreatePositionDto,
  ): Promise<PositionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    let resolvedExchangeName: string | null = null;
    let resolvedCryptoAsset: { id: string; symbol: string } | null = null;
    if (dto.assetType !== AssetType.CRYPTO && dto.cryptoAssetId) {
      throw new BadRequestException({
        errorCode: 'CRYPTO_ASSET_NOT_ALLOWED',
        message: 'cryptoAssetId is only valid for CRYPTO positions.',
      });
    }
    if (dto.assetType !== AssetType.CUSTOM && dto.customName !== undefined) {
      throw new BadRequestException({
        errorCode: 'CUSTOM_NAME_NOT_ALLOWED',
        message:
          'customName is only valid for CUSTOM positions — STOCK/CRYPTO names resolve from the asset masters.',
      });
    }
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

    if (dto.assetType === AssetType.CRYPTO) {
      if (!dto.cryptoAssetId) {
        throw new BadRequestException({
          errorCode: 'MISSING_CRYPTO_ASSET_ID',
          message: 'CRYPTO positions require cryptoAssetId.',
        });
      }
      const cryptoAsset = await this.prisma.cryptoAsset.findUnique({
        where: { id: dto.cryptoAssetId },
        select: { id: true, symbol: true },
      });
      if (!cryptoAsset) {
        throw new BadRequestException({
          errorCode: 'INVALID_CRYPTO_ASSET_ID',
          message: `Unknown cryptoAssetId: ${dto.cryptoAssetId}`,
        });
      }
      const priceable = await this.cryptoLivePrices.isLivePriceable(
        cryptoAsset.id,
      );
      if (!priceable) {
        throw new BadRequestException({
          errorCode: 'CRYPTO_ASSET_NOT_PRICEABLE',
          message: 'Selected crypto asset has no live price source mapping.',
        });
      }
      resolvedCryptoAsset = cryptoAsset;
    }

    // Set when the new-ticker check reused the price the user just looked up;
    // written to the shared price cache only after the position is saved.
    let reusedQuote: Extract<
      NewListingCheck,
      { outcome: 'QUOTE_REUSED' }
    > | null = null;
    if (dto.assetType === AssetType.STOCK) {
      try {
        const check = await this.stockRefresh.checkListingForNewPosition(
          dto.ticker,
          dto.canonicalSymbol,
        );
        if (check.outcome === 'QUOTE_REUSED') reusedQuote = check;
        const outcome = check.outcome;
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
        // CACHED / ALREADY_CACHED / QUOTE_REUSED → proceed silently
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
          `Unexpected error in checkListingForNewPosition for ${dto.ticker}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
        throw new InternalServerErrorException({ errorCode: 'INTERNAL_ERROR' });
      }
    }

    const position = await this.prisma.position.create({
      data: {
        portfolioId,
        ticker: resolvedCryptoAsset?.symbol ?? dto.ticker,
        assetType: dto.assetType,
        exchange: resolvedExchangeName ?? '',
        currency: dto.currency ?? 'USD',
        entryDate: new Date(dto.entryDate),
        exitDate: dto.exitDate ? new Date(dto.exitDate) : null,
        initialStopLoss: dto.initialStopLoss ?? null,
        currentStopLoss: dto.currentStopLoss ?? null,
        tags: dto.tags,
        remarks: dto.remarks ?? null,
        benchmark: dto.benchmark ?? null,
        targetNavPercent: dto.targetNavPercent ?? null,
        cryptoAssetId: resolvedCryptoAsset?.id ?? null,
        canonicalSymbol: dto.canonicalSymbol ?? null,
        exchangeId: dto.exchangeId ?? null,
        // Trimmed-empty collapses to null on purpose: a whitespace-only name is
        // "no name", and customName must never be an empty string (schema doc).
        customName:
          dto.assetType === AssetType.CUSTOM
            ? dto.customName?.trim() || null
            : null,
        // manualPrice / manualPriceUpdatedAt deliberately NOT settable at
        // create: the entry transaction supplies the first observed price
        // (the read-path fallback), and every later update goes through the
        // dedicated manual-price endpoint so eviction always runs.
      },
    });

    if (reusedQuote) {
      // The listing is now held, so the refresh loop keeps this price current
      // from here. The position is already saved: a failed cache write must
      // not turn into an error (the user would retry and add it twice). The
      // dashboard's missing-price self-heal fetches the price instead.
      try {
        await this.stockRefresh.cacheQuoteForNewPosition(
          reusedQuote.listing,
          reusedQuote.record,
        );
      } catch (err) {
        this.logger.warn(
          `Could not cache the reused quote for ${reusedQuote.listing}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (position.assetType === 'CRYPTO' && position.cryptoAssetId) {
      await this.cryptoRefresh.primeCacheForAsset(
        position.ticker,
        position.cryptoAssetId,
      );
    }

    // Register the stock instrument master (StockAsset) so the position's
    // display name resolves. Fire-and-forget + best-effort: it ensures the row
    // (reference copy of exchange/currency) and kicks a Yahoo name fetch, but
    // must NEVER block or fail the create — the name is non-critical and the
    // cron backfill is the catch-up. (Crypto names already come from the
    // existing CryptoAsset row, so no equivalent write is needed there.)
    if (position.assetType === 'STOCK') {
      // `.catch` at the call site (not just inside the method) so the
      // fire-and-forget can never surface as an unhandled rejection even if a
      // future edit moves an await outside the method's internal try/catch.
      void this.stockAsset
        .registerFromPosition({
          canonicalSymbol: position.canonicalSymbol,
          ticker: position.ticker,
          exchangeId: position.exchangeId,
          currency: position.currency,
        })
        .catch((err) =>
          this.logger.warn(
            `StockAsset registration failed for position ${position.id}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }

    // Prime historical backfill (design §6.6 parts 1 + 3) so the dashboard
    // does not show "0" / blank for up to 6 h (regular tick interval) — or
    // days, for STOCK during US market hours behind the off-hours gate. The
    // enqueue write inside `primeKey` is awaited so the next
    // `GET /portfolio/nav/history` call observes the new key in
    // `pending: [...]` (§6.6 part 2); the provider fetch is best-effort
    // synchronous (waited for up to `PRIME_SYNC_TIMEOUT_MS` so a healthy
    // provider populates the curve immediately) and falls back to
    // fire-and-forget on timeout. Idempotent for already-tracked keys.
    //
    // **Never fail the create on prime errors** (§6.6 invariant: the write
    // path must not hard-depend on a provider — and by extension, must not
    // hard-depend on any prime-step DB hiccup either): the position is
    // already persisted at this point, so surfacing a prime error to the
    // user would misleadingly imply create failed. Any unreached key drops
    // back to the regular 6 h tick.
    await this.primeBackfillForPosition(position).catch((err) => {
      // `error` (not `warn`): primeKey's only awaited step is a local DB
      // write — if that surfaces here it usually means a real Postgres /
      // schema problem, not a transient provider hiccup. Worth a loud
      // signal so a recurring issue gets attention.
      this.logger.error(
        `Backfill prime failed for position ${position.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return toResponseDto(position);
  }

  private async primeBackfillForPosition(position: Position): Promise<void> {
    // FX is intentionally NOT primed here: `FxBackfiller.discoverKeys`
    // returns the full SUPPORTED_CURRENCIES set unconditionally, so every
    // non-USD currency's FX history is populated by the regular tick from
    // first deploy — no demand-driven catch-up needed. Only stock tickers
    // and crypto-ids are genuinely new-symbol-introducing entities that
    // require priming.
    //
    // Edge case acknowledged: a non-USD STOCK position created in the
    // ~30 s window between app boot and the first `BackfillService` tick
    // (FIRST_RUN_DELAY_MS) would see its FX `backfill_state` row not yet
    // enqueued. The sweep correctly gaps that day until the FX row lands,
    // and the §6.6-part-2 `pending` field surfaces the in-flight backfill,
    // so the worst-case UX is "building history" for <1 minute — accepted.
    // Do NOT reintroduce a defensive FX prime here on that grounds.
    // CUSTOM positions have no provider and no backfill key — they fall
    // through both branches on purpose (historical prices are interpolated
    // from the position's own transactions + manual price at sweep time).
    const warmupOptions = { syncTimeoutMs: PRIME_SYNC_TIMEOUT_MS };
    if (position.assetType === 'CRYPTO' && position.cryptoAssetId) {
      await this.backfillService.primeKey(
        'CRYPTO',
        position.cryptoAssetId,
        warmupOptions,
      );
    } else if (position.assetType === 'STOCK') {
      // Stock backfill key = the listing (same key the sweep, the
      // fact-version, the §6.6 part-2 pending list and the live cache use).
      await this.backfillService.primeKey(
        'STOCK',
        stockListingSymbol(position),
        warmupOptions,
      );
    }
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

    if ('currency' in dto) {
      throw new BadRequestException({
        errorCode: 'POSITION_CURRENCY_IMMUTABLE',
        message:
          'Position currency cannot be changed after creation because transactions use it to update balances.',
      });
    }

    const updateData: Prisma.PositionUpdateInput = {};
    if (dto.customName !== undefined) {
      if (position.assetType !== 'CUSTOM') {
        throw new BadRequestException({
          errorCode: 'CUSTOM_NAME_NOT_ALLOWED',
          message:
            'customName is only valid for CUSTOM positions — STOCK/CRYPTO names resolve from the asset masters.',
        });
      }
      // null (or a whitespace-only string) clears the name — never stored as
      // an empty string.
      updateData.customName = dto.customName?.trim() || null;
    }
    if (dto.entryDate !== undefined)
      updateData.entryDate = new Date(dto.entryDate);
    if (dto.initialStopLoss !== undefined)
      updateData.initialStopLoss = dto.initialStopLoss;
    if (dto.currentStopLoss !== undefined)
      updateData.currentStopLoss = dto.currentStopLoss;
    if (dto.tags !== undefined) updateData.tags = dto.tags;
    if (dto.remarks !== undefined) updateData.remarks = dto.remarks;
    if (dto.benchmark !== undefined) updateData.benchmark = dto.benchmark;
    if (dto.targetNavPercent !== undefined)
      updateData.targetNavPercent = dto.targetNavPercent;

    const updated = await this.prisma.position.update({
      where: { id },
      data: updateData,
    });

    return toResponseDto(updated);
  }

  /**
   * Set the manual price of a CUSTOM position (ADR-51). A dedicated endpoint —
   * deliberately NOT a field on the generic update — because the manual price
   * participates in historical NAV (the final interpolation segment), so
   * changing it is a NAV-affecting mutation whose snapshot eviction must be
   * impossible to skip.
   *
   * Eviction day: re-anchoring the manual price reshapes the interpolation
   * line from the trade anchor immediately BEFORE the previous manual anchor
   * (removing the old anchor bends the segment that led into it; adding the
   * new anchor at "now" only reshapes after the last trade, which is never
   * earlier). The interpolation is DAY-granular and a same-UTC-day tie is won
   * by the manual anchor (ADR-51), so a trade sharing the old anchor's UTC
   * day was MASKED by it — the preceding segment starts at the last trade
   * STRICTLY BEFORE that day, not merely before the anchor instant. So: last
   * BUY/SELL strictly before the UTC day of the previous
   * `manualPriceUpdatedAt` ("now" when no anchor existed yet) — falling back
   * to the position's `entryDate` when no such trade exists (a conservative
   * earlier bound; a trade-less position has quantity 0 forever, so the
   * eviction is then a harmless no-op day).
   */
  async updateManualPrice(
    id: string,
    userId: string,
    dto: UpdateManualPriceDto,
  ): Promise<PositionResponseDto> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);

    if (new Decimal(dto.price).isNegative()) {
      throw new BadRequestException({
        errorCode: 'INVALID_MANUAL_PRICE',
        message: 'Manual price cannot be negative.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const position = await tx.position.findUnique({ where: { id } });
      if (
        !position ||
        position.portfolioId !== portfolioId ||
        position.deletedAt !== null
      ) {
        throw new NotFoundException(`Position with ID ${id} not found`);
      }
      if (position.assetType !== AssetType.CUSTOM) {
        throw new BadRequestException({
          errorCode: 'MANUAL_PRICE_NOT_ALLOWED',
          message:
            'Manual price is only valid for CUSTOM positions — STOCK/CRYPTO prices come from market data.',
        });
      }

      const now = new Date();
      const previousAnchor = position.manualPriceUpdatedAt ?? now;
      // The anchor can sit in the FUTURE (the trade write-through stamps the
      // TXN date, and transaction dates are not future-guarded). Both ends'
      // segments reshape — the removed old anchor's AND the new "now"
      // anchor's — so the reach-back reference is the EARLIER of the two.
      const evictionRef = previousAnchor < now ? previousAnchor : now;
      // Strictly before the reference's UTC DAY (not its instant): a same-day
      // trade is masked by the manual anchor in the day-granular model, so
      // the reshaped segment reaches back past it. See the method doc.
      const previousAnchorDayStart = new Date(
        `${isoDay(evictionRef)}T00:00:00.000Z`,
      );
      const lastTradeBeforeAnchor = await tx.transaction.findFirst({
        where: {
          positionId: id,
          deletedAt: null,
          type: { in: ['BUY', 'SELL'] },
          date: { lt: previousAnchorDayStart },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: { date: true },
      });

      const updated = await tx.position.update({
        where: { id },
        data: { manualPrice: dto.price, manualPriceUpdatedAt: now },
      });

      await evictNavSnapshotsFrom(
        tx,
        portfolioId,
        earliestAffectedDay([
          lastTradeBeforeAnchor?.date ?? position.entryDate,
        ]),
      );

      return toResponseDto(updated);
    });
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

      // Archiving the position's transactions changes NAV from the earliest of
      // them forward. A position with no transactions has no NAV impact.
      if (liveTxns.length > 0) {
        await evictNavSnapshotsFrom(
          tx,
          portfolioId,
          earliestAffectedDay(liveTxns.map((t) => t.date)),
        );
      }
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
      const archivedTxnDates: Date[] = [];
      for (const position of positions) {
        const liveTxns = await tx.transaction.findMany({
          where: { positionId: position.id, deletedAt: null },
        });
        archivedTxnDates.push(...liveTxns.map((t) => t.date));
        await archiveTransactionsForPosition(tx, position, liveTxns);
      }

      const now = new Date();
      const result = await tx.position.updateMany({
        where: { id: { in: positions.map((p) => p.id) } },
        data: { deletedAt: now },
      });

      // Evict from the earliest archived transaction across all deleted
      // positions. Bare positions (no transactions) contribute nothing.
      if (archivedTxnDates.length > 0) {
        await evictNavSnapshotsFrom(
          tx,
          portfolioId,
          earliestAffectedDay(archivedTxnDates),
        );
      }

      return { deleted: result.count };
    });
  }

  /**
   * DEV-ONLY: wipe every position (and, by cascade-archive, every transaction)
   * for the user's default portfolio. Delegates to {@link bulkDelete} so the
   * Balance impact is reversed and NAV snapshots are evicted identically to a
   * normal delete — soft-delete, so all reads (which filter `deletedAt: null`)
   * see a clean slate and `hasTransactions` flips false. Cashflows / FX
   * conversions are intentionally left untouched. Backs the Developer Tools
   * "nuke" widget; the controller gates it to non-production.
   */
  async deleteAllForUser(userId: string): Promise<{ deleted: number }> {
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const positions = await this.prisma.position.findMany({
      where: { portfolioId, deletedAt: null },
      select: { id: true },
    });
    return this.bulkDelete(
      positions.map((p) => p.id),
      userId,
    );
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
    initialStopLoss: p.initialStopLoss?.toFixed() ?? null,
    currentStopLoss: p.currentStopLoss?.toFixed() ?? null,
    tags: p.tags,
    remarks: p.remarks,
    cryptoAssetId: p.cryptoAssetId,
    exchangeId: p.exchangeId,
    canonicalSymbol: p.canonicalSymbol,
    customName: p.customName,
    manualPrice: serializeDecimal(p.manualPrice),
    manualPriceUpdatedAt: p.manualPriceUpdatedAt?.toISOString() ?? null,
    benchmark: p.benchmark,
    targetNavPercent: p.targetNavPercent?.toFixed() ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}
