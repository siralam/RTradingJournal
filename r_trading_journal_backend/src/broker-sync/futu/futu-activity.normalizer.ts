import { createHash } from 'node:crypto';
import { instantFromZoneParts } from '@rtj/shared';
import { Decimal, ZERO, serializeDecimal } from '../../common/decimal';
import {
  BrokerValidationError,
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_DEFAULT_REPORT_TIMEZONE,
  type BrokerValidationErrorCode,
} from '../broker-sync.constants';
import type {
  BrokerCashflowType,
  NormalizedBrokerActivity,
  StagedBrokerActivityItem,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedTradeDraft,
  UnsupportedSkipSummary,
} from '../broker-sync.types';
import {
  inferCurrencyFromExchangeCode,
  normalizeFutuCurrency,
  parseFutuSecurityCode,
} from './futu-market-map';
import type {
  FutuCashLog,
  FutuCryptoFill,
  FutuOrder,
  FutuOrderFeeResponse,
  FutuOrderFill,
} from './futu-openapi.types';

export interface NormalizeFutuAccountInput {
  accountId: string;
  orders: FutuOrder[];
  fills: FutuOrderFill[];
  feesByOrderId: ReadonlyMap<string, FutuOrderFeeResponse>;
  reportTimezone?: string;
  now?: Date;
}

export interface NormalizeFutuCryptoInput {
  accountId: string;
  fills: FutuCryptoFill[];
  reportTimezone?: string;
  now?: Date;
}

export interface NormalizeFutuCashLogsInput {
  accountId: string;
  cashLogs: FutuCashLog[];
  defaultCashLogCurrency?: string;
  reportTimezone?: string;
  now?: Date;
}

const US_SLASH_DATETIME_PATTERN =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/;

const ALLOWED_RAW_KEYS = new Set([
  'order_id',
  'deal_id',
  'fill_id',
  'trd_side',
  'side',
  'code',
  'symbol',
  'base',
  'quote',
  'stock_name',
  'exchange',
  'security_type',
  'currency',
  'qty',
  'quantity',
  'price',
  'amount',
  'status',
  'create_time',
  'updated_time',
  'fill_time',
  'total_fee',
  'fee_currency',
  'transaction_name',
  'created_time',
  'cash_change',
  'balance',
]);

const UNSUPPORTED_CASH_LOG_KEYWORDS = [
  'option',
  'futures',
  'fund subscription',
  'fund redemption',
  'fund ',
  '期權',
  '期权',
  '期貨',
  '期货',
  '基金',
];

const TRADE_SETTLEMENT_KEYWORDS = [
  'trade settlement',
  'stock settlement',
  'security settlement',
  'buy ',
  'sell ',
  '成交',
  '買入',
  '买入',
  '賣出',
  '卖出',
  '交收',
  '股票買賣',
  '股票买卖',
  '證券買賣',
  '证券买卖',
];

const DIVIDEND_KEYWORDS = [
  'dividend',
  'cash div',
  '股息',
  '分紅',
  '分红',
  '派息',
];

const DEPOSIT_KEYWORDS = [
  'deposit',
  'wire in',
  'transfer in',
  'edda',
  'fps in',
  '存入',
  '入金',
  '轉入',
  '转入',
  '匯入',
  '汇入',
];

const WITHDRAWAL_KEYWORDS = [
  'withdrawal',
  'withdraw',
  'wire out',
  'transfer out',
  '取出',
  '出金',
  '轉出',
  '转出',
  '匯出',
  '汇出',
];

const PROFIT_KEYWORDS = [
  'interest',
  'rebate',
  'bonus',
  'cash reward',
  'reward',
  '利息',
  '返現',
  '返现',
  '回贈',
  '回赠',
  '獎勵',
  '奖励',
];

