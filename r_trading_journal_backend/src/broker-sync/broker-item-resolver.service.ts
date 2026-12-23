import { Injectable } from '@nestjs/common';
import {
  AssetType,
  BrokerPendingRecordKind,
  BrokerTargetMode,
} from '@prisma/client';
import { todayUtcDay } from '@rtj/shared';
import { PrismaService } from '../prisma/prisma.service';
import {
  StockIdentityResolver,
  type StockIdentity,
} from '../market-data/stock-identity.resolver';
import { CryptoLivePriceRouter } from '../market-data/crypto-live-price.router';
import { Decimal, ZERO, isPlainDecimalString } from '../common/decimal';
import { normalizeNumericTicker } from '../common/symbol';
import { SUPPORTED_CURRENCIES } from '../portfolio/constants';
import {
  BrokerValidationError,
  type BrokerValidationErrorCode,
} from './broker-sync.constants';
import { mapIbkrListingExchange } from './ibkr/ibkr-exchange-map';
import { mapFutuExchange } from './futu/futu-market-map';
import type {
  StagedBrokerDraft,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
} from './broker-sync.types';

const SUPPORTED_CURRENCY_SET: ReadonlySet<string> = new Set(
  SUPPORTED_CURRENCIES,
);
const CASHFLOW_TYPES: ReadonlySet<string> = new Set([
  'DEPOSIT',
  'WITHDRAWAL',
  'COST',
  'PROFIT',
]);
const TRADE_SIDES: ReadonlySet<string> = new Set(['BUY', 'SELL']);
const DATE_ONLY_ANCHOR_SUFFIX = 'T12:00:00.000Z';

export interface ResolvedStockIdentity {
  canonicalSymbol: string;
  exchangeId: string;
  exchangeName: string;
}

export interface ResolvedCryptoIdentity {
  id: string;
  symbol: string;
}

export interface ResolveDraftInput {
  userId: string;
  portfolioId: string;
  recordKind: BrokerPendingRecordKind;
  draft: StagedBrokerDraft;
  targetMode?: BrokerTargetMode | null;
  targetPositionId?: string | null;
  explicitTarget?: boolean;
  identityCache?: Map<string, StockIdentity>;
  cryptoIdentityCache?: Map<string, ResolvedCryptoIdentity | null>;
  defaultTargetCache?: Map<string, string | null>;
  validTagIds?: Set<string>;
  now?: Date;
}

export interface ResolvedDraftResult {
  draft: StagedBrokerDraft;
  validationErrors: BrokerValidationErrorCode[];
  targetMode: BrokerTargetMode | null;
  targetPositionId: string | null;
  newPositionGroupKey: string | null;
  resolvedStock: ResolvedStockIdentity | null;
  resolvedCrypto: ResolvedCryptoIdentity | null;
}

function isSupportedCurrency(currency: string): boolean {
  return SUPPORTED_CURRENCY_SET.has(currency);
}

function parsePositiveDecimal(raw: string): Decimal | null {
  if (!isPlainDecimalString(raw)) return null;
  const d = new Decimal(raw);
  return d.isFinite() && d.gt(ZERO) ? d : null;
}

function parseNonNegativeDecimal(raw: string): Decimal | null {
  if (!isPlainDecimalString(raw)) return null;
  const d = new Decimal(raw);
  return d.isFinite() && d.gte(ZERO) ? d : null;
}

function validateDraftDate(
  rawDate: string,
  now: Date,
  errors: BrokerValidationErrorCode[],
): void {
  const parsed = new Date(rawDate);
  if (!rawDate || Number.isNaN(parsed.getTime())) {
    errors.push(BrokerValidationError.INVALID_DATE);
    return;
  }
  const iso = parsed.toISOString();
  if (iso.endsWith(DATE_ONLY_ANCHOR_SUFFIX)) {
    if (iso.slice(0, 10) > todayUtcDay(now)) {
      errors.push(BrokerValidationError.FUTURE_DATE);
    }
    return;
  }
  if (parsed.getTime() > now.getTime()) {
    errors.push(BrokerValidationError.FUTURE_DATE);
  }
}

