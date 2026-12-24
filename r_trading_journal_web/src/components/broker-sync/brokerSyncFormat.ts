import type { TFunction } from 'i18next';
import { instantFromZoneParts } from '@rtj/shared';
import {
  apiErrorCode,
  type BrokerCashflowType,
  type BrokerPendingItem,
  type BrokerPendingRecordKind,
  type BrokerProvider,
  type BrokerSyncErrorCode,
  type BrokerValidationErrorCode,
  type PendingItemDraftPatch,
  type StagedCashflowDraft,
  type StagedDividendDraft,
  type StagedFxConversionDraft,
  type StagedTradeDraft,
  type UpdateBrokerPendingItemInput,
} from '../../utils/api';
import type { ClosedPosition, OpenPosition } from '../../types';
import {
  Decimal,
  ZERO,
  formatCurrency,
  parseDecimal,
} from '../../utils/decimal';
import { formatNumberClean } from '../../utils/calculations/numberDisplay';

export const TARGET_CREATE_NEW = '__CREATE_NEW__';
export const TARGET_AUTO_MATCH = '__AUTO__';

const MAX_DECIMAL_FRAC_DIGITS = 30;
const RESET_DECIMAL_MAX_DP = 20;
const PLAIN_DECIMAL_RE = /^\d+(\.\d{1,30})?$/;

const KNOWN_SYNC_ERROR_CODES = new Set<string>([
  'BROKER_SYNC_NOT_CONFIGURED',
  'CONNECTION_NOT_FOUND',
  'CONNECTION_ALREADY_EXISTS',
  'CREDENTIAL_DECRYPT_FAILED',
  'TOKEN_REQUIRED',
  'INVALID_TIMEZONE',
  'INVALID_DRAFT_FIELD',
  'SYNC_ALREADY_RUNNING',
  'SYNC_INTERRUPTED',
  'SYNC_FAILED',
  'INITIAL_SYNC_RANGE_REQUIRED',
  'INVALID_DATE_RANGE',
  'DATE_RANGE_TOO_LONG',
  'ITEM_NOT_PENDING',
  'ITEM_VALIDATION_FAILED',
  'TARGET_POSITION_GONE',
  'TOKEN_EXPIRED',
  'INVALID_QUERY_ID',
  'STATEMENT_NOT_AVAILABLE',
  'INSUFFICIENT_PERMISSION',
  'INVALID_PRIVATE_KEY',
  'NO_AUTHORIZED_ACCOUNTS',
  'RATE_LIMITED',
  'UPSTREAM_UNAVAILABLE',
  'RESPONSE_TOO_LARGE',
  'INVALID_XML',
] satisfies BrokerSyncErrorCode[]);

export function resolveBrokerSyncErrorCodeText(
  code: string | null | undefined,
  t: TFunction,
  provider?: BrokerProvider,
): string {
  if (!code || !KNOWN_SYNC_ERROR_CODES.has(code)) {
    return t('brokerSync.errors.generic');
  }
  if (code === 'TOKEN_EXPIRED') {
    if (provider === 'FUTU') {
      return t('brokerSync.errors.FUTU_TOKEN_EXPIRED');
    }
    if (provider === 'IBKR') {
      return t('brokerSync.errors.IBKR_TOKEN_EXPIRED');
    }
  }
  return t(`brokerSync.errors.${code}`);
}

export function resolveBrokerSyncErrorMessage(
  error: unknown,
  t: TFunction,
  provider?: BrokerProvider,
): string {
  return resolveBrokerSyncErrorCodeText(apiErrorCode(error), t, provider);
}

export function resolveValidationErrorText(
  code: BrokerValidationErrorCode,
  t: TFunction,
): string {
  return t(`brokerSync.validation.${code}`, { defaultValue: code });
}

export function isBrokerSyncNotConfiguredError(error: unknown): boolean {
  return apiErrorCode(error) === 'BROKER_SYNC_NOT_CONFIGURED';
}

export interface TargetPositionOption {
  id: string;
  ticker: string;
  currency: string;
  assetType: 'STOCK' | 'CRYPTO';
  isOpen: boolean;
  canonicalSymbol: string | null;
}

