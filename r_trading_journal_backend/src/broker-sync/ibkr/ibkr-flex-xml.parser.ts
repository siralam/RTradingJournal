import { todayUtcDay } from '@rtj/shared';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  Decimal,
  ZERO,
  isPlainDecimalString,
  serializeDecimal,
} from '../../common/decimal';
import { isPenceQuote, PENCE_PER_POUND } from '../../common/pence-quote';
import { normalizeNumericTicker } from '../../common/symbol';
import { instantFromZoneParts, partsInZone } from '../../common/utils/timezone';
import {
  BrokerValidationError,
  type BrokerValidationErrorCode,
} from '../broker-sync.constants';
import type {
  BrokerCashflowType,
  IbkrRawPayload,
  ParsedIbkrActivity,
  ParsedIbkrActivityItem,
  StagedCashflowDraft,
  StagedDividendDraft,
  StagedFxConversionDraft,
  StagedTradeDraft,
  UnsupportedSkipSummary,
} from './ibkr-flex.types';

export interface ParseIbkrActivityOptions {
  reportTimezone: string;
  now?: Date;
}

type RawAttrs = Record<string, string>;

interface RawNode {
  [key: string]: unknown;
}

interface ParsedDate {
  instant: Date;
  dateOnly: boolean;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
  trimValues: true,
});

const IBKR_DATETIME_PATTERN =
  /^(\d{4})(\d{2})(\d{2})(?:;(\d{2})(\d{2})(\d{2}))?$/;

function decodePredefinedXmlEntities(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos);/g,
    (_, entity: string): string => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return `&${entity};`;
      }
    },
  );
}

function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function toAttrs(node: unknown): RawAttrs {
  if (!node || typeof node !== 'object') return {};
  const attrs: RawAttrs = {};
  for (const [k, v] of Object.entries(node as RawNode)) {
    if (typeof v === 'string') {
      attrs[k] = decodePredefinedXmlEntities(v);
    }
  }
  return attrs;
}

function attr(attrs: RawAttrs, key: string): string {
  return (attrs[key] ?? '').trim();
}

function realOrderId(attrs: RawAttrs): string {
  const id = attr(attrs, 'ibOrderID');
  return id && id !== '0' ? id : '';
}