export function buildNewPositionGroupKey(
  canonicalSymbol: string,
  currency: string,
  assetType: AssetType = AssetType.STOCK,
): string {
  return assetType === AssetType.CRYPTO
    ? `new:CRYPTO:${canonicalSymbol}:${currency}`
    : `new:${canonicalSymbol}:${currency}`;
}

@Injectable()
export class BrokerItemResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockIdentityResolver: StockIdentityResolver,
    private readonly cryptoLivePrices: CryptoLivePriceRouter,
  ) {}

  async findDefaultPositionTarget(
    portfolioId: string,
    canonicalSymbol: string,
    currency: string,
    opts: {
      openOnly?: boolean;
      assetType?: AssetType;
      cryptoAssetId?: string;
    } = {},
  ): Promise<string | null> {
    const openOnly = opts.openOnly ?? true;
    const assetType = opts.assetType ?? AssetType.STOCK;
    const position = await this.prisma.position.findFirst({
      where: {
        portfolioId,
        deletedAt: null,
        assetType,
        currency,
        ...(openOnly ? { currentQuantity: { not: ZERO } } : {}),
        ...(assetType === AssetType.CRYPTO
          ? opts.cryptoAssetId
            ? { cryptoAssetId: opts.cryptoAssetId }
            : { ticker: canonicalSymbol }
          : {
              OR: [
                { canonicalSymbol },
                { canonicalSymbol: null, ticker: canonicalSymbol },
              ],
            }),
      },
      orderBy: [
        { lastTransactionDate: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      select: { id: true },
    });
    return position?.id ?? null;
  }

  async resolveAndValidateDraft(
    input: ResolveDraftInput,
  ): Promise<ResolvedDraftResult> {
    const now = input.now ?? new Date();
    const errors: BrokerValidationErrorCode[] = [];
    validateDraftDate(input.draft.date, now, errors);
    await this.validateTags(
      input.userId,
      input.draft.tags,
      input.validTagIds,
      errors,
    );

    let result: ResolvedDraftResult;
    switch (input.recordKind) {
      case BrokerPendingRecordKind.TRADE:
        result = await this.resolveTrade(
          input,
          input.draft as StagedTradeDraft,
          errors,
        );
        break;
      case BrokerPendingRecordKind.DIVIDEND:
        result = await this.resolveDividend(
          input,
          input.draft as StagedDividendDraft,
          errors,
        );
        break;
      case BrokerPendingRecordKind.CASHFLOW:
        result = this.resolveCashflow(
          input.draft as StagedCashflowDraft,
          errors,
        );
        break;
      case BrokerPendingRecordKind.FX_CONVERSION:
        result = this.resolveFxConversion(
          input.draft as StagedFxConversionDraft,
          errors,
        );
        break;
    }

    return {
      ...result,
      validationErrors: [...new Set(result.validationErrors)],
    };
  }

  private async resolveTrade(
    input: ResolveDraftInput,
    rawDraft: StagedTradeDraft,
    errors: BrokerValidationErrorCode[],
  ): Promise<ResolvedDraftResult> {
    const isCrypto = rawDraft.assetType === 'CRYPTO';
    const assetType = isCrypto ? AssetType.CRYPTO : AssetType.STOCK;
    const symbol = isCrypto
      ? rawDraft.symbol.trim().toUpperCase()
      : normalizeNumericTicker(rawDraft.symbol.trim().toUpperCase());
    const currency = rawDraft.currency.trim().toUpperCase();
    const draft: StagedTradeDraft = {
      ...rawDraft,
      symbol,
      currency,
      ...(rawDraft.assetType !== undefined
        ? { assetType: rawDraft.assetType }
        : {}),
    };

    if (!TRADE_SIDES.has(draft.side)) {
      errors.push(BrokerValidationError.INVALID_SIDE);
    }
    if (!isSupportedCurrency(currency)) {
      errors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }
    if (
      !parsePositiveDecimal(draft.quantity) ||
      !parseNonNegativeDecimal(draft.price) ||
      !parseNonNegativeDecimal(draft.fees)
    ) {
      errors.push(BrokerValidationError.INVALID_AMOUNT);
    }

    let resolvedStock: ResolvedStockIdentity | null = null;
    let resolvedCrypto: ResolvedCryptoIdentity | null = null;
    let canonicalSymbol: string | null = null;

    if (isCrypto) {
      resolvedCrypto = await this.resolveCrypto(
        symbol,
        input.cryptoIdentityCache,
        errors,
      );
      canonicalSymbol = resolvedCrypto?.symbol ?? null;
    } else {
      resolvedStock = await this.resolveStock(
        symbol,
        currency,
        draft.listingExchange,
        input.identityCache,
        errors,
      );
      canonicalSymbol = resolvedStock?.canonicalSymbol ?? null;
    }

    if (input.explicitTarget) {
      if (input.targetMode === BrokerTargetMode.EXISTING_POSITION) {
        const valid =
          input.targetPositionId !== null &&
          input.targetPositionId !== undefined &&
          (await this.isLivePosition(
            input.portfolioId,
            input.targetPositionId,
            currency,
            assetType,
          ));
        if (!valid) {
          errors.push(BrokerValidationError.TARGET_POSITION_GONE);
        }
        return {
          draft,
          validationErrors: errors,
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId: input.targetPositionId ?? null,
          newPositionGroupKey: null,
          resolvedStock,
          resolvedCrypto,
        };
      }

      if (input.targetMode === BrokerTargetMode.CREATE_NEW) {
        return {
          draft,
          validationErrors: errors,
          targetMode: BrokerTargetMode.CREATE_NEW,
          targetPositionId: null,
          newPositionGroupKey: canonicalSymbol
            ? buildNewPositionGroupKey(canonicalSymbol, currency, assetType)
            : null,
          resolvedStock,
          resolvedCrypto,
        };
      }
    }

    if (canonicalSymbol) {
      const targetId = await this.lookupDefaultPositionTarget(
        input.portfolioId,
        canonicalSymbol,
        currency,
        true,
        input.defaultTargetCache,
        assetType,
        resolvedCrypto?.id,
      );
      if (targetId) {
        return {
          draft,
          validationErrors: errors,
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId: targetId,
          newPositionGroupKey: null,
          resolvedStock,
          resolvedCrypto,
        };
      }
    }

    return {
      draft,
      validationErrors: errors,
      targetMode: BrokerTargetMode.CREATE_NEW,
      targetPositionId: null,
      newPositionGroupKey: canonicalSymbol
        ? buildNewPositionGroupKey(canonicalSymbol, currency, assetType)
        : null,
      resolvedStock,
      resolvedCrypto,
    };
  }

  private async resolveDividend(
    input: ResolveDraftInput,
    rawDraft: StagedDividendDraft,
    errors: BrokerValidationErrorCode[],
  ): Promise<ResolvedDraftResult> {
    const symbol = normalizeNumericTicker(rawDraft.symbol.trim().toUpperCase());
    const currency = rawDraft.currency.trim().toUpperCase();
    const draft: StagedDividendDraft = { ...rawDraft, symbol, currency };

    if (!isSupportedCurrency(currency)) {
      errors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }
    if (!parsePositiveDecimal(draft.amount)) {
      errors.push(BrokerValidationError.INVALID_AMOUNT);
    }

    const resolvedStock = await this.resolveStock(
      symbol,
      currency,
      null,
      input.identityCache,
      errors,
    );

    if (input.explicitTarget) {
      if (input.targetMode === BrokerTargetMode.EXISTING_POSITION) {
        const valid =
          input.targetPositionId !== null &&
          input.targetPositionId !== undefined &&
          (await this.isLivePosition(
            input.portfolioId,
            input.targetPositionId,
            currency,
            AssetType.STOCK,
          ));
        if (!valid) {
          errors.push(BrokerValidationError.TARGET_POSITION_GONE);
        }
        return {
          draft,
          validationErrors: errors,
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId: input.targetPositionId ?? null,
          newPositionGroupKey: null,
          resolvedStock,
          resolvedCrypto: null,
        };
      }

      errors.push(BrokerValidationError.TARGET_POSITION_REQUIRED);
      return {
        draft,
        validationErrors: errors,
        targetMode: null,
        targetPositionId: null,
        newPositionGroupKey: null,
        resolvedStock,
        resolvedCrypto: null,
      };
    }

    if (resolvedStock) {
      // A dividend can arrive after a position is closed, so also check closed ones.
      const targetId =
        (await this.lookupDefaultPositionTarget(
          input.portfolioId,
          resolvedStock.canonicalSymbol,
          currency,
          true,
          input.defaultTargetCache,
        )) ??
        (await this.lookupDefaultPositionTarget(
          input.portfolioId,
          resolvedStock.canonicalSymbol,
          currency,
          false,
          input.defaultTargetCache,
        ));
      if (targetId) {
        return {
          draft,
          validationErrors: errors,
          targetMode: BrokerTargetMode.EXISTING_POSITION,
          targetPositionId: targetId,
          newPositionGroupKey: null,
          resolvedStock,
          resolvedCrypto: null,
        };
      }
    }

    errors.push(BrokerValidationError.TARGET_POSITION_REQUIRED);
    return {
      draft,
      validationErrors: errors,
      targetMode: null,
      targetPositionId: null,
      newPositionGroupKey: null,
      resolvedStock,
      resolvedCrypto: null,
    };
  }

  private resolveCashflow(
    rawDraft: StagedCashflowDraft,
    errors: BrokerValidationErrorCode[],
  ): ResolvedDraftResult {
    const currency = rawDraft.currency.trim().toUpperCase();
    const draft: StagedCashflowDraft = { ...rawDraft, currency };

    if (!CASHFLOW_TYPES.has(draft.type)) {
      errors.push(BrokerValidationError.INVALID_CASHFLOW_TYPE);
    }
    if (!isSupportedCurrency(currency)) {
      errors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }
    if (!parsePositiveDecimal(draft.amount)) {
      errors.push(BrokerValidationError.INVALID_AMOUNT);
    }

    return {
      draft,
      validationErrors: errors,
      targetMode: null,
      targetPositionId: null,
      newPositionGroupKey: null,
      resolvedStock: null,
      resolvedCrypto: null,
    };
  }

  private resolveFxConversion(
    rawDraft: StagedFxConversionDraft,
    errors: BrokerValidationErrorCode[],
  ): ResolvedDraftResult {
    const fromCurrency = rawDraft.fromCurrency.trim().toUpperCase();
    const toCurrency = rawDraft.toCurrency.trim().toUpperCase();
    const transactionCostCurrency = rawDraft.transactionCostCurrency
      .trim()
      .toUpperCase();
    const draft: StagedFxConversionDraft = {
      ...rawDraft,
      fromCurrency,
      toCurrency,
      transactionCostCurrency,
    };

    if (
      !isSupportedCurrency(fromCurrency) ||
      !isSupportedCurrency(toCurrency) ||
      !isSupportedCurrency(transactionCostCurrency)
    ) {
      errors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }
    if (fromCurrency && toCurrency && fromCurrency === toCurrency) {
      errors.push(BrokerValidationError.INVALID_FX_PAIR);
    }
    if (
      !parsePositiveDecimal(draft.fromAmount) ||
      !parsePositiveDecimal(draft.toAmount) ||
      !parseNonNegativeDecimal(draft.transactionCost)
    ) {
      errors.push(BrokerValidationError.INVALID_AMOUNT);
    }

    return {
      draft,
      validationErrors: errors,
      targetMode: null,
      targetPositionId: null,
      newPositionGroupKey: null,
      resolvedStock: null,
      resolvedCrypto: null,
    };
  }

  private async resolveCrypto(
    symbol: string,
    cache: Map<string, ResolvedCryptoIdentity | null> | undefined,
    errors: BrokerValidationErrorCode[],
  ): Promise<ResolvedCryptoIdentity | null> {
    if (!symbol) {
      errors.push(BrokerValidationError.INVALID_CRYPTO_SYMBOL);
      return null;
    }
    if (cache?.has(symbol)) {
      const cached = cache.get(symbol) ?? null;
      if (!cached) errors.push(BrokerValidationError.INVALID_CRYPTO_SYMBOL);
      return cached;
    }

    const asset = await this.prisma.cryptoAsset.findFirst({
      where: { symbol: { equals: symbol, mode: 'insensitive' } },
      select: { id: true, symbol: true },
    });
    if (!asset) {
      cache?.set(symbol, null);
      errors.push(BrokerValidationError.INVALID_CRYPTO_SYMBOL);
      return null;
    }

    const priceable = await this.cryptoLivePrices.isLivePriceable(asset.id);
    if (!priceable) {
      cache?.set(symbol, null);
      errors.push(BrokerValidationError.INVALID_CRYPTO_SYMBOL);
      return null;
    }

    const resolved: ResolvedCryptoIdentity = {
      id: asset.id,
      symbol: asset.symbol.toUpperCase(),
    };
    cache?.set(symbol, resolved);
    return resolved;
  }

  private async resolveStock(
    symbol: string,
    currency: string,
    listingExchange: string | null,
    cache: Map<string, StockIdentity> | undefined,
    errors: BrokerValidationErrorCode[],
  ): Promise<ResolvedStockIdentity | null> {
    if (!symbol) {
      errors.push(BrokerValidationError.INVALID_STOCK_SYMBOL);
      return null;
    }
    const exchangeCodeHint =
      mapIbkrListingExchange(listingExchange) ??
      mapFutuExchange(listingExchange);
    const cacheKey = `${symbol}|${currency}|${exchangeCodeHint ?? ''}`;
    let identity = cache?.get(cacheKey);
    if (!identity) {
      identity = await this.stockIdentityResolver.resolveStockIdentity(
        symbol,
        currency,
        exchangeCodeHint ? { exchangeCodeHint } : {},
      );
      cache?.set(cacheKey, identity);
    }

    if (identity.kind === 'not_found') {
      errors.push(BrokerValidationError.INVALID_STOCK_SYMBOL);
      return null;
    }
    if (identity.kind === 'currency_mismatch') {
      errors.push(BrokerValidationError.STOCK_CURRENCY_MISMATCH);
      return null;
    }
    return {
      canonicalSymbol: identity.canonicalSymbol,
      exchangeId: identity.exchangeId,
      exchangeName: identity.exchangeName,
    };
  }

  private async lookupDefaultPositionTarget(
    portfolioId: string,
    canonicalSymbol: string,
    currency: string,
    openOnly: boolean,
    cache: Map<string, string | null> | undefined,
    assetType: AssetType = AssetType.STOCK,
    cryptoAssetId?: string,
  ): Promise<string | null> {
    const key = `${portfolioId}|${assetType}|${cryptoAssetId ?? canonicalSymbol}|${currency}|${openOnly}`;
    if (cache?.has(key)) {
      return cache.get(key) ?? null;
    }
    const targetId = await this.findDefaultPositionTarget(
      portfolioId,
      canonicalSymbol,
      currency,
      { openOnly, assetType, cryptoAssetId },
    );
    cache?.set(key, targetId);
    return targetId;
  }

  private async isLivePosition(
    portfolioId: string,
    positionId: string,
    currency: string,
    assetType: AssetType,
  ): Promise<boolean> {
    const position = await this.prisma.position.findFirst({
      where: {
        id: positionId,
        portfolioId,
        deletedAt: null,
        assetType,
        currency,
      },
      select: { id: true },
    });
    return position !== null;
  }

  private async validateTags(
    userId: string,
    tags: string[] | undefined,
    validTagIds: Set<string> | undefined,
    errors: BrokerValidationErrorCode[],
  ): Promise<void> {
    if (!tags || tags.length === 0) return;
    const uniqueIds = [...new Set(tags)];
    if (validTagIds) {
      if (uniqueIds.some((id) => !validTagIds.has(id))) {
        errors.push(BrokerValidationError.INVALID_TAG);
      }
      return;
    }
    const found = await this.prisma.tag.findMany({
      where: { userId, id: { in: uniqueIds }, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      errors.push(BrokerValidationError.INVALID_TAG);
    }
  }
}