export function buildPositionOptions(
  openPositions: readonly OpenPosition[],
  closedPositions: readonly ClosedPosition[],
): TargetPositionOption[] {
  const seen = new Set<string>();
  const out: TargetPositionOption[] = [];
  const push = (pos: OpenPosition | ClosedPosition, isOpen: boolean): void => {
    if (
      (pos.assetType !== 'STOCK' && pos.assetType !== 'CRYPTO') ||
      seen.has(pos.id)
    ) {
      return;
    }
    seen.add(pos.id);
    out.push({
      id: pos.id,
      ticker: pos.ticker,
      currency: pos.currency,
      assetType: pos.assetType,
      isOpen,
      canonicalSymbol: pos.canonicalSymbol,
    });
  };
  for (const pos of openPositions) push(pos, true);
  for (const pos of closedPositions) push(pos, false);
  return out.sort((a, b) => a.ticker.localeCompare(b.ticker));
}

export const buildStockPositionOptions = buildPositionOptions;

export function parseNewPositionGroupKey(groupKey: string | null): {
  symbol: string;
  currency: string;
  assetType?: 'CRYPTO';
} | null {
  if (!groupKey || !groupKey.startsWith('new:')) return null;
  const parts = groupKey.split(':');
  if (parts.length === 3 && parts[1] && parts[2]) {
    return { symbol: parts[1], currency: parts[2] };
  }
  if (parts.length === 4 && parts[1] === 'CRYPTO' && parts[2] && parts[3]) {
    return { symbol: parts[2], currency: parts[3], assetType: 'CRYPTO' };
  }
  return null;
}

export function formatTargetLabel(
  item: BrokerPendingItem,
  positionsById: ReadonlyMap<string, TargetPositionOption>,
  t: TFunction,
): string {
  if (item.recordKind === 'CASHFLOW' || item.recordKind === 'FX_CONVERSION') {
    return t('brokerSync.target.notApplicable');
  }
  if (item.targetMode === 'CREATE_NEW') {
    const parsed = parseNewPositionGroupKey(item.newPositionGroupKey);
    if (parsed) {
      return t('brokerSync.target.createNewGrouped', parsed);
    }
    return t('brokerSync.target.createNew');
  }
  if (item.targetMode === 'EXISTING_POSITION' && item.targetPositionId) {
    const pos = positionsById.get(item.targetPositionId);
    if (pos) {
      const state = t(
        pos.isOpen
          ? 'brokerSync.target.openTag'
          : 'brokerSync.target.closedTag',
      );
      return `${pos.ticker} (${pos.currency} · ${state})`;
    }
    return t('brokerSync.target.unknownPosition', {
      id: item.targetPositionId.slice(0, 8),
    });
  }
  return t('brokerSync.target.autoMatch');
}

export function formatPendingSymbol(item: BrokerPendingItem): string {
  switch (item.draftPayload.recordKind) {
    case 'TRADE':
    case 'DIVIDEND':
      return item.draftPayload.symbol;
    case 'FX_CONVERSION':
      return `${item.draftPayload.fromCurrency} → ${item.draftPayload.toCurrency}`;
    case 'CASHFLOW':
      return item.draftPayload.symbol ?? item.draftPayload.description ?? '—';
  }
}

export function formatPendingDetails(
  item: BrokerPendingItem,
  mask: (formatted: string) => string,
  t: TFunction,
): string {
  const draft = item.draftPayload;
  switch (draft.recordKind) {
    case 'TRADE': {
      const qtyText = mask(formatNumberClean(parseDecimal(draft.quantity)));
      const priceText = mask(
        formatCurrency(parseDecimal(draft.price), draft.currency, {
          maxDp: 6,
        }),
      );
      const feeDec = parseDecimal(draft.fees);
      const feePart =
        feeDec && feeDec.gt(ZERO)
          ? ` · ${t('brokerSync.item.fees')} ${mask(formatCurrency(feeDec, draft.currency))}`
          : '';
      return `${qtyText} × ${priceText}${feePart}`;
    }
    case 'DIVIDEND':
      return mask(formatCurrency(parseDecimal(draft.amount), draft.currency));
    case 'CASHFLOW':
      return mask(formatCurrency(parseDecimal(draft.amount), draft.currency));
    case 'FX_CONVERSION': {
      const fromText = mask(
        formatCurrency(parseDecimal(draft.fromAmount), draft.fromCurrency),
      );
      const toText = mask(
        formatCurrency(parseDecimal(draft.toAmount), draft.toCurrency),
      );
      const costDec = parseDecimal(draft.transactionCost);
      const costPart =
        costDec && costDec.gt(ZERO)
          ? ` · ${t('brokerSync.item.fxFee')} ${mask(
              formatCurrency(costDec, draft.transactionCostCurrency),
            )}`
          : '';
      return `${fromText} → ${toText}${costPart}`;
    }
  }
}

