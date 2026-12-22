import { readFileSync } from 'fs';
import { join } from 'path';
import { Decimal } from '../../common/decimal';
import { BrokerValidationError } from '../broker-sync.constants';
import { parseIbkrActivityXml } from './ibkr-flex-xml.parser';

const FIXTURE_XML = readFileSync(
  join(__dirname, '__fixtures__', 'synthetic-activity.xml'),
  'utf8',
);
const FIXED_NOW = new Date('2026-06-01T00:00:00.000Z');

describe('parseIbkrActivityXml', () => {
  it('replays the synthetic fixture with exact decimal math, deduplication, and skip counts', () => {
    const parsed = parseIbkrActivityXml(FIXTURE_XML, {
      reportTimezone: 'America/New_York',
      now: FIXED_NOW,
    });

    expect(parsed.accountId).toBe('U0000000');
    expect(parsed.fromDate).toBe('20250101');
    expect(parsed.toDate).toBe('20261231');

    const byId = new Map(parsed.items.map((item) => [item.externalId, item]));
    expect(parsed.items).toHaveLength(17);
    expect(byId.size).toBe(17);

    const multiFill = byId.get('ibkr:order:100001');
    expect(multiFill?.draft.recordKind).toBe('TRADE');
    if (multiFill?.draft.recordKind === 'TRADE') {
      const expectedVwap = new Decimal('1.0000')
        .mul('100.00')
        .plus(new Decimal('0.7493').mul('102.00'))
        .div('1.7493')
        .toDecimalPlaces(20, Decimal.ROUND_HALF_UP)
        .toFixed();
      expect(multiFill.draft.side).toBe('BUY');
      expect(multiFill.draft.quantity).toBe('1.7493');
      expect(multiFill.draft.price).toBe(expectedVwap);
      expect(multiFill.draft.fees).toBe('1.5');
      expect(multiFill.draft.date).toBe('2025-06-10T13:30:00.000Z');
      expect(multiFill.draft.listingExchange).toBe('NASDAQ');
    }

    const orderOnly = byId.get('ibkr:order:100002');
    expect(orderOnly?.draft).toMatchObject({
      recordKind: 'TRADE',
      symbol: '1329.T',
      listingExchange: 'TSEJ',
      side: 'SELL',
      quantity: '10',
      price: '2450',
      fees: '150',
      currency: 'JPY',
      date: '2025-01-16T01:30:00.000Z',
    });

    expect(byId.get('ibkr:order:100003')?.draft).toMatchObject({
      recordKind: 'TRADE',
      symbol: 'FAKE',
      fees: '0',
      currency: 'USD',
    });
    expect(byId.get('ibkr:fee:100003')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '18.5',
      currency: 'HKD',
      symbol: 'FAKE',
    });

    expect(byId.get('ibkr:order:100004')?.draft).toMatchObject({
      recordKind: 'TRADE',
      symbol: 'BRTL.L',
      price: '25.5',
      fees: '1.25',
      currency: 'GBP',
    });

    expect(byId.get('ibkr:order:100005')?.draft).toMatchObject({
      recordKind: 'TRADE',
      symbol: '700.HK',
      date: '2025-04-01T12:00:00.000Z',
    });

    expect(byId.get('ibkr:order:100006')?.validationErrors).toEqual([
      BrokerValidationError.FUTURE_DATE,
    ]);

    expect(byId.get('ibkr:fx:200001')?.draft).toMatchObject({
      recordKind: 'FX_CONVERSION',
      fromCurrency: 'HKD',
      fromAmount: '44999.9782752',
      toCurrency: 'USD',
      toAmount: '5745.48',
      transactionCost: '15.6566',
      transactionCostCurrency: 'HKD',
    });
    expect(byId.get('ibkr:fx:200002')?.draft).toMatchObject({
      recordKind: 'FX_CONVERSION',
      fromCurrency: 'EUR',
      fromAmount: '100',
      toCurrency: 'USD',
      toAmount: '110',
      transactionCost: '0',
      transactionCostCurrency: 'EUR',
    });

    expect(byId.get('ibkr:cash:C-1001')?.draft).toMatchObject({
      recordKind: 'DIVIDEND',
      symbol: 'ACME',
      amount: '12.34',
      currency: 'USD',
      date: '2025-06-20T12:00:00.000Z',
    });
    expect(byId.has('ibkr:cash:C-NOISE')).toBe(false);
    expect(byId.get('ibkr:cash:C-1002')?.draft).toMatchObject({
      recordKind: 'DIVIDEND',
      symbol: 'FAKE',
      amount: '5.5',
    });
    expect(byId.get('ibkr:cash:C-1003')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '3.7',
      remarks: 'ACME — US TAX',
    });
    expect(byId.get('ibkr:cash:C-1004')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'DEPOSIT',
      amount: '10000',
    });
    expect(byId.get('ibkr:cash:C-1005')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'WITHDRAWAL',
      amount: '2500',
    });
    expect(byId.get('ibkr:cash:C-1006')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'PROFIT',
      amount: '4.25',
    });
    expect(byId.get('ibkr:cash:C-1007')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '1.1',
    });
    expect(byId.get('ibkr:cash:C-1008')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '10',
    });

    expect(parsed.unsupported).toEqual({
      total: 3,
      breakdown: {
        'ASSET_CATEGORY:OPT': 1,
        'ASSET_CATEGORY:FUT': 1,
        'CASH_TYPE:Commission Adjustments': 1,
      },
    });
  });

  it('rejects malformed XML and missing FlexQueryResponse root', () => {
    expect(() =>
      parseIbkrActivityXml('<FlexQueryResponse>', {
        reportTimezone: 'America/New_York',
      }),
    ).toThrow(/Malformed IBKR Flex XML/);

    expect(() =>
      parseIbkrActivityXml('<OtherRoot />', {
        reportTimezone: 'America/New_York',
      }),
    ).toThrow(/Missing FlexQueryResponse/);
  });

  it('decodes predefined XML entities without expanding custom entities', () => {
    const xxe =
      '<!DOCTYPE foo [<!ENTITY secret "EXPANDED">]>' +
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U0000000">' +
      '<CashTransactions>' +
      '<CashTransaction accountId="U0000000" currency="USD" amount="-1" type="Other Fees" description="S&amp;P &quot;Pro&quot; A&apos;B &amp;lt;x&amp;gt; &secret;" dateTime="20250101" transactionID="C-ENT" levelOfDetail="DETAIL" />' +
      '</CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>';

    const parsed = parseIbkrActivityXml(xxe, {
      reportTimezone: 'UTC',
      now: FIXED_NOW,
    });
    expect(parsed.items[0]?.draft).toMatchObject({
      description: 'S&P "Pro" A\'B &lt;x&gt; &secret;',
    });
  });

  it('treats ibOrderID="0" as absent so unrelated trades and order rows never collide', () => {
    const xml =
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U0000000">' +
      '<Trades>' +
      '<Trade assetCategory="STK" symbol="AAA" currency="USD" buySell="BUY" ibOrderID="0" ibExecID="EX-A" dateTime="20250101;100000" quantity="1" tradePrice="10" />' +
      '<Trade assetCategory="STK" symbol="BBB" currency="USD" buySell="BUY" ibOrderID="0" ibExecID="EX-B" dateTime="20250101;100500" quantity="2" tradePrice="20" />' +
      '<Order assetCategory="STK" symbol="CCC" currency="USD" buySell="BUY" ibOrderID="0" tradeID="TR-C" dateTime="20250101;101000" quantity="3" tradePrice="30" levelOfDetail="ORDER" />' +
      '</Trades></FlexStatement></FlexStatements></FlexQueryResponse>';

    const parsed = parseIbkrActivityXml(xml, {
      reportTimezone: 'UTC',
      now: FIXED_NOW,
    });
    expect(parsed.items.map((i) => i.externalId)).toEqual([
      'ibkr:exec:EX-A',
      'ibkr:exec:EX-B',
      'ibkr:trade:TR-C',
    ]);
  });

  it('handles GBX+GBP commission merge, normalized foreign fee merge, and rebates', () => {
    const xml =
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U0000000">' +
      '<Trades>' +
      // GBX trade with GBP commission keeps commission on the trade without double-dividing by 100.
      '<Trade assetCategory="STK" symbol="BRIT.L" currency="GBX" buySell="BUY" ibOrderID="5001" dateTime="20250102;100000" quantity="10" tradePrice="2000" ibCommission="-5" ibCommissionCurrency="GBP" />' +
      // Two fills with different casing of the same foreign commission currency merge into one item.
      '<Trade assetCategory="STK" symbol="USCO" currency="USD" buySell="BUY" ibOrderID="5002" dateTime="20250102;100000" quantity="1" tradePrice="100" ibCommission="-10" ibCommissionCurrency="hkd" />' +
      '<Trade assetCategory="STK" symbol="USCO" currency="USD" buySell="BUY" ibOrderID="5002" dateTime="20250102;100100" quantity="1" tradePrice="100" ibCommission="-5.5" ibCommissionCurrency="HKD" />' +
      // Net maker rebate emits trade fees="0" + PROFIT companion cashflow.
      '<Trade assetCategory="STK" symbol="MAKE" currency="USD" buySell="BUY" ibOrderID="5003" dateTime="20250102;100000" quantity="1" tradePrice="50" ibCommission="0.25" ibCommissionCurrency="USD" />' +
      '</Trades></FlexStatement></FlexStatements></FlexQueryResponse>';

    const parsed = parseIbkrActivityXml(xml, {
      reportTimezone: 'UTC',
      now: FIXED_NOW,
    });
    const byId = new Map(parsed.items.map((item) => [item.externalId, item]));
    expect(byId.get('ibkr:order:5001')?.draft).toMatchObject({
      price: '20',
      fees: '5',
      currency: 'GBP',
    });
    expect(byId.get('ibkr:fee:5002')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '15.5',
      currency: 'HKD',
    });
    expect(byId.get('ibkr:order:5003')?.draft).toMatchObject({ fees: '0' });
    expect(byId.get('ibkr:fee:5003')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'PROFIT',
      amount: '0.25',
      currency: 'USD',
    });
  });

  it('keeps multi-fill FX commission currencies separate instead of latching onto a 0 USD row', () => {
    const xml =
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U0000000">' +
      '<Trades>' +
      '<Trade assetCategory="CASH" symbol="USD.HKD" currency="HKD" buySell="BUY" ibOrderID="6001" dateTime="20250102;100000" quantity="100" proceeds="-780" ibCommission="0" ibCommissionCurrency="USD" />' +
      '<Trade assetCategory="CASH" symbol="USD.HKD" currency="HKD" buySell="BUY" ibOrderID="6001" dateTime="20250102;100100" quantity="100" proceeds="-780" ibCommission="-15" ibCommissionCurrency="HKD" />' +
      '<Trade assetCategory="CASH" symbol="EUR.USD" currency="USD" buySell="SELL" ibOrderID="6002" dateTime="20250102;100000" quantity="-100" proceeds="110" ibCommission="-2" ibCommissionCurrency="EUR" />' +
      '<Trade assetCategory="CASH" symbol="EUR.USD" currency="USD" buySell="SELL" ibOrderID="6002" dateTime="20250102;100100" quantity="-100" proceeds="110" ibCommission="-3" ibCommissionCurrency="USD" />' +
      '</Trades></FlexStatement></FlexStatements></FlexQueryResponse>';

    const parsed = parseIbkrActivityXml(xml, {
      reportTimezone: 'UTC',
      now: FIXED_NOW,
    });
    const byId = new Map(parsed.items.map((item) => [item.externalId, item]));
    expect(byId.get('ibkr:fx:6001')?.draft).toMatchObject({
      transactionCost: '15',
      transactionCostCurrency: 'HKD',
    });
    expect(byId.get('ibkr:fx:6002')?.draft).toMatchObject({
      transactionCost: '2',
      transactionCostCurrency: 'EUR',
    });
    expect(byId.get('ibkr:fee:fx:6002')?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'COST',
      amount: '3',
      currency: 'USD',
    });
  });

  it('handles positive withholding tax refunds, date-only same-day UTC, and invalid edge rows', () => {
    const morningUtc = new Date('2025-05-01T06:00:00.000Z');
    const xml =
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U0000000">' +
      '<Trades>' +
      // Scientific notation rejected safely (prevents decimal.js exponent DoS).
      '<Trade assetCategory="STK" symbol="DOS" currency="USD" buySell="BUY" ibExecID="EX-DOS" dateTime="20250501;010000" quantity="1e9000000" tradePrice="1" />' +
      // Reversal/sign mismatch and unparseable commission counted instead of fabricated.
      '<Trade assetCategory="STK" symbol="REV" currency="USD" buySell="BUY" ibExecID="EX-REV" dateTime="20250501;010000" quantity="-5" tradePrice="10" />' +
      '<Trade assetCategory="STK" symbol="BAD" currency="USD" buySell="BUY" ibExecID="EX-BAD" dateTime="20250501;010000" quantity="1" tradePrice="10" ibCommission="not-a-num" />' +
      // Inconsistent group rows rejected instead of merging under rows[0].
      '<Trade assetCategory="STK" symbol="MIX1" currency="USD" buySell="BUY" ibOrderID="7001" dateTime="20250501;010000" quantity="1" tradePrice="10" />' +
      '<Trade assetCategory="STK" symbol="MIX2" currency="USD" buySell="BUY" ibOrderID="7001" dateTime="20250501;010100" quantity="1" tradePrice="10" />' +
      '</Trades>' +
      '<CashTransactions>' +
      '<CashTransaction accountId="U0000000" currency="USD" amount="2.5" type="Withholding Tax" symbol="ACME" description="TAX REFUND" dateTime="20250501" transactionID="C-REFUND" levelOfDetail="DETAIL" />' +
      '<CashTransaction accountId="U0000000" currency="USD" amount="0" type="Other Fees" description="ZERO" dateTime="20250501" transactionID="C-ZERO" levelOfDetail="DETAIL" />' +
      '<CashTransaction accountId="U0000000" currency="USD" amount="-1" type="Other Fees" description="NO ID" dateTime="20250501" transactionID="" levelOfDetail="DETAIL" />' +
      '<CashTransaction accountId="U0000000" currency="USD" amount="-5" type="Dividends" symbol="ONE" dateTime="20250102" transactionID="C-REV" levelOfDetail="DETAIL" />' +
      '</CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>';

    const parsed = parseIbkrActivityXml(xml, {
      reportTimezone: 'UTC',
      now: morningUtc,
    });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.draft).toMatchObject({
      recordKind: 'CASHFLOW',
      type: 'PROFIT',
      amount: '2.5',
      date: '2025-05-01T12:00:00.000Z',
    });
    expect(parsed.items[0]?.validationErrors).toEqual([]);
    expect(parsed.unsupported).toEqual({
      total: 7,
      breakdown: {
        INVALID_QUANTITY: 1,
        REVERSAL_OR_SIGN_MISMATCH: 1,
        INVALID_COMMISSION: 1,
        INCONSISTENT_ORDER_GROUP: 1,
        ZERO_CASH_AMOUNT: 1,
        MISSING_TRANSACTION_ID: 1,
        'DIVIDEND_NON_POSITIVE:Dividends': 1,
      },
    });
  });
});