function parseDecimal(raw: string): Decimal | null {
  if (!raw || !isPlainDecimalString(raw)) return null;
  try {
    const d = new Decimal(raw);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

function recordUnsupported(summary: UnsupportedSkipSummary, key: string): void {
  summary.total += 1;
  summary.breakdown[key] = (summary.breakdown[key] ?? 0) + 1;
}

function parseIbkrDate(raw: string, reportTimezone: string): ParsedDate | null {
  const trimmed = raw.trim();
  const match = IBKR_DATETIME_PATTERN.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (match[4] === undefined) {
    // Date-only rows anchor at 12:00:00Z so UTC and ±12 local days align (ADR-20).
    const instant = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    if (
      instant.getUTCFullYear() !== year ||
      instant.getUTCMonth() !== month - 1 ||
      instant.getUTCDate() !== day
    ) {
      return null;
    }
    return { instant, dateOnly: true };
  }

  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) return null;

  const parts = { year, month, day, hour, minute, second, ms: 0 };
  const instant = instantFromZoneParts(parts, reportTimezone);
  const roundTrip = partsInZone(instant, reportTimezone);
  if (
    roundTrip.year !== year ||
    roundTrip.month !== month ||
    roundTrip.day !== day
  ) {
    return null;
  }
  return { instant, dateOnly: false };
}

function isFutureDate(parsed: ParsedDate, now: Date): boolean {
  if (parsed.dateOnly) {
    return parsed.instant.toISOString().slice(0, 10) > todayUtcDay(now);
  }
  return parsed.instant.getTime() > now.getTime();
}

function normalizeCurrencyAndScale(
  amount: Decimal,
  rawCurrency: string,
): { amount: Decimal; currency: string } {
  if (isPenceQuote(rawCurrency)) {
    return {
      amount: amount.div(PENCE_PER_POUND),
      currency: 'GBP',
    };
  }
  return {
    amount,
    currency: rawCurrency.toUpperCase(),
  };
}

function buildRawPayload(rows: RawAttrs[]): IbkrRawPayload {
  return rows.length === 1 ? { ...rows[0] } : { fills: rows };
}

function tradeGroupKey(attrs: RawAttrs): {
  key: string;
  rawId: string;
  externalId: string;
} | null {
  const orderId = realOrderId(attrs);
  if (orderId) {
    return {
      key: `order:${orderId}`,
      rawId: orderId,
      externalId: `ibkr:order:${orderId}`,
    };
  }
  const execId = attr(attrs, 'ibExecID');
  if (execId) {
    return {
      key: `exec:${execId}`,
      rawId: execId,
      externalId: `ibkr:exec:${execId}`,
    };
  }
  const tradeId = attr(attrs, 'tradeID');
  if (tradeId) {
    return {
      key: `trade:${tradeId}`,
      rawId: tradeId,
      externalId: `ibkr:trade:${tradeId}`,
    };
  }
  return null;
}

function fxGroupKey(attrs: RawAttrs): {
  key: string;
  externalId: string;
} | null {
  const orderId = realOrderId(attrs);
  if (orderId) {
    return { key: `fx:${orderId}`, externalId: `ibkr:fx:${orderId}` };
  }
  const txnId = attr(attrs, 'transactionID');
  if (txnId) {
    return { key: `fx:${txnId}`, externalId: `ibkr:fx:${txnId}` };
  }
  const tradeId = attr(attrs, 'tradeID');
  if (tradeId) {
    return { key: `fx:${tradeId}`, externalId: `ibkr:fx:${tradeId}` };
  }
  return null;
}

function feeExternalIdFor(
  rawId: string,
  currency: string,
  multipleCurrencies: boolean,
): string {
  return multipleCurrencies
    ? `ibkr:fee:${rawId}:${currency}`
    : `ibkr:fee:${rawId}`;
}

function processStockTradeGroup(
  rawId: string,
  externalId: string,
  rows: RawAttrs[],
  reportTimezone: string,
  now: Date,
  unsupported: UnsupportedSkipSummary,
): ParsedIbkrActivityItem[] {
  const first = rows[0];
  const rawSide = attr(first, 'buySell').toUpperCase();
  if (rawSide !== 'BUY' && rawSide !== 'SELL') {
    recordUnsupported(unsupported, `BUY_SELL:${rawSide || 'UNKNOWN'}`);
    return [];
  }
  const rawCurrency = attr(first, 'currency');
  if (!rawCurrency) {
    recordUnsupported(unsupported, 'MISSING_CURRENCY');
    return [];
  }
  const rawSymbol = attr(first, 'symbol').toUpperCase();
  if (!rawSymbol) {
    recordUnsupported(unsupported, 'MISSING_SYMBOL');
    return [];
  }
  const tradeCurrency = normalizeCurrencyAndScale(ZERO, rawCurrency).currency;
  const symbol = normalizeNumericTicker(rawSymbol);

  let totalQty = ZERO;
  let notional = ZERO;
  let sameCurrNetCost = ZERO;
  const foreignNetCostByCurrency = new Map<string, Decimal>();
  let earliestDate: Date | null = null;
  let anyFuture = false;

  for (const row of rows) {
    const rowSide = attr(row, 'buySell').toUpperCase();
    const rowSymbolRaw = attr(row, 'symbol').toUpperCase();
    const rowCurrencyRaw = attr(row, 'currency');
    const rowCurrency = rowCurrencyRaw
      ? normalizeCurrencyAndScale(ZERO, rowCurrencyRaw).currency
      : '';
    if (
      rowSide !== rawSide ||
      normalizeNumericTicker(rowSymbolRaw) !== symbol ||
      rowCurrency !== tradeCurrency
    ) {
      recordUnsupported(unsupported, 'INCONSISTENT_ORDER_GROUP');
      return [];
    }

    const qty = parseDecimal(attr(row, 'quantity'));
    const price = parseDecimal(attr(row, 'tradePrice'));
    if (!qty || qty.isZero()) {
      recordUnsupported(unsupported, 'INVALID_QUANTITY');
      return [];
    }
    if (
      (rawSide === 'BUY' && qty.isNegative()) ||
      (rawSide === 'SELL' && qty.isPositive())
    ) {
      recordUnsupported(unsupported, 'REVERSAL_OR_SIGN_MISMATCH');
      return [];
    }
    if (!price || price.isNegative()) {
      recordUnsupported(unsupported, 'INVALID_TRADE_PRICE');
      return [];
    }
    const rowDateRaw = attr(row, 'dateTime') || attr(row, 'tradeDate');
    const rowDate = parseIbkrDate(rowDateRaw, reportTimezone);
    if (!rowDate) {
      recordUnsupported(unsupported, 'INVALID_DATE');
      return [];
    }
    if (!earliestDate || rowDate.instant.getTime() < earliestDate.getTime()) {
      earliestDate = rowDate.instant;
    }
    if (isFutureDate(rowDate, now)) {
      anyFuture = true;
    }

    const absQty = qty.abs();
    totalQty = totalQty.plus(absQty);
    notional = notional.plus(absQty.mul(price));

    const commRaw = attr(row, 'ibCommission');
    if (commRaw) {
      const comm = parseDecimal(commRaw);
      if (!comm) {
        recordUnsupported(unsupported, 'INVALID_COMMISSION');
        return [];
      }
      if (!comm.isZero()) {
        const commCurrRaw = attr(row, 'ibCommissionCurrency') || rowCurrencyRaw;
        // IBKR reports fee charges as negative and rebates as positive.
        const scaledComm = normalizeCurrencyAndScale(comm.neg(), commCurrRaw);
        if (scaledComm.currency === tradeCurrency) {
          sameCurrNetCost = sameCurrNetCost.plus(scaledComm.amount);
        } else {
          const prev =
            foreignNetCostByCurrency.get(scaledComm.currency) ?? ZERO;
          foreignNetCostByCurrency.set(
            scaledComm.currency,
            prev.plus(scaledComm.amount),
          );
        }
      }
    }
  }

  if (!earliestDate || totalQty.isZero()) {
    recordUnsupported(unsupported, 'INVALID_QUANTITY');
    return [];
  }

  const rawVwap = notional.div(totalQty);
  const scaledPrice = normalizeCurrencyAndScale(rawVwap, rawCurrency);
  const tradeFees = sameCurrNetCost.isNegative() ? ZERO : sameCurrNetCost;
  const description = attr(first, 'description') || null;
  const isoDate = earliestDate.toISOString();
  const validationErrors: BrokerValidationErrorCode[] = anyFuture
    ? [BrokerValidationError.FUTURE_DATE]
    : [];

  const tradeDraft: StagedTradeDraft = {
    recordKind: 'TRADE',
    date: isoDate,
    symbol,
    listingExchange: attr(first, 'listingExchange') || null,
    isin: attr(first, 'isin') || null,
    conid: attr(first, 'conid') || null,
    description,
    side: rawSide,
    quantity: serializeDecimal(totalQty),
    price: serializeDecimal(scaledPrice.amount),
    fees: serializeDecimal(tradeFees),
    currency: scaledPrice.currency,
    remarks: description,
  };

  const results: ParsedIbkrActivityItem[] = [
    {
      externalId,
      recordKind: 'TRADE',
      draft: tradeDraft,
      rawPayload: buildRawPayload(rows),
      validationErrors,
    },
  ];

  const companionEntries: Array<{
    currency: string;
    type: 'COST' | 'PROFIT';
    amount: Decimal;
  }> = [];
  if (sameCurrNetCost.isNegative()) {
    companionEntries.push({
      currency: tradeCurrency,
      type: 'PROFIT',
      amount: sameCurrNetCost.abs(),
    });
  }
  for (const [currency, netCost] of foreignNetCostByCurrency) {
    if (netCost.isZero()) continue;
    companionEntries.push({
      currency,
      type: netCost.isPositive() ? 'COST' : 'PROFIT',
      amount: netCost.abs(),
    });
  }

  const multipleCompanions = companionEntries.length > 1;
  for (const entry of companionEntries) {
    const feeDraft: StagedCashflowDraft = {
      recordKind: 'CASHFLOW',
      date: isoDate,
      type: entry.type,
      amount: serializeDecimal(entry.amount),
      currency: entry.currency,
      symbol,
      description,
      remarks:
        entry.type === 'PROFIT'
          ? `Commission rebate for ${symbol} (${externalId})`
          : `Commission for ${symbol} (${externalId})`,
    };
    results.push({
      externalId: feeExternalIdFor(rawId, entry.currency, multipleCompanions),
      recordKind: 'CASHFLOW',
      draft: feeDraft,
      rawPayload: buildRawPayload(rows),
      validationErrors: [...validationErrors],
    });
  }

  return results;
}

function processFxGroup(
  externalId: string,
  rows: RawAttrs[],
  reportTimezone: string,
  now: Date,
  unsupported: UnsupportedSkipSummary,
): ParsedIbkrActivityItem[] {
  const first = rows[0];
  const rawPair = attr(first, 'symbol').toUpperCase();
  const pairParts = rawPair.split('.');
  if (pairParts.length !== 2 || !pairParts[0] || !pairParts[1]) {
    recordUnsupported(unsupported, 'INVALID_FX_SYMBOL');
    return [];
  }
  const [baseCurrency, quoteCurrency] = pairParts;
  const rawSide = attr(first, 'buySell').toUpperCase();
  if (rawSide !== 'BUY' && rawSide !== 'SELL') {
    recordUnsupported(unsupported, `BUY_SELL:${rawSide || 'UNKNOWN'}`);
    return [];
  }

  let totalAbsQty = ZERO;
  let totalAbsProceeds = ZERO;
  const netCostByCurrency = new Map<string, Decimal>();
  let earliestDate: Date | null = null;
  let anyFuture = false;

  for (const row of rows) {
    if (
      attr(row, 'buySell').toUpperCase() !== rawSide ||
      attr(row, 'symbol').toUpperCase() !== rawPair
    ) {
      recordUnsupported(unsupported, 'INCONSISTENT_ORDER_GROUP');
      return [];
    }
    const qty = parseDecimal(attr(row, 'quantity'));
    const proceeds = parseDecimal(attr(row, 'proceeds'));
    if (!qty || qty.isZero() || !proceeds || proceeds.isZero()) {
      recordUnsupported(unsupported, 'INVALID_FX_AMOUNT');
      return [];
    }
    if (
      (rawSide === 'BUY' && (qty.isNegative() || proceeds.isPositive())) ||
      (rawSide === 'SELL' && (qty.isPositive() || proceeds.isNegative()))
    ) {
      recordUnsupported(unsupported, 'REVERSAL_OR_SIGN_MISMATCH');
      return [];
    }
    const rowDateRaw = attr(row, 'dateTime') || attr(row, 'tradeDate');
    const rowDate = parseIbkrDate(rowDateRaw, reportTimezone);
    if (!rowDate) {
      recordUnsupported(unsupported, 'INVALID_DATE');
      return [];
    }
    if (!earliestDate || rowDate.instant.getTime() < earliestDate.getTime()) {
      earliestDate = rowDate.instant;
    }
    if (isFutureDate(rowDate, now)) {
      anyFuture = true;
    }

    totalAbsQty = totalAbsQty.plus(qty.abs());
    totalAbsProceeds = totalAbsProceeds.plus(proceeds.abs());

    const commRaw = attr(row, 'ibCommission');
    if (commRaw) {
      const comm = parseDecimal(commRaw);
      if (!comm) {
        recordUnsupported(unsupported, 'INVALID_COMMISSION');
        return [];
      }
      if (!comm.isZero()) {
        const commCurrRaw =
          attr(row, 'ibCommissionCurrency') ||
          (rawSide === 'BUY' ? quoteCurrency : baseCurrency);
        const scaledComm = normalizeCurrencyAndScale(comm.neg(), commCurrRaw);
        const prev = netCostByCurrency.get(scaledComm.currency) ?? ZERO;
        netCostByCurrency.set(
          scaledComm.currency,
          prev.plus(scaledComm.amount),
        );
      }
    }
  }

  if (!earliestDate) {
    recordUnsupported(unsupported, 'INVALID_DATE');
    return [];
  }

  const fromCurrency = rawSide === 'BUY' ? quoteCurrency : baseCurrency;
  const fromAmount = rawSide === 'BUY' ? totalAbsProceeds : totalAbsQty;
  const toCurrency = rawSide === 'BUY' ? baseCurrency : quoteCurrency;
  const toAmount = rawSide === 'BUY' ? totalAbsQty : totalAbsProceeds;
  const nonZeroCosts = [...netCostByCurrency.entries()].filter(
    ([, amount]) => !amount.isZero(),
  );
  const primaryEntry =
    nonZeroCosts.find(
      ([curr, amt]) => curr === fromCurrency && amt.isPositive(),
    ) ?? nonZeroCosts.find(([, amt]) => amt.isPositive());

  const transactionCostCurrency = primaryEntry ? primaryEntry[0] : fromCurrency;
  const transactionCost = primaryEntry ? primaryEntry[1] : ZERO;
  const isoDate = earliestDate.toISOString();
  const description = attr(first, 'description') || null;
  const validationErrors: BrokerValidationErrorCode[] = anyFuture
    ? [BrokerValidationError.FUTURE_DATE]
    : [];

  const draft: StagedFxConversionDraft = {
    recordKind: 'FX_CONVERSION',
    date: isoDate,
    fromCurrency,
    fromAmount: serializeDecimal(fromAmount),
    toCurrency,
    toAmount: serializeDecimal(toAmount),
    transactionCost: serializeDecimal(transactionCost),
    transactionCostCurrency,
    remarks: description,
  };

  const results: ParsedIbkrActivityItem[] = [
    {
      externalId,
      recordKind: 'FX_CONVERSION',
      draft,
      rawPayload: buildRawPayload(rows),
      validationErrors,
    },
  ];

  const extras = nonZeroCosts.filter(([curr]) => curr !== primaryEntry?.[0]);
  const rawFxId = externalId.slice('ibkr:fx:'.length);
  const multipleExtras = extras.length > 1;
  for (const [currency, netCost] of extras) {
    const isCost = netCost.isPositive();
    const feeDraft: StagedCashflowDraft = {
      recordKind: 'CASHFLOW',
      date: isoDate,
      type: isCost ? 'COST' : 'PROFIT',
      amount: serializeDecimal(netCost.abs()),
      currency,
      symbol: null,
      description,
      remarks: isCost
        ? `FX commission (${externalId})`
        : `FX commission rebate (${externalId})`,
    };
    results.push({
      externalId: feeExternalIdFor(`fx:${rawFxId}`, currency, multipleExtras),
      recordKind: 'CASHFLOW',
      draft: feeDraft,
      rawPayload: buildRawPayload(rows),
      validationErrors: [...validationErrors],
    });
  }

  return results;
}

function processTradesSection(
  tradesNode: unknown,
  reportTimezone: string,
  now: Date,
  items: ParsedIbkrActivityItem[],
  unsupported: UnsupportedSkipSummary,
): void {
  if (!tradesNode || typeof tradesNode !== 'object') return;
  const section = tradesNode as RawNode;

  const executionRows = toArray(section.Trade)
    .map(toAttrs)
    .filter((attrs) => {
      const lod = attr(attrs, 'levelOfDetail').toUpperCase();
      return !lod || lod === 'EXECUTION';
    });

  const executionOrderIds = new Set<string>();
  for (const row of executionRows) {
    const orderId = realOrderId(row);
    if (orderId) executionOrderIds.add(orderId);
  }

  const orderOnlyRows = toArray(section.Order)
    .map(toAttrs)
    .filter((attrs) => {
      const lod = attr(attrs, 'levelOfDetail').toUpperCase();
      if (lod && lod !== 'ORDER') return false;
      const orderId = realOrderId(attrs);
      return !orderId || !executionOrderIds.has(orderId);
    });

  const stockGroups = new Map<
    string,
    { rawId: string; externalId: string; rows: RawAttrs[] }
  >();
  const fxGroups = new Map<string, { externalId: string; rows: RawAttrs[] }>();

  for (const row of [...executionRows, ...orderOnlyRows]) {
    const category = attr(row, 'assetCategory').toUpperCase();
    if (category === 'STK') {
      const keyInfo = tradeGroupKey(row);
      if (!keyInfo) {
        recordUnsupported(unsupported, 'MISSING_ORDER_ID');
        continue;
      }
      const existing = stockGroups.get(keyInfo.key);
      if (existing) {
        existing.rows.push(row);
      } else {
        stockGroups.set(keyInfo.key, {
          rawId: keyInfo.rawId,
          externalId: keyInfo.externalId,
          rows: [row],
        });
      }
    } else if (category === 'CASH') {
      const keyInfo = fxGroupKey(row);
      if (!keyInfo) {
        recordUnsupported(unsupported, 'MISSING_FX_ID');
        continue;
      }
      const existing = fxGroups.get(keyInfo.key);
      if (existing) {
        existing.rows.push(row);
      } else {
        fxGroups.set(keyInfo.key, {
          externalId: keyInfo.externalId,
          rows: [row],
        });
      }
    } else {
      recordUnsupported(unsupported, `ASSET_CATEGORY:${category || 'UNKNOWN'}`);
    }
  }

  for (const group of stockGroups.values()) {
    items.push(
      ...processStockTradeGroup(
        group.rawId,
        group.externalId,
        group.rows,
        reportTimezone,
        now,
        unsupported,
      ),
    );
  }
  for (const group of fxGroups.values()) {
    items.push(
      ...processFxGroup(
        group.externalId,
        group.rows,
        reportTimezone,
        now,
        unsupported,
      ),
    );
  }
}

function processCashTransactionsSection(
  cashNode: unknown,
  reportTimezone: string,
  now: Date,
  items: ParsedIbkrActivityItem[],
  unsupported: UnsupportedSkipSummary,
): void {
  if (!cashNode || typeof cashNode !== 'object') return;
  const section = cashNode as RawNode;

  for (const node of toArray(section.CashTransaction)) {
    const row = toAttrs(node);
    const lod = attr(row, 'levelOfDetail').toUpperCase();
    const accountId = attr(row, 'accountId');
    if (lod === 'SUMMARY' || accountId === '-') {
      continue;
    }
    const txnId = attr(row, 'transactionID');
    if (!txnId) {
      recordUnsupported(unsupported, 'MISSING_TRANSACTION_ID');
      continue;
    }

    const typeRaw = attr(row, 'type');
    const amountRaw = parseDecimal(attr(row, 'amount'));
    const currencyRaw = attr(row, 'currency');
    const dateRaw = attr(row, 'dateTime') || attr(row, 'settleDate');
    const date = parseIbkrDate(dateRaw, reportTimezone);

    if (!amountRaw || !currencyRaw || !date) {
      recordUnsupported(
        unsupported,
        !date
          ? 'INVALID_DATE'
          : !currencyRaw
            ? 'MISSING_CURRENCY'
            : 'INVALID_AMOUNT',
      );
      continue;
    }

    const scaled = normalizeCurrencyAndScale(amountRaw, currencyRaw);
    const rawSymbol = attr(row, 'symbol').toUpperCase();
    const symbol = rawSymbol ? normalizeNumericTicker(rawSymbol) : null;
    const description = attr(row, 'description') || null;
    const externalId = `ibkr:cash:${txnId}`;
    const validationErrors: BrokerValidationErrorCode[] = isFutureDate(
      date,
      now,
    )
      ? [BrokerValidationError.FUTURE_DATE]
      : [];
    const isoDate = date.instant.toISOString();

    if (typeRaw === 'Dividends' || typeRaw === 'Payment In Lieu Of Dividends') {
      if (scaled.amount.lte(ZERO)) {
        recordUnsupported(unsupported, `DIVIDEND_NON_POSITIVE:${typeRaw}`);
        continue;
      }
      if (!symbol) {
        recordUnsupported(unsupported, 'DIVIDEND_MISSING_SYMBOL');
        continue;
      }
      const draft: StagedDividendDraft = {
        recordKind: 'DIVIDEND',
        date: isoDate,
        symbol,
        description,
        amount: serializeDecimal(scaled.amount),
        currency: scaled.currency,
        remarks: description,
      };
      items.push({
        externalId,
        recordKind: 'DIVIDEND',
        draft,
        rawPayload: row,
        validationErrors,
      });
      continue;
    }

    if (scaled.amount.isZero()) {
      recordUnsupported(unsupported, 'ZERO_CASH_AMOUNT');
      continue;
    }

    let cashflowType: BrokerCashflowType | null = null;
    let remarks: string | null = description;

    switch (typeRaw) {
      case 'Withholding Tax':
        cashflowType = scaled.amount.isPositive() ? 'PROFIT' : 'COST';
        remarks = [symbol, description].filter(Boolean).join(' — ') || null;
        break;
      case 'Deposits/Withdrawals':
        cashflowType = scaled.amount.isPositive() ? 'DEPOSIT' : 'WITHDRAWAL';
        break;
      case 'Broker Interest Received':
      case 'Broker Interest Paid':
      case 'Other Fees':
        cashflowType = scaled.amount.isPositive() ? 'PROFIT' : 'COST';
        break;
      default:
        recordUnsupported(unsupported, `CASH_TYPE:${typeRaw || 'UNKNOWN'}`);
        continue;
    }

    const draft: StagedCashflowDraft = {
      recordKind: 'CASHFLOW',
      date: isoDate,
      type: cashflowType,
      amount: serializeDecimal(scaled.amount.abs()),
      currency: scaled.currency,
      symbol,
      description,
      remarks,
    };
    items.push({
      externalId,
      recordKind: 'CASHFLOW',
      draft,
      rawPayload: row,
      validationErrors,
    });
  }
}

export function parseIbkrActivityXml(
  xml: string,
  opts: ParseIbkrActivityOptions,
): ParsedIbkrActivity {
  const valid = XMLValidator.validate(xml);
  if (valid !== true) {
    throw new Error(`Malformed IBKR Flex XML: ${valid.err.msg}`);
  }
  const parsed = xmlParser.parse(xml) as {
    FlexQueryResponse?: {
      FlexStatements?: {
        FlexStatement?: RawNode | RawNode[];
      };
    };
  };
  const root = parsed?.FlexQueryResponse;
  if (!root || typeof root !== 'object') {
    throw new Error('Missing FlexQueryResponse root element');
  }

  const now = opts.now ?? new Date();
  const statements = toArray(root.FlexStatements?.FlexStatement);
  const firstAttrs = statements.length > 0 ? toAttrs(statements[0]) : {};
  const items: ParsedIbkrActivityItem[] = [];
  const unsupported: UnsupportedSkipSummary = { total: 0, breakdown: {} };

  for (const statement of statements) {
    if (!statement || typeof statement !== 'object') continue;
    processTradesSection(
      statement.Trades,
      opts.reportTimezone,
      now,
      items,
      unsupported,
    );
    processCashTransactionsSection(
      statement.CashTransactions,
      opts.reportTimezone,
      now,
      items,
      unsupported,
    );
  }

  items.sort((a, b) => {
    if (a.draft.date !== b.draft.date) {
      return a.draft.date < b.draft.date ? -1 : 1;
    }
    if (a.externalId === b.externalId) return 0;
    return a.externalId < b.externalId ? -1 : 1;
  });

  return {
    accountId: attr(firstAttrs, 'accountId') || null,
    fromDate: attr(firstAttrs, 'fromDate') || null,
    toDate: attr(firstAttrs, 'toDate') || null,
    items,
    unsupported,
  };
}