export function formatUnsupportedBreakdown(
  breakdown: Record<string, number> | null,
): string {
  if (!breakdown) return '';
  return Object.entries(breakdown)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => `${key}: ${count}`)
    .join(', ');
}

export interface PendingEditFormValues {
  dateIso: string;
  dateChanged: boolean;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: string;
  price: string;
  fees: string;
  type: BrokerCashflowType;
  amount: string;
  currency: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  transactionCost: string;
  transactionCostCurrency: string;
  remarks: string;
  tags: string[];
  targetChoice: string;
  targetDirty: boolean;
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((v, i) => v === sortedB[i]);
}

function cleanUpper(raw: string): string {
  return raw.trim().toUpperCase();
}

function normalizeDraftDecimalInput(
  raw: string,
  mustBePositive: boolean,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return null;
  const withoutTrailingDot = trimmed.endsWith('.')
    ? trimmed.slice(0, -1)
    : trimmed;
  if (!PLAIN_DECIMAL_RE.test(withoutTrailingDot)) return null;
  const parsed = parseDecimal(withoutTrailingDot);
  if (!parsed || !parsed.isFinite()) return null;
  if (mustBePositive ? !parsed.gt(ZERO) : parsed.isNegative()) return null;
  const canonical = parsed.toFixed();
  const dot = canonical.indexOf('.');
  if (dot !== -1 && canonical.length - dot - 1 > MAX_DECIMAL_FRAC_DIGITS) {
    return null;
  }
  return canonical;
}

export function canonicalizeAndValidateDraftDecimals(
  recordKind: BrokerPendingRecordKind,
  values: PendingEditFormValues,
): { valid: boolean; normalized: PendingEditFormValues } {
  const normalized = { ...values };
  switch (recordKind) {
    case 'TRADE': {
      const quantity = normalizeDraftDecimalInput(values.quantity, true);
      const price = normalizeDraftDecimalInput(values.price, false);
      const fees = normalizeDraftDecimalInput(values.fees, false);
      if (quantity === null || price === null || fees === null) {
        return { valid: false, normalized };
      }
      normalized.quantity = quantity;
      normalized.price = price;
      normalized.fees = fees;
      return { valid: true, normalized };
    }
    case 'DIVIDEND':
    case 'CASHFLOW': {
      const amount = normalizeDraftDecimalInput(values.amount, true);
      if (amount === null) return { valid: false, normalized };
      normalized.amount = amount;
      return { valid: true, normalized };
    }
    case 'FX_CONVERSION': {
      const fromAmount = normalizeDraftDecimalInput(values.fromAmount, true);
      const toAmount = normalizeDraftDecimalInput(values.toAmount, true);
      const transactionCost = normalizeDraftDecimalInput(
        values.transactionCost,
        false,
      );
      if (
        fromAmount === null ||
        toAmount === null ||
        transactionCost === null
      ) {
        return { valid: false, normalized };
      }
      normalized.fromAmount = fromAmount;
      normalized.toAmount = toAmount;
      normalized.transactionCost = transactionCost;
      return { valid: true, normalized };
    }
  }
}

