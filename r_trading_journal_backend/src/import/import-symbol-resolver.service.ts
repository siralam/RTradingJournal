import { Injectable } from '@nestjs/common';
import { AssetType, ImportPositionMatching } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StockIdentityResolver } from '../market-data/stock-identity.resolver';
import { CryptoLivePriceRouter } from '../market-data/crypto-live-price.router';
import { ImportResolutionError } from './import.constants';
import type { StagedImportSymbol } from './parsing/import-row.types';

export interface SymbolGroupInput {
  symbol: string; // already uppercased by the validator
  assetType: 'STOCK' | 'CRYPTO';
  currency: string;
  rowCount: number;
}

export interface ResolveOptions {
  /**
   * Absolute epoch-ms deadline for STOCK searches that miss the local master and
   * fall through to Finnhub. When set, those searches use the rate limiter's
   * `priority` lane — they WAIT for capacity (never fail on a rate limit) until
   * this deadline. When omitted, the default non-blocking `live` lane is used.
   */
  stockSearchDeadline?: number;
  /**
   * Awaited before resolving each group. Throw to abort the whole resolve — the
   * validate worker uses this to stop early once its session is discarded, so a
   * long-running resolution stops burning rate-limit slots.
   */
  beforeEachGroup?: () => Promise<void> | void;
}

/**
 * Stable map key for a (symbol, assetType, currency) group. A space separator
 * is collision-free even though a staged symbol may itself contain spaces:
 * the LAST two tokens are always space-free (the asset-type enum and a
 * validated 3-letter currency code), so parsing from the right is unambiguous
 * and two distinct triples can never produce the same key.
 */
export function symbolGroupKey(
  symbol: string,
  assetType: string,
  currency: string,
): string {
  return `${symbol} ${assetType} ${currency}`;
}

/**
 * Resolves each distinct import symbol group to a priceable instrument and, for
 * MERGE imports, to an existing position to fold rows into (IMPORT_DESIGN.md
 * §6). STOCK resolution tries the local `StockAsset` master first so re-imports
 * / top-ups make zero provider calls, falling back to the rate-limited Finnhub
 * search only for genuinely-new tickers. A provider-unavailable error
 * propagates (the caller fails the whole upload with a retryable 503 and
 * creates no session); a "not found" yields a per-symbol error code instead.
 */
@Injectable()
export class ImportSymbolResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockIdentityResolver: StockIdentityResolver,
    private readonly cryptoLivePrices: CryptoLivePriceRouter,
  ) {}

  async resolve(
    portfolioId: string,
    groups: SymbolGroupInput[],
    matching: ImportPositionMatching,
    opts: ResolveOptions = {},
  ): Promise<Map<string, StagedImportSymbol>> {
    const result = new Map<string, StagedImportSymbol>();
    for (const group of groups) {
      // May throw to abort the whole resolve (e.g. the session was discarded).
      await opts.beforeEachGroup?.();
      const key = symbolGroupKey(group.symbol, group.assetType, group.currency);
      const resolved =
        group.assetType === 'STOCK'
          ? await this.resolveStock(portfolioId, group, matching, opts)
          : await this.resolveCrypto(portfolioId, group, matching);
      result.set(key, resolved);
    }
    return result;
  }

  private async resolveStock(
    portfolioId: string,
    group: SymbolGroupInput,
    matching: ImportPositionMatching,
    opts: ResolveOptions,
  ): Promise<StagedImportSymbol> {
    const base: StagedImportSymbol = {
      symbol: group.symbol,
      assetType: 'STOCK',
      currency: group.currency,
      rowCount: group.rowCount,
      action: null,
    };

    const identity = await this.stockIdentityResolver.resolveStockIdentity(
      group.symbol,
      group.currency,
      { stockSearchDeadline: opts.stockSearchDeadline },
    );
    if (identity.kind === 'not_found') {
      return { ...base, error: ImportResolutionError.INVALID_STOCK_SYMBOL };
    }
    if (identity.kind === 'currency_mismatch') {
      // Real instrument, wrong currency — surface both so the UI is precise.
      return {
        ...base,
        error: ImportResolutionError.STOCK_CURRENCY_MISMATCH,
        actualCurrency: identity.actualCurrency,
      };
    }

    const symbol: StagedImportSymbol = {
      ...base,
      canonicalSymbol: identity.canonicalSymbol,
      exchangeId: identity.exchangeId,
      exchangeName: identity.exchangeName,
    };

    if (matching === ImportPositionMatching.MERGE) {
      const target = await this.findStockMergeTarget(
        portfolioId,
        identity.canonicalSymbol,
        group.currency,
      );
      if (target) return { ...symbol, action: 'MERGE', positionId: target };
    }
    return { ...symbol, action: 'CREATE' };
  }

  private async resolveCrypto(
    portfolioId: string,
    group: SymbolGroupInput,
    matching: ImportPositionMatching,
  ): Promise<StagedImportSymbol> {
    const base: StagedImportSymbol = {
      symbol: group.symbol,
      assetType: 'CRYPTO',
      currency: group.currency,
      rowCount: group.rowCount,
      action: null,
    };

    const asset = await this.prisma.cryptoAsset.findUnique({
      where: { symbol: group.symbol },
      select: { id: true },
    });
    if (!asset) {
      return { ...base, error: ImportResolutionError.UNKNOWN_CRYPTO_SYMBOL };
    }

    // A position is only priceable when some registered live provider has a
    // mapping for the asset — the same shared rule PositionsService.create's
    // CRYPTO_ASSET_NOT_PRICEABLE guard uses (CryptoLivePriceRouter).
    const priceable = await this.cryptoLivePrices.isLivePriceable(asset.id);
    if (!priceable) {
      return {
        ...base,
        error: ImportResolutionError.CRYPTO_ASSET_NOT_PRICEABLE,
      };
    }

    const symbol: StagedImportSymbol = { ...base, cryptoAssetId: asset.id };

    if (matching === ImportPositionMatching.MERGE) {
      const target = await this.findCryptoMergeTarget(
        portfolioId,
        asset.id,
        group.currency,
      );
      if (target) return { ...symbol, action: 'MERGE', positionId: target };
    }
    return { ...symbol, action: 'CREATE' };
  }

  /**
   * Newest live position for the resolved identity + currency. `lastTransactionDate`
   * desc with NULLS LAST (a never-traded position sorts after traded ones),
   * createdAt as the deterministic tiebreak. Currency must match because a
   * position's currency is immutable (D4).
   */
  private async findStockMergeTarget(
    portfolioId: string,
    canonicalSymbol: string,
    currency: string,
  ): Promise<string | null> {
    const position = await this.prisma.position.findFirst({
      where: {
        portfolioId,
        deletedAt: null,
        assetType: AssetType.STOCK,
        currency,
        OR: [
          { canonicalSymbol },
          // Legacy null-canonicalSymbol rows fall back to the ticker.
          { canonicalSymbol: null, ticker: canonicalSymbol },
        ],
      },
      orderBy: [
        { lastTransactionDate: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      select: { id: true },
    });
    return position?.id ?? null;
  }

  private async findCryptoMergeTarget(
    portfolioId: string,
    cryptoAssetId: string,
    currency: string,
  ): Promise<string | null> {
    const position = await this.prisma.position.findFirst({
      where: {
        portfolioId,
        deletedAt: null,
        assetType: AssetType.CRYPTO,
        currency,
        cryptoAssetId,
      },
      orderBy: [
        { lastTransactionDate: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      select: { id: true },
    });
    return position?.id ?? null;
  }
}