const COST_KEYWORDS = [
  'fee',
  'commission',
  'tax',
  'stamp',
  'levy',
  'charge',
  'withholding',
  'custody',
  'adr fee',
  '費用',
  '费用',
  '佣金',
  '手續費',
  '手续费',
  '印花稅',
  '印花税',
  '徵費',
  '征费',
  '預扣',
  '预扣',
  '存倉',
  '存仓',
  '稅',
  '税',
];

function createSkipSummary(): UnsupportedSkipSummary {
  return { total: 0, breakdown: {} };
}

function addSkip(
  summary: UnsupportedSkipSummary,
  reason: string,
  count = 1,
): void {
  summary.total += count;
  summary.breakdown[reason] = (summary.breakdown[reason] ?? 0) + count;
}

function parseDecimal(raw: string | number | null | undefined): Decimal | null {
  if (raw === undefined || raw === null) return null;
  const text = typeof raw === 'number' ? `${raw}` : raw.trim();
  if (!text) return null;
  try {
    const d = new Decimal(text.replaceAll(',', ''));
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

function parseFutuTimestamp(
  raw: string | number | undefined,
  reportTimezone: string,
): Date | null {
  if (raw === undefined || raw === null) return null;
  const text = typeof raw === 'number' ? `${raw}` : raw.trim();
  if (!text) return null;

  const slashMatch = US_SLASH_DATETIME_PATTERN.exec(text);
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    const hour = Number(slashMatch[4]);
    const minute = Number(slashMatch[5]);
    const second = Number(slashMatch[6]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return instantFromZoneParts(
      { year, month, day, hour, minute, second, ms: 0 },
      reportTimezone,
    );
  }

  if (/^\d+$/.test(text)) {
    const numeric = BigInt(text);
    if (text.length >= 16) {
      return new Date(Number(numeric / 1000n));
    }
    if (text.length >= 13) {
      return new Date(Number(numeric));
    }
    return new Date(Number(numeric * 1000n));
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sanitizeRawRecord(
  input: Record<string, unknown>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_RAW_KEYS.has(key)) continue;
    if (typeof value === 'string') {
      clean[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      clean[key] = `${value}`;
    }
  }
  return clean;
}

function includesKeyword(text: string, keywords: readonly string[]): boolean {
  return keywords.some((kw) => text.includes(kw));
}

function isExactTradeSettlement(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return (
    normalized === 'buy' ||
    normalized === 'sell' ||
    includesKeyword(normalized, TRADE_SETTLEMENT_KEYWORDS)
  );
}

function classifyCashLogType(
  transactionName: string,
  hasSymbol: boolean,
  change: Decimal,
): { kind: 'DIVIDEND' } | { kind: 'CASHFLOW'; type: BrokerCashflowType } {
  const lower = transactionName.toLowerCase();
  if (hasSymbol && includesKeyword(lower, DIVIDEND_KEYWORDS)) {
    return { kind: 'DIVIDEND' };
  }
  if (includesKeyword(lower, DEPOSIT_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'DEPOSIT' };
  }
  if (includesKeyword(lower, WITHDRAWAL_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'WITHDRAWAL' };
  }
  if (change.gt(ZERO) && includesKeyword(lower, PROFIT_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'PROFIT' };
  }
  if (change.lt(ZERO) && includesKeyword(lower, PROFIT_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'COST' };
  }
  if (includesKeyword(lower, COST_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'COST' };
  }
  if (change.gt(ZERO) && includesKeyword(lower, DIVIDEND_KEYWORDS)) {
    return { kind: 'CASHFLOW', type: 'PROFIT' };
  }
  return {
    kind: 'CASHFLOW',
    type: change.gt(ZERO) ? 'PROFIT' : 'COST',
  };
}

function checkFutureDate(
  date: Date,
  now: Date,
  errors: BrokerValidationErrorCode[],
): void {
  if (date.getTime() > now.getTime()) {
    errors.push(BrokerValidationError.FUTURE_DATE);
  }
}

export function normalizeFutuAccountActivity(
  input: NormalizeFutuAccountInput,
): NormalizedBrokerActivity {
  const reportTimezone = input.reportTimezone ?? FUTU_DEFAULT_REPORT_TIMEZONE;
  const now = input.now ?? new Date();
  const items: StagedBrokerActivityItem[] = [];
  const unsupported = createSkipSummary();

  const ordersById = new Map<string, FutuOrder>();
  for (const order of input.orders) {
    if (order.order_id) {
      ordersById.set(order.order_id, order);
    }
  }

  const dedupedFills = new Map<string, FutuOrderFill>();
  for (const fill of input.fills) {
    const dealId = fill.deal_id?.trim();
    if (!dealId) continue;
    if (!dedupedFills.has(dealId)) {
      dedupedFills.set(dealId, fill);
    }
  }

  const fillsByOrderId = new Map<string, FutuOrderFill[]>();
  for (const fill of dedupedFills.values()) {
    const status = (fill.status ?? '').trim().toUpperCase();
    if (status !== 'OK') {
      addSkip(unsupported, status ? `FILL_${status}` : 'FILL_UNKNOWN_STATUS');
      continue;
    }
    const orderId = fill.order_id?.trim();
    if (!orderId) {
      addSkip(unsupported, 'MISSING_ORDER_ID');
      continue;
    }
    const bucket = fillsByOrderId.get(orderId) ?? [];
    bucket.push(fill);
    fillsByOrderId.set(orderId, bucket);
  }

  for (const [orderId, fills] of fillsByOrderId.entries()) {
    const order = ordersById.get(orderId);
    const securityType = (order?.security_type ?? '').trim().toUpperCase();
    if (securityType && securityType !== 'STOCK') {
      addSkip(unsupported, securityType);
      continue;
    }

    const rawSide = (order?.side ?? fills[0].trd_side ?? '')
      .trim()
      .toUpperCase();
    if (rawSide === 'SELL_SHORT' || rawSide === 'BUY_BACK') {
      addSkip(unsupported, rawSide);
      continue;
    }
    if (rawSide !== 'BUY' && rawSide !== 'SELL') {
      addSkip(unsupported, rawSide || 'UNKNOWN_SIDE');
      continue;
    }

    let totalQty = ZERO;
    let totalNotional = ZERO;
    let latestDate: Date | null = null;
    for (const fill of fills) {
      const qty = parseDecimal(fill.qty);
      const price = parseDecimal(fill.price);
      if (!qty || qty.lte(ZERO) || !price || price.lt(ZERO)) {
        continue;
      }
      totalQty = totalQty.plus(qty);
      totalNotional = totalNotional.plus(qty.mul(price));
      const ts =
        parseFutuTimestamp(fill.create_time, reportTimezone) ??
        parseFutuTimestamp(fill.updated_time, reportTimezone);
      if (ts && (!latestDate || ts.getTime() > latestDate.getTime())) {
        latestDate = ts;
      }
    }

    if (totalQty.lte(ZERO)) {
      addSkip(unsupported, 'INVALID_FILL_QUANTITY');
      continue;
    }

    const orderDate =
      latestDate ??
      parseFutuTimestamp(order?.updated_time, reportTimezone) ??
      parseFutuTimestamp(order?.create_time, reportTimezone);
    const validationErrors: BrokerValidationErrorCode[] = [];
    if (!orderDate) {
      validationErrors.push(BrokerValidationError.INVALID_DATE);
    } else {
      checkFutureDate(orderDate, now, validationErrors);
    }

    const rawCode = order?.code ?? fills[0].code ?? '';
    const parsedCode = parseFutuSecurityCode(rawCode);
    if (!parsedCode.symbol) {
      validationErrors.push(BrokerValidationError.INVALID_STOCK_SYMBOL);
    }

    const currency =
      normalizeFutuCurrency(order?.currency) ??
      inferCurrencyFromExchangeCode(parsedCode.exchangeCode) ??
      '';
    if (!currency) {
      validationErrors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }

    const avgPrice = totalNotional.div(totalQty);
    const feeResponse = input.feesByOrderId.get(orderId);
    const rawTotalFee = feeResponse
      ? parseDecimal(feeResponse.total_fee)
      : null;
    const absFee = rawTotalFee ? rawTotalFee.abs() : null;
    const feeCurrency = normalizeFutuCurrency(feeResponse?.currency);

    let tradeFees = '0';
    let companionFeeItem: StagedBrokerActivityItem | null = null;
    if (absFee && absFee.gt(ZERO)) {
      if (!feeCurrency || !currency || feeCurrency === currency) {
        tradeFees = serializeDecimal(absFee);
      } else {
        const feeDate = orderDate ? orderDate.toISOString() : '';
        const feeErrors: BrokerValidationErrorCode[] = [];
        if (!orderDate) {
          feeErrors.push(BrokerValidationError.INVALID_DATE);
        } else {
          checkFutureDate(orderDate, now, feeErrors);
        }
        const feeDraft: StagedCashflowDraft = {
          recordKind: 'CASHFLOW',
          date: feeDate,
          type: 'COST',
          amount: serializeDecimal(absFee),
          currency: feeCurrency,
          symbol: parsedCode.symbol || null,
          description: parsedCode.symbol
            ? `Order fee for ${parsedCode.symbol}`
            : 'Order fee',
          remarks: null,
        };
        companionFeeItem = {
          externalId: `futu:fee:${input.accountId}:${orderId}`,
          recordKind: 'CASHFLOW',
          draft: feeDraft,
          rawPayload: sanitizeRawRecord({
            order_id: orderId,
            code: rawCode,
            total_fee: serializeDecimal(absFee),
            fee_currency: feeCurrency,
          }),
          validationErrors: feeErrors,
        };
      }
    }

    const tradeDraft: StagedTradeDraft = {
      recordKind: 'TRADE',
      assetType: 'STOCK',
      date: orderDate ? orderDate.toISOString() : '',
      symbol: parsedCode.symbol,
      listingExchange: parsedCode.exchangeCode,
      isin: null,
      conid: null,
      description: order?.stock_name ?? fills[0].stock_name ?? null,
      side: rawSide,
      quantity: serializeDecimal(totalQty),
      price: serializeDecimal(avgPrice),
      fees: tradeFees,
      currency,
      remarks: null,
    };

    items.push({
      externalId: `futu:order:${input.accountId}:${orderId}`,
      recordKind: 'TRADE',
      draft: tradeDraft,
      rawPayload: {
        fills: fills.map((fill) =>
          sanitizeRawRecord({
            ...fill,
            security_type: order?.security_type,
            exchange: order?.exchange,
            currency,
            total_fee: absFee ? serializeDecimal(absFee) : undefined,
            fee_currency: feeCurrency ?? undefined,
          }),
        ),
      },
      validationErrors,
    });

    if (companionFeeItem) {
      items.push(companionFeeItem);
    }
  }

  return {
    accountId: input.accountId,
    fromDate: null,
    toDate: null,
    items,
    unsupported,
  };
}

export function normalizeFutuCryptoFills(
  input: NormalizeFutuCryptoInput,
): NormalizedBrokerActivity {
  const reportTimezone = input.reportTimezone ?? FUTU_DEFAULT_REPORT_TIMEZONE;
  const now = input.now ?? new Date();
  const items: StagedBrokerActivityItem[] = [];
  const unsupported = createSkipSummary();

  const dedupedFills = new Map<string, FutuCryptoFill>();
  for (const fill of input.fills) {
    const fillId = fill.fill_id?.trim();
    if (!fillId) continue;
    if (!dedupedFills.has(fillId)) {
      dedupedFills.set(fillId, fill);
    }
  }

  const fillsByOrderId = new Map<string, FutuCryptoFill[]>();
  for (const fill of dedupedFills.values()) {
    const orderId = fill.order_id?.trim();
    if (!orderId) {
      addSkip(unsupported, 'MISSING_ORDER_ID');
      continue;
    }
    const bucket = fillsByOrderId.get(orderId) ?? [];
    bucket.push(fill);
    fillsByOrderId.set(orderId, bucket);
  }

  for (const [orderId, fills] of fillsByOrderId.entries()) {
    const rawSide = (fills[0].side ?? '').trim().toUpperCase();
    if (rawSide !== 'BUY' && rawSide !== 'SELL') {
      addSkip(unsupported, rawSide || 'UNKNOWN_SIDE');
      continue;
    }

    let totalQty = ZERO;
    let totalNotional = ZERO;
    let latestDate: Date | null = null;
    for (const fill of fills) {
      const qty = parseDecimal(fill.quantity);
      const price = parseDecimal(fill.price);
      const amount = parseDecimal(fill.amount);
      if (!qty || qty.lte(ZERO)) continue;
      const notional =
        amount && amount.gte(ZERO)
          ? amount
          : price && price.gte(ZERO)
            ? qty.mul(price)
            : null;
      if (!notional) continue;
      totalQty = totalQty.plus(qty);
      totalNotional = totalNotional.plus(notional);
      const ts = parseFutuTimestamp(fill.fill_time, reportTimezone);
      if (ts && (!latestDate || ts.getTime() > latestDate.getTime())) {
        latestDate = ts;
      }
    }

    if (totalQty.lte(ZERO)) {
      addSkip(unsupported, 'INVALID_FILL_QUANTITY');
      continue;
    }

    const validationErrors: BrokerValidationErrorCode[] = [];
    if (!latestDate) {
      validationErrors.push(BrokerValidationError.INVALID_DATE);
    } else {
      checkFutureDate(latestDate, now, validationErrors);
    }

    const base = fills[0].symbol_pair?.base?.trim().toUpperCase() ?? '';
    const quote = normalizeFutuCurrency(fills[0].symbol_pair?.quote) ?? '';
    if (!base) {
      validationErrors.push(BrokerValidationError.INVALID_CRYPTO_SYMBOL);
    }
    if (!quote) {
      validationErrors.push(BrokerValidationError.UNSUPPORTED_CURRENCY);
    }

    const draft: StagedTradeDraft = {
      recordKind: 'TRADE',
      assetType: 'CRYPTO',
      date: latestDate ? latestDate.toISOString() : '',
      symbol: base,
      listingExchange: null,
      isin: null,
      conid: null,
      description: fills[0].symbol_pair?.symbol ?? null,
      side: rawSide,
      quantity: serializeDecimal(totalQty),
      price: serializeDecimal(totalNotional.div(totalQty)),
      fees: '0',
      currency: quote,
      remarks: null,
    };

    items.push({
      externalId: `futu:crypto-order:${input.accountId}:${orderId}`,
      recordKind: 'TRADE',
      draft,
      rawPayload: {
        fills: fills.map((fill) =>
          sanitizeRawRecord({
            order_id: fill.order_id,
            fill_id: fill.fill_id,
            symbol: fill.symbol_pair?.symbol,
            base: fill.symbol_pair?.base,
            quote: fill.symbol_pair?.quote,
            side: fill.side,
            quantity: fill.quantity,
            price: fill.price,
            amount: fill.amount,
            fill_time: fill.fill_time,
          }),
        ),
      },
      validationErrors,
    });
  }

  return {
    accountId: input.accountId,
    fromDate: null,
    toDate: null,
    items,
    unsupported,
  };
}

export function normalizeFutuCashLogs(
  input: NormalizeFutuCashLogsInput,
): NormalizedBrokerActivity {
  const reportTimezone = input.reportTimezone ?? FUTU_DEFAULT_REPORT_TIMEZONE;
  const fallbackCurrency =
    normalizeFutuCurrency(input.defaultCashLogCurrency) ??
    FUTU_DEFAULT_CASH_LOG_CURRENCY;
  const now = input.now ?? new Date();
  const items: StagedBrokerActivityItem[] = [];
  const unsupported = createSkipSummary();
  const seenExternalIds = new Set<string>();

  for (const log of input.cashLogs) {
    const transactionName = (log.transaction_name ?? '').trim();
    const lowerName = transactionName.toLowerCase();
    const createdTime = (log.created_time ?? '').trim();
    const rawSymbol = (log.symbol ?? '').trim();
    const cashChange = parseDecimal(log.cash_change);

    if (!cashChange || cashChange.isZero()) {
      addSkip(unsupported, 'ZERO_CASH_CHANGE');
      continue;
    }

    if (includesKeyword(lowerName, UNSUPPORTED_CASH_LOG_KEYWORDS)) {
      addSkip(unsupported, 'UNSUPPORTED_CASH_LOG');
      continue;
    }

    if (isExactTradeSettlement(transactionName)) {
      addSkip(unsupported, 'TRADE_SETTLEMENT');
      continue;
    }

    const hashSource = [
      input.accountId,
      createdTime,
      transactionName,
      log.cash_change ?? '',
      log.balance ?? '',
      rawSymbol,
    ].join('|');
    const hash24 = createHash('sha256')
      .update(hashSource, 'utf8')
      .digest('hex')
      .slice(0, 24);
    const externalId = `futu:cashlog:${input.accountId}:${hash24}`;
    if (seenExternalIds.has(externalId)) {
      continue;
    }
    seenExternalIds.add(externalId);

    const parsedDate = parseFutuTimestamp(createdTime, reportTimezone);
    const validationErrors: BrokerValidationErrorCode[] = [
      BrokerValidationError.CURRENCY_UNCONFIRMED,
    ];
    if (!parsedDate) {
      validationErrors.push(BrokerValidationError.INVALID_DATE);
    } else {
      checkFutureDate(parsedDate, now, validationErrors);
    }

    const parsedCode = rawSymbol ? parseFutuSecurityCode(rawSymbol) : null;
    const inferredCurrency =
      inferCurrencyFromExchangeCode(parsedCode?.exchangeCode) ??
      fallbackCurrency;
    const absAmount = serializeDecimal(cashChange.abs());
    const classification = classifyCashLogType(
      transactionName,
      Boolean(parsedCode?.symbol),
      cashChange,
    );
    const rawPayload = sanitizeRawRecord({
      transaction_name: transactionName,
      created_time: createdTime,
      cash_change: log.cash_change,
      balance: log.balance,
      symbol: rawSymbol || undefined,
      stock_name: log.stock_name,
    });

    if (classification.kind === 'DIVIDEND' && parsedCode?.symbol) {
      const draft: StagedDividendDraft = {
        recordKind: 'DIVIDEND',
        date: parsedDate ? parsedDate.toISOString() : '',
        symbol: parsedCode.symbol,
        description: transactionName || log.stock_name || null,
        amount: absAmount,
        currency: inferredCurrency,
        remarks: null,
      };
      items.push({
        externalId,
        recordKind: 'DIVIDEND',
        draft,
        rawPayload,
        validationErrors,
      });
    } else {
      const cashflowType: BrokerCashflowType =
        classification.kind === 'CASHFLOW' ? classification.type : 'PROFIT';
      const draft: StagedCashflowDraft = {
        recordKind: 'CASHFLOW',
        date: parsedDate ? parsedDate.toISOString() : '',
        type: cashflowType,
        amount: absAmount,
        currency: inferredCurrency,
        symbol: parsedCode?.symbol || null,
        description: transactionName || null,
        remarks: null,
      };
      items.push({
        externalId,
        recordKind: 'CASHFLOW',
        draft,
        rawPayload,
        validationErrors,
      });
    }
  }

  return {
    accountId: input.accountId,
    fromDate: null,
    toDate: null,
    items,
    unsupported,
  };
}