export function buildPendingUpdatePayload(
  item: BrokerPendingItem,
  values: PendingEditFormValues,
): UpdateBrokerPendingItemInput {
  const draft: PendingItemDraftPatch = {};
  const existing = item.draftPayload;

  if (values.dateChanged && values.dateIso !== existing.date) {
    draft.date = values.dateIso;
  }

  // Send null explicitly when cleared so the backend clears remarks instead of keeping the old value.
  const trimmedRemarks = values.remarks.trim();
  const nextRemarks = trimmedRemarks === '' ? null : trimmedRemarks;
  if (nextRemarks !== existing.remarks) {
    draft.remarks = nextRemarks;
  }

  const existingTags = existing.tags ?? [];
  if (!sameStringList(values.tags, existingTags)) {
    draft.tags = values.tags;
  }

  switch (existing.recordKind) {
    case 'TRADE': {
      const nextSymbol = cleanUpper(values.symbol);
      const nextCurrency = cleanUpper(values.currency);
      if (nextSymbol !== existing.symbol) draft.symbol = nextSymbol;
      if (nextCurrency !== existing.currency) draft.currency = nextCurrency;
      if (values.side !== existing.side) draft.side = values.side;
      if (values.quantity.trim() !== existing.quantity) {
        draft.quantity = values.quantity.trim();
      }
      if (values.price.trim() !== existing.price) {
        draft.price = values.price.trim();
      }
      if (values.fees.trim() !== existing.fees) {
        draft.fees = values.fees.trim();
      }
      break;
    }
    case 'DIVIDEND': {
      const nextSymbol = cleanUpper(values.symbol);
      const nextCurrency = cleanUpper(values.currency);
      if (nextSymbol !== existing.symbol) draft.symbol = nextSymbol;
      if (nextCurrency !== existing.currency) draft.currency = nextCurrency;
      if (values.amount.trim() !== existing.amount) {
        draft.amount = values.amount.trim();
      }
      break;
    }
    case 'CASHFLOW': {
      const nextCurrency = cleanUpper(values.currency);
      const needsCurrencyConfirmation = item.validationErrors.includes(
        'CURRENCY_UNCONFIRMED',
      );
      if (values.type !== existing.type) draft.type = values.type;
      if (values.amount.trim() !== existing.amount) {
        draft.amount = values.amount.trim();
      }
      // Explicitly send currency when confirming a Futu cash log so the backend clears CURRENCY_UNCONFIRMED.
      if (nextCurrency !== existing.currency || needsCurrencyConfirmation) {
        draft.currency = nextCurrency;
      }
      break;
    }
    case 'FX_CONVERSION': {
      const nextFromCurrency = cleanUpper(values.fromCurrency);
      const nextToCurrency = cleanUpper(values.toCurrency);
      const nextCostCurrency = cleanUpper(values.transactionCostCurrency);
      if (nextFromCurrency !== existing.fromCurrency) {
        draft.fromCurrency = nextFromCurrency;
      }
      if (values.fromAmount.trim() !== existing.fromAmount) {
        draft.fromAmount = values.fromAmount.trim();
      }
      if (nextToCurrency !== existing.toCurrency) {
        draft.toCurrency = nextToCurrency;
      }
      if (values.toAmount.trim() !== existing.toAmount) {
        draft.toAmount = values.toAmount.trim();
      }
      if (values.transactionCost.trim() !== existing.transactionCost) {
        draft.transactionCost = values.transactionCost.trim();
      }
      if (nextCostCurrency !== existing.transactionCostCurrency) {
        draft.transactionCostCurrency = nextCostCurrency;
      }
      break;
    }
  }

  const payload: UpdateBrokerPendingItemInput = {};
  if (Object.keys(draft).length > 0) {
    payload.draft = draft;
  }

  if (item.recordKind === 'TRADE' || item.recordKind === 'DIVIDEND') {
    if (values.targetDirty) {
      if (values.targetChoice === TARGET_CREATE_NEW) {
        payload.targetMode = 'CREATE_NEW';
        payload.targetPositionId = null;
      } else if (values.targetChoice === TARGET_AUTO_MATCH) {
        payload.targetPositionId = null;
      } else if (values.targetChoice) {
        payload.targetMode = 'EXISTING_POSITION';
        payload.targetPositionId = values.targetChoice;
      }
    }
    // Omit target fields unless changed by the user so symbol or currency edits trigger backend auto-match.
  }

  return payload;
}

