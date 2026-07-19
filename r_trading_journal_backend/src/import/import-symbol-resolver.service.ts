import { Injectable } from '@nestjs/common';
import { AssetType, ImportPositionMatching } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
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
   * `background` lane — they WAIT for capacity (never fail on a rate limit) until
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
    private readonly marketData: MarketDataService,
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

    const identity = await this.resolveStockIdentity(
      group.symbol,
      group.currency,
      opts.stockSearchDeadline,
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

  /**
   * Currency-aware stock identity. The row's currency is a matching criterion,
   * not just a label: a symbol resolves only to an asset whose **exchange**
   * currency matches (Exchange.currency is authoritative; StockAsset.currency is
   * a nullable reference copy). This blocks mis-tagged data such as a US/USD
   * stock imported as HKD.
   *
   * Steps (owner-approved): (1) local `StockAsset` master — exact OR suffix-less
   * variants (`2800` → `2800.HK`) in one query, so re-imports make zero provider
   * calls; (2) on no local currency-match, the rate-limited provider search,
   * filtered to the same currency. A symbol that exists only in another currency
   * yields `currency_mismatch` (+ its actual currency, for a precise message);
   * a symbol found nowhere yields `not_found`.
   *
   * The symbol arrives already leading-zero-normalised (`0700.HK` → `700.HK`) from
   * the row validator, so resolution + the master query use the unpadded form.
   */
  private async resolveStockIdentity(
    symbol: string,
    currency: string,
    stockSearchDeadline?: number,
  ): Promise<StockIdentity> {
    // 1. Local master: exact OR suffix-less variants, one query. Only rows whose
    //    exchange is resolvable (currency known) are usable candidates.
    const localRows = await this.prisma.stockAsset.findMany({
      where: {
        OR: [
          { canonicalSymbol: symbol },
          { canonicalSymbol: { startsWith: `${symbol}.` } },
        ],
      },
      include: { exchange: true },
      orderBy: { canonicalSymbol: 'asc' }, // deterministic tie-break
    });
    const localCandidates: StockCandidate[] = localRows.flatMap((r) =>
      r.exchangeId && r.exchange
        ? [
            {
              canonicalSymbol: r.canonicalSymbol,
              exchangeId: r.exchangeId,
              exchangeName: r.exchange.name,
              currency: r.exchange.currency,
            },
          ]
        : [],
    );
    const localMatch = pickCurrencyMatch(localCandidates, symbol, currency);
    if (localMatch) return { kind: 'match', ...identityOf(localMatch) };

    // 2. Provider search (only when the local master has no currency match). In
    //    background mode this WAITS for a Finnhub slot (up to the deadline)
    //    rather than failing on a rate limit; a deadline-exceeded surfaces as
    //    FINNHUB_RATE_LIMITED_TIMEOUT → retryable VALIDATION_TIMED_OUT.
    const search = await this.marketData.searchStockSymbols(
      symbol,
      stockSearchDeadline !== undefined
        ? {
            lane: 'background',
            deadlineMs: Math.max(0, stockSearchDeadline - Date.now()),
          }
        : { lane: 'live' },
    );
    const searchCandidates: StockCandidate[] = search.matches
      .filter((m) =>
        symbolIdentityMatches(m.canonicalSymbol, m.displaySymbol, symbol),
      )
      .map((m) => ({
        canonicalSymbol: m.canonicalSymbol,
        exchangeId: m.exchange.id,
        exchangeName: m.exchange.name,
        currency: m.exchange.currency,
      }));
    const searchMatch = pickCurrencyMatch(searchCandidates, symbol, currency);
    if (searchMatch) return { kind: 'match', ...identityOf(searchMatch) };

    // 3. No currency match anywhere. If the symbol exists in SOME currency it is
    //    a real instrument with the wrong currency; otherwise it is unknown.
    const anyCandidate =
      pickExactPreferred(localCandidates, symbol) ??
      pickExactPreferred(searchCandidates, symbol);
    return anyCandidate
      ? { kind: 'currency_mismatch', actualCurrency: anyCandidate.currency }
      : { kind: 'not_found' };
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
    // CRYPTO_ASSET_NOT_PRICEABLE guard uses (CryptoLivePriceRouter, ADR-62).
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

/** A symbol-identity candidate (local master row or provider search hit) plus
 * its trading currency, used by the currency-aware stock resolver. */
interface StockCandidate {
  canonicalSymbol: string;
  exchangeId: string;
  exchangeName: string;
  currency: string;
}

/** Discriminated outcome of currency-aware stock identity resolution. */
type StockIdentity =
  | {
      kind: 'match';
      canonicalSymbol: string;
      exchangeId: string;
      exchangeName: string;
    }
  | { kind: 'currency_mismatch'; actualCurrency: string }
  | { kind: 'not_found' };

function identityOf(c: StockCandidate): {
  canonicalSymbol: string;
  exchangeId: string;
  exchangeName: string;
} {
  return {
    canonicalSymbol: c.canonicalSymbol,
    exchangeId: c.exchangeId,
    exchangeName: c.exchangeName,
  };
}

/** The base ticker before the exchange suffix ("2800.HK" → "2800", "AAPL" → "AAPL"). */
function baseSymbol(canonical: string): string {
  const dot = canonical.indexOf('.');
  return dot === -1 ? canonical : canonical.slice(0, dot);
}

/** Whether a provider match denotes the same instrument the user typed: an exact
 * canonical/display match, or a suffix-less base match ("2800" ≡ "2800.HK"). */
function symbolIdentityMatches(
  canonicalSymbol: string,
  displaySymbol: string,
  input: string,
): boolean {
  const c = canonicalSymbol.toUpperCase();
  const d = displaySymbol.toUpperCase();
  return c === input || d === input || baseSymbol(c) === input;
}

/** The exact-canonical candidate if present, else the first (deterministic by
 * the caller's ordering). Undefined for an empty list. */
function pickExactPreferred(
  candidates: StockCandidate[],
  symbol: string,
): StockCandidate | undefined {
  return (
    candidates.find((c) => c.canonicalSymbol.toUpperCase() === symbol) ??
    candidates[0]
  );
}

/** The best candidate whose currency matches the requested one, or undefined. */
function pickCurrencyMatch(
  candidates: StockCandidate[],
  symbol: string,
  currency: string,
): StockCandidate | undefined {
  const matches = candidates.filter((c) => c.currency === currency);
  return matches.length ? pickExactPreferred(matches, symbol) : undefined;
}