export function initialTargetChoice(item: BrokerPendingItem): string {
  if (item.targetMode === 'EXISTING_POSITION' && item.targetPositionId) {
    return item.targetPositionId;
  }
  if (item.recordKind === 'TRADE') return TARGET_CREATE_NEW;
  return TARGET_AUTO_MATCH;
}

export function initialFormValuesFromItem(
  item: BrokerPendingItem,
): PendingEditFormValues {
  const draft = item.draftPayload;
  const base: PendingEditFormValues = {
    dateIso: draft.date,
    dateChanged: false,
    symbol: '',
    side: 'BUY',
    quantity: '',
    price: '',
    fees: '',
    type: 'DEPOSIT',
    amount: '',
    currency: 'USD',
    fromCurrency: 'USD',
    fromAmount: '',
    toCurrency: 'HKD',
    toAmount: '',
    transactionCost: '',
    transactionCostCurrency: 'USD',
    remarks: draft.remarks ?? '',
    tags: draft.tags ?? [],
    targetChoice: initialTargetChoice(item),
    targetDirty: false,
  };

  switch (draft.recordKind) {
    case 'TRADE': {
      const d = draft as StagedTradeDraft;
      return {
        ...base,
        symbol: d.symbol,
        side: d.side,
        quantity: d.quantity,
        price: d.price,
        fees: d.fees,
        currency: d.currency,
      };
    }
    case 'DIVIDEND': {
      const d = draft as StagedDividendDraft;
      return {
        ...base,
        symbol: d.symbol,
        amount: d.amount,
        currency: d.currency,
      };
    }
    case 'CASHFLOW': {
      const d = draft as StagedCashflowDraft;
      return {
        ...base,
        type: d.type,
        amount: d.amount,
        currency: d.currency,
      };
    }
    case 'FX_CONVERSION': {
      const d = draft as StagedFxConversionDraft;
      return {
        ...base,
        fromCurrency: d.fromCurrency,
        fromAmount: d.fromAmount,
        toCurrency: d.toCurrency,
        toAmount: d.toAmount,
        transactionCost: d.transactionCost,
        transactionCostCurrency: d.transactionCostCurrency,
      };
    }
  }
}

function parseIbkrDateTime(
  raw: string | undefined,
  reportTimezone: string,
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T12:00:00.000Z`;
  }
  const full = /^(\d{4})(\d{2})(\d{2});(\d{2})(\d{2})(\d{2})$/.exec(trimmed);
  if (full) {
    return instantFromZoneParts(
      {
        year: Number(full[1]),
        month: Number(full[2]),
        day: Number(full[3]),
        hour: Number(full[4]),
        minute: Number(full[5]),
        second: Number(full[6]),
        ms: 0,
      },
      reportTimezone,
    ).toISOString();
  }
  return undefined;
}

function normalizeNumericTicker(symbol: string): string {
  const dot = symbol.indexOf('.');
  const base = dot === -1 ? symbol : symbol.slice(0, dot);
  const suffix = dot === -1 ? '' : symbol.slice(dot);
  if (!/^\d+$/.test(base)) return symbol;
  const stripped = base.replace(/^0+/, '') || '0';
  return stripped + suffix;
}

function normalizeCurrencyAndScale(
  amount: Decimal,
  rawCurrency: string,
): { currency: string; amount: Decimal } {
  const trimmed = rawCurrency.trim();
  if (trimmed.toLowerCase() === 'gbx') {
    return { currency: 'GBP', amount: amount.div(100) };
  }
  return { currency: trimmed.toUpperCase(), amount };
}

function serializeIbkrDecimal(value: Decimal): string {
  const rounded = value.toDecimalPlaces(
    RESET_DECIMAL_MAX_DP,
    Decimal.ROUND_HALF_UP,
  );
  if (rounded.isZero()) return '0';
  return rounded.toFixed(RESET_DECIMAL_MAX_DP).replace(/\.?0+$/, '');
}

function rowAttr(row: Record<string, string>, key: string): string {
  return (row[key] ?? '').trim();
}

export function deriveResetValuesFromRaw(
  item: BrokerPendingItem,
  reportTimezone: string,
): Partial<PendingEditFormValues> {
  if (item.provider !== 'IBKR') return {};
  const raw = item.rawPayload;
  const fills: Record<string, string>[] =
    'fills' in raw && Array.isArray(raw.fills)
      ? raw.fills
      : [raw as Record<string, string>];
  const first = fills[0];
  if (!first) return {};

  // Companion fee cashflows store the parent trade/FX execution rows instead of CashTransaction fields.
  if (
    item.recordKind === 'CASHFLOW' &&
    !rowAttr(first, 'type') &&
    !rowAttr(first, 'amount')
  ) {
    return {};
  }

  const out: Partial<PendingEditFormValues> = {};
  const dates = fills
    .map((f) => {
      const dateRaw =
        rowAttr(f, 'dateTime') ||
        rowAttr(f, 'tradeDate') ||
        rowAttr(f, 'settleDate');
      return parseIbkrDateTime(dateRaw, reportTimezone);
    })
    .filter((d): d is string => d !== undefined)
    .sort();
  if (dates[0]) {
    out.dateIso = dates[0];
    out.dateChanged = dates[0] !== item.draftPayload.date;
  }

  switch (item.recordKind) {
    case 'TRADE': {
      const rawCurrency = rowAttr(first, 'currency');
      const tradeCurrency = rawCurrency
        ? normalizeCurrencyAndScale(ZERO, rawCurrency).currency
        : '';
      if (tradeCurrency) out.currency = tradeCurrency;
      const rawSymbol = rowAttr(first, 'symbol').toUpperCase();
      if (rawSymbol) out.symbol = normalizeNumericTicker(rawSymbol);
      const buySell = rowAttr(first, 'buySell').toUpperCase();
      if (buySell === 'BUY' || buySell === 'SELL') out.side = buySell;

      let totalQty = ZERO;
      let notional = ZERO;
      let sameCurrNetCost = ZERO;
      let validQty = true;
      let validPrice = true;

      for (const fill of fills) {
        const qty = parseDecimal(rowAttr(fill, 'quantity'));
        const price = parseDecimal(rowAttr(fill, 'tradePrice'));
        if (!qty || qty.isZero()) validQty = false;
        if (!price || price.isNegative()) validPrice = false;
        if (qty && !qty.isZero() && price && !price.isNegative()) {
          const absQty = qty.abs();
          totalQty = totalQty.plus(absQty);
          notional = notional.plus(absQty.mul(price));
        }
        const comm = parseDecimal(rowAttr(fill, 'ibCommission'));
        if (comm && !comm.isZero()) {
          const commCurrRaw =
            rowAttr(fill, 'ibCommissionCurrency') ||
            rowAttr(fill, 'currency') ||
            rawCurrency;
          const scaledComm = normalizeCurrencyAndScale(comm.neg(), commCurrRaw);
          if (scaledComm.currency === tradeCurrency) {
            sameCurrNetCost = sameCurrNetCost.plus(scaledComm.amount);
          }
        }
      }

      if (validQty && totalQty.gt(ZERO)) {
        out.quantity = serializeIbkrDecimal(totalQty);
        if (validPrice) {
          const scaledPrice = normalizeCurrencyAndScale(
            notional.div(totalQty),
            rawCurrency,
          );
          out.price = serializeIbkrDecimal(scaledPrice.amount);
        }
      }
      const tradeFees = sameCurrNetCost.isNegative() ? ZERO : sameCurrNetCost;
      out.fees = serializeIbkrDecimal(tradeFees);
      out.remarks = rowAttr(first, 'description');
      break;
    }
    case 'DIVIDEND': {
      const rawSymbol = rowAttr(first, 'symbol').toUpperCase();
      if (rawSymbol) out.symbol = normalizeNumericTicker(rawSymbol);
      const rawCurrency = rowAttr(first, 'currency');
      const rawAmount = parseDecimal(rowAttr(first, 'amount'));
      if (rawCurrency && rawAmount) {
        const scaled = normalizeCurrencyAndScale(rawAmount, rawCurrency);
        out.currency = scaled.currency;
        if (scaled.amount.gt(ZERO)) {
          out.amount = serializeIbkrDecimal(scaled.amount);
        }
      }
      out.remarks = rowAttr(first, 'description');
      break;
    }
    case 'CASHFLOW': {
      const rawCurrency = rowAttr(first, 'currency');
      const rawAmount = parseDecimal(rowAttr(first, 'amount'));
      const typeRaw = rowAttr(first, 'type');
      const rawSymbol = rowAttr(first, 'symbol').toUpperCase();
      const symbol = rawSymbol ? normalizeNumericTicker(rawSymbol) : '';
      const description = rowAttr(first, 'description');

      if (rawCurrency && rawAmount) {
        const scaled = normalizeCurrencyAndScale(rawAmount, rawCurrency);
        out.currency = scaled.currency;
        out.amount = serializeIbkrDecimal(scaled.amount.abs());
        if (typeRaw === 'Deposits/Withdrawals') {
          out.type = scaled.amount.gte(ZERO) ? 'DEPOSIT' : 'WITHDRAWAL';
        } else if (
          typeRaw === 'Withholding Tax' ||
          typeRaw === 'Broker Interest Received' ||
          typeRaw === 'Broker Interest Paid' ||
          typeRaw === 'Other Fees'
        ) {
          out.type = scaled.amount.gte(ZERO) ? 'PROFIT' : 'COST';
        }
      }
      out.remarks =
        typeRaw === 'Withholding Tax'
          ? [symbol, description].filter(Boolean).join(' — ')
          : description;
      break;
    }
    case 'FX_CONVERSION': {
      const pair = rowAttr(first, 'symbol').split('.');
      const side = rowAttr(first, 'buySell').toUpperCase();
      if (pair.length === 2 && (side === 'BUY' || side === 'SELL')) {
        const [baseCurrency, quoteCurrency] = pair.map((s) => s.toUpperCase());
        let totalAbsQty = ZERO;
        let totalAbsProceeds = ZERO;
        const netCostByCurrency = new Map<string, Decimal>();
        let validAmounts = true;

        for (const fill of fills) {
          const qty = parseDecimal(rowAttr(fill, 'quantity'));
          const proceeds = parseDecimal(rowAttr(fill, 'proceeds'));
          if (!qty || qty.isZero() || !proceeds || proceeds.isZero()) {
            validAmounts = false;
            continue;
          }
          totalAbsQty = totalAbsQty.plus(qty.abs());
          totalAbsProceeds = totalAbsProceeds.plus(proceeds.abs());

          const comm = parseDecimal(rowAttr(fill, 'ibCommission'));
          if (comm && !comm.isZero()) {
            const commCurrRaw =
              rowAttr(fill, 'ibCommissionCurrency') ||
              (side === 'BUY' ? quoteCurrency : baseCurrency);
            const scaledComm = normalizeCurrencyAndScale(
              comm.neg(),
              commCurrRaw,
            );
            netCostByCurrency.set(
              scaledComm.currency,
              (netCostByCurrency.get(scaledComm.currency) ?? ZERO).plus(
                scaledComm.amount,
              ),
            );
          }
        }

        const fromCurrency = side === 'BUY' ? quoteCurrency : baseCurrency;
        const toCurrency = side === 'BUY' ? baseCurrency : quoteCurrency;
        out.fromCurrency = fromCurrency;
        out.toCurrency = toCurrency;
        if (validAmounts && totalAbsQty.gt(ZERO) && totalAbsProceeds.gt(ZERO)) {
          out.fromAmount = serializeIbkrDecimal(
            side === 'BUY' ? totalAbsProceeds : totalAbsQty,
          );
          out.toAmount = serializeIbkrDecimal(
            side === 'BUY' ? totalAbsQty : totalAbsProceeds,
          );
        }

        const nonZeroCosts = [...netCostByCurrency.entries()].filter(
          ([, amount]) => !amount.isZero(),
        );
        const primaryEntry =
          nonZeroCosts.find(
            ([curr, amt]) => curr === fromCurrency && amt.gt(ZERO),
          ) ?? nonZeroCosts.find(([, amt]) => amt.gt(ZERO));
        out.transactionCostCurrency = primaryEntry
          ? primaryEntry[0]
          : fromCurrency;
        out.transactionCost = primaryEntry
          ? serializeIbkrDecimal(primaryEntry[1])
          : '0';
      }
      out.remarks = rowAttr(first, 'description');
      break;
    }
  }

  return out;
}
