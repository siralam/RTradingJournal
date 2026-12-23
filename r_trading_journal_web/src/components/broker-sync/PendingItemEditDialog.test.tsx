import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BrokerPendingItem, StagedTradeDraft } from '../../utils/api';
import {
  TARGET_AUTO_MATCH,
  TARGET_CREATE_NEW,
  buildPendingUpdatePayload,
  canonicalizeAndValidateDraftDecimals,
  deriveResetValuesFromRaw,
  initialFormValuesFromItem,
  type TargetPositionOption,
} from './brokerSyncFormat';

const updateMutateAsync = vi.fn();
const approveMutateAsync = vi.fn();
const dialogSuccess = vi.fn();
const dialogError = vi.fn();

vi.mock('../../hooks', () => ({
  useUpdateBrokerPendingItem: () => ({
    mutateAsync: updateMutateAsync,
    isPending: false,
  }),
  useApproveBrokerPendingItems: () => ({
    mutateAsync: approveMutateAsync,
    isPending: false,
  }),
}));

vi.mock('../DialogProvider', () => ({
  useDialog: () => ({
    success: dialogSuccess,
    error: dialogError,
    showDialog: vi.fn(),
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock('../TagSelector', () => ({
  TagSelector: ({
    value,
    onChange,
  }: {
    value: string[];
    onChange: (ids: string[]) => void;
  }) => (
    <button type="button" data-testid="clear-tags" onClick={() => onChange([])}>
      tags:{value.length}
    </button>
  ),
}));

import { PendingItemEditDialog } from './PendingItemEditDialog';

const POS_AAPL_USD: TargetPositionOption = {
  id: '11111111-1111-4111-8111-111111111111',
  ticker: 'AAPL',
  currency: 'USD',
  assetType: 'STOCK',
  isOpen: true,
  canonicalSymbol: 'AAPL',
};

const POS_BTC_USD: TargetPositionOption = {
  id: '77777777-7777-4777-8777-777777777777',
  ticker: 'BTC',
  currency: 'USD',
  assetType: 'CRYPTO',
  isOpen: true,
  canonicalSymbol: 'BTC',
};

const baseTradeDraft: StagedTradeDraft = {
  recordKind: 'TRADE',
  date: '2026-12-20T14:30:00.000Z',
  symbol: 'AAPL',
  listingExchange: 'NASDAQ',
  isin: null,
  conid: null,
  description: 'APPLE INC',
  side: 'BUY',
  quantity: '10',
  price: '190.5',
  fees: '1.25',
  currency: 'USD',
  remarks: 'Initial IBKR note',
  tags: ['55555555-5555-4555-8555-555555555555'],
};

const baseTradeItem: BrokerPendingItem = {
  id: '22222222-2222-4222-8222-222222222222',
  connectionId: '33333333-3333-4333-8333-333333333333',
  provider: 'IBKR',
  syncRunId: '44444444-4444-4444-8444-444444444444',
  externalId: 'ibkr:order:100',
  recordKind: 'TRADE',
  status: 'PENDING',
  rawPayload: {
    symbol: 'AAPL',
    currency: 'USD',
    buySell: 'BUY',
    quantity: '10',
    tradePrice: '190.5',
    ibCommission: '-1.25',
    ibCommissionCurrency: 'USD',
    dateTime: '20261220;093000',
    description: 'APPLE INC',
  },
  draftPayload: baseTradeDraft,
  targetMode: 'EXISTING_POSITION',
  targetPositionId: POS_AAPL_USD.id,
  newPositionGroupKey: null,
  validationErrors: [],
  committedEntityType: null,
  committedEntityId: null,
  resolvedAt: null,
  createdAt: '2026-12-20T14:35:00.000Z',
  updatedAt: '2026-12-20T14:35:00.000Z',
};

const dividendItem: BrokerPendingItem = {
  ...baseTradeItem,
  id: '66666666-6666-4666-8666-666666666666',
  externalId: 'ibkr:cash:200',
  recordKind: 'DIVIDEND',
  rawPayload: {
    symbol: 'AAPL',
    currency: 'USD',
    amount: '15.50',
    description: 'CASH DIVIDEND',
    dateTime: '20261220',
  },
  draftPayload: {
    recordKind: 'DIVIDEND',
    date: '2026-12-20T12:00:00.000Z',
    symbol: 'AAPL',
    description: 'CASH DIVIDEND',
    amount: '15.50',
    currency: 'USD',
    remarks: 'CASH DIVIDEND',
    tags: [],
  },
  targetMode: 'EXISTING_POSITION',
  targetPositionId: POS_AAPL_USD.id,
};

describe('buildPendingUpdatePayload (empty vs omitted contract)', () => {
  it('omits unchanged fields and sends empty object when nothing changed', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    expect(buildPendingUpdatePayload(baseTradeItem, values)).toEqual({});
  });

  it('sends remarks: null explicitly when cleared and omits unchanged remarks', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    values.remarks = '   ';
    expect(buildPendingUpdatePayload(baseTradeItem, values)).toEqual({
      draft: { remarks: null },
    });
  });

  it('sends tags: [] explicitly when all tags are removed', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    values.tags = [];
    expect(buildPendingUpdatePayload(baseTradeItem, values)).toEqual({
      draft: { tags: [] },
    });
  });

  it('sends CREATE_NEW with targetPositionId: null when switching a trade away from an existing position', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    values.targetChoice = TARGET_CREATE_NEW;
    values.targetDirty = true;
    expect(buildPendingUpdatePayload(baseTradeItem, values)).toEqual({
      targetMode: 'CREATE_NEW',
      targetPositionId: null,
    });
  });

  it('sends targetPositionId: null without targetMode when resetting a dividend to auto-match', () => {
    const values = initialFormValuesFromItem(dividendItem);
    values.targetChoice = TARGET_AUTO_MATCH;
    values.targetDirty = true;
    expect(buildPendingUpdatePayload(dividendItem, values)).toEqual({
      targetPositionId: null,
    });
  });

  it('omits target fields when symbol changes without a manual target override', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    values.symbol = 'msft';
    expect(buildPendingUpdatePayload(baseTradeItem, values)).toEqual({
      draft: { symbol: 'MSFT' },
    });
  });
});

describe('canonicalizeAndValidateDraftDecimals', () => {
  it('canonicalizes trailing dots and rejects empty, lone dot, or >30 decimal places', () => {
    const values = initialFormValuesFromItem(baseTradeItem);
    values.quantity = '10.';
    values.price = '0.';
    values.fees = '0';
    const ok = canonicalizeAndValidateDraftDecimals('TRADE', values);
    expect(ok.valid).toBe(true);
    expect(ok.normalized.quantity).toBe('10');
    expect(ok.normalized.price).toBe('0');

    expect(
      canonicalizeAndValidateDraftDecimals('TRADE', {
        ...values,
        quantity: '',
      }).valid,
    ).toBe(false);
    expect(
      canonicalizeAndValidateDraftDecimals('TRADE', {
        ...values,
        price: '.',
      }).valid,
    ).toBe(false);
    expect(
      canonicalizeAndValidateDraftDecimals('TRADE', {
        ...values,
        quantity: `1.${'1'.repeat(31)}`,
      }).valid,
    ).toBe(false);
  });
});

describe('deriveResetValuesFromRaw', () => {
  it('computes exact multi-fill VWAP (capped <= 20 dp), handles rebates, and scales GBX', () => {
    const gbxItem: BrokerPendingItem = {
      ...baseTradeItem,
      rawPayload: {
        fills: [
          {
            symbol: 'AZN',
            currency: 'gbx',
            buySell: 'BUY',
            quantity: '1',
            tradePrice: '10000',
            ibCommission: '-500',
            ibCommissionCurrency: 'GBX',
            dateTime: '20261220;100000',
          },
          {
            symbol: 'AZN',
            currency: 'GBX',
            buySell: 'BUY',
            quantity: '2',
            tradePrice: '10001',
            ibCommission: '100',
            ibCommissionCurrency: 'GBP',
            dateTime: '20261220;093000',
          },
        ],
      },
      draftPayload: {
        ...baseTradeDraft,
        symbol: 'AZN',
        currency: 'GBP',
        quantity: '999',
        price: '999',
        fees: '999',
      },
    };

    const reset = deriveResetValuesFromRaw(gbxItem, 'Europe/London');
    expect(reset.currency).toBe('GBP');
    expect(reset.quantity).toBe('3');
    expect(reset.price).toBe('100.00666666666666666667');
    expect(reset.fees).toBe('0');
    expect(reset.dateIso).toBe('2026-12-20T09:30:00.000Z');
  });

  it('scales GBX dividends, maps Withholding Tax refunds to PROFIT, and ignores companion fee raw rows', () => {
    const gbxDividend: BrokerPendingItem = {
      ...dividendItem,
      rawPayload: {
        symbol: '0700.HK',
        currency: 'GBX',
        amount: '2500',
        description: 'INTERIM DIV',
        settleDate: '20261219',
      },
    };
    const divReset = deriveResetValuesFromRaw(gbxDividend, 'UTC');
    expect(divReset.symbol).toBe('700.HK');
    expect(divReset.currency).toBe('GBP');
    expect(divReset.amount).toBe('25');
    expect(divReset.remarks).toBe('INTERIM DIV');
    expect(divReset.dateIso).toBe('2026-12-19T12:00:00.000Z');

    const taxRefund: BrokerPendingItem = {
      ...dividendItem,
      recordKind: 'CASHFLOW',
      rawPayload: {
        type: 'Withholding Tax',
        symbol: 'AAPL',
        currency: 'USD',
        amount: '4.5',
        description: 'TAX REFUND',
        dateTime: '20261219',
      },
      draftPayload: {
        recordKind: 'CASHFLOW',
        date: '2026-12-19T12:00:00.000Z',
        type: 'COST',
        amount: '4.5',
        currency: 'USD',
        symbol: 'AAPL',
        description: 'TAX REFUND',
        remarks: 'old',
      },
    };
    expect(deriveResetValuesFromRaw(taxRefund, 'UTC')).toMatchObject({
      type: 'PROFIT',
      amount: '4.5',
      remarks: 'AAPL — TAX REFUND',
    });

    const companionFee: BrokerPendingItem = {
      ...taxRefund,
      rawPayload: {
        fills: [{ symbol: 'AAPL', currency: 'USD', ibCommission: '-2.5' }],
      },
    };
    expect(deriveResetValuesFromRaw(companionFee, 'UTC')).toEqual({});
  });

  it('aggregates multi-fill FX conversions and defaults absent fee to 0', () => {
    const fxItem: BrokerPendingItem = {
      ...baseTradeItem,
      recordKind: 'FX_CONVERSION',
      rawPayload: {
        fills: [
          {
            symbol: 'USD.HKD',
            buySell: 'BUY',
            quantity: '100',
            proceeds: '-780',
            dateTime: '20261220;110000',
            description: 'FX LEG 1',
          },
          {
            symbol: 'USD.HKD',
            buySell: 'BUY',
            quantity: '50',
            proceeds: '-390',
            dateTime: '20261220;100000',
          },
        ],
      },
      draftPayload: {
        recordKind: 'FX_CONVERSION',
        date: '2026-12-20T10:00:00.000Z',
        fromCurrency: 'HKD',
        fromAmount: '999',
        toCurrency: 'USD',
        toAmount: '999',
        transactionCost: '15',
        transactionCostCurrency: 'HKD',
        remarks: 'edited',
      },
    };
    expect(deriveResetValuesFromRaw(fxItem, 'UTC')).toMatchObject({
      fromCurrency: 'HKD',
      fromAmount: '1170',
      toCurrency: 'USD',
      toAmount: '150',
      transactionCost: '0',
      transactionCostCurrency: 'HKD',
      remarks: 'FX LEG 1',
    });
  });
});

describe('PendingItemEditDialog', () => {
  beforeEach(() => {
    updateMutateAsync.mockReset();
    approveMutateAsync.mockReset();
    dialogSuccess.mockReset();
    dialogError.mockReset();
  });

  it('sends cleared remarks: null and cleared tags: [] on Save Draft', async () => {
    updateMutateAsync.mockResolvedValue({
      ...baseTradeItem,
      draftPayload: { ...baseTradeItem.draftPayload, remarks: null, tags: [] },
      validationErrors: [],
    });

    const onOpenChange = vi.fn();
    render(
      <PendingItemEditDialog
        open
        onOpenChange={onOpenChange}
        item={baseTradeItem}
        userTimezone="UTC"
        reportTimezone="America/New_York"
        tags={[]}
        positions={[POS_AAPL_USD]}
      />,
    );

    const remarksEl = document.getElementById(
      'bs-remarks',
    ) as HTMLTextAreaElement;
    expect(remarksEl.value).toBe('Initial IBKR note');
    fireEvent.change(remarksEl, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('clear-tags'));
    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveDraft' }),
    );

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: baseTradeItem.id,
      input: {
        draft: {
          remarks: null,
          tags: [],
        },
      },
    });
    expect(approveMutateAsync).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('updates diff baseline after a partial PATCH so reverting a field re-sends PATCH', async () => {
    const badDraftItem: BrokerPendingItem = {
      ...baseTradeItem,
      draftPayload: { ...baseTradeDraft, symbol: 'BADSYM' },
      validationErrors: ['INVALID_STOCK_SYMBOL'],
    };
    updateMutateAsync
      .mockResolvedValueOnce(badDraftItem)
      .mockResolvedValueOnce(baseTradeItem);
    approveMutateAsync.mockResolvedValue({
      approvedCount: 1,
      createdPositionCount: 0,
    });

    const onOpenChange = vi.fn();
    render(
      <PendingItemEditDialog
        open
        onOpenChange={onOpenChange}
        item={baseTradeItem}
        userTimezone="UTC"
        reportTimezone="America/New_York"
        tags={[]}
        positions={[POS_AAPL_USD]}
      />,
    );

    const symbolEl = document.getElementById('bs-symbol') as HTMLInputElement;
    fireEvent.change(symbolEl, { target: { value: 'BADSYM' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveAndApprove' }),
    );

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(approveMutateAsync).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(
      await screen.findByText('brokerSync.validation.INVALID_STOCK_SYMBOL'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('brokerSync.errors.ITEM_VALIDATION_FAILED'),
    ).toBeInTheDocument();

    fireEvent.change(symbolEl, { target: { value: 'AAPL' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveAndApprove' }),
    );

    await waitFor(() => expect(approveMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledTimes(2);
    expect(updateMutateAsync).toHaveBeenLastCalledWith({
      id: baseTradeItem.id,
      input: { draft: { symbol: 'AAPL' } },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('allows typing in the date field without snapping back', () => {
    render(
      <PendingItemEditDialog
        open
        onOpenChange={vi.fn()}
        item={baseTradeItem}
        userTimezone="UTC"
        reportTimezone="America/New_York"
        tags={[]}
        positions={[POS_AAPL_USD]}
      />,
    );

    const dateInput = screen.getByPlaceholderText(
      'YYYY-MM-DD',
    ) as HTMLInputElement;
    expect(dateInput.value).toBe('2026-12-20');
    fireEvent.change(dateInput, { target: { value: '2026-12-2' } });
    expect(dateInput.value).toBe('2026-12-2');
  });

  it('canonicalizes trailing dot decimals before calling PATCH', async () => {
    updateMutateAsync.mockResolvedValue({
      ...baseTradeItem,
      draftPayload: { ...baseTradeDraft, quantity: '12' },
      validationErrors: [],
    });

    render(
      <PendingItemEditDialog
        open
        onOpenChange={vi.fn()}
        item={baseTradeItem}
        userTimezone="UTC"
        reportTimezone="America/New_York"
        tags={[]}
        positions={[POS_AAPL_USD]}
      />,
    );

    const qtyEl = document.getElementById('bs-qty') as HTMLInputElement;
    fireEvent.change(qtyEl, { target: { value: '12.' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveDraft' }),
    );

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: baseTradeItem.id,
      input: { draft: { quantity: '12' } },
    });
  });

  it('saves changes and calls approve when Save & Approve passes validation', async () => {
    updateMutateAsync.mockResolvedValue({
      ...baseTradeItem,
      draftPayload: { ...baseTradeItem.draftPayload, quantity: '12.5' },
      validationErrors: [],
    });
    approveMutateAsync.mockResolvedValue({
      approvedCount: 1,
      createdPositionCount: 0,
    });

    const onOpenChange = vi.fn();
    render(
      <PendingItemEditDialog
        open
        onOpenChange={onOpenChange}
        item={baseTradeItem}
        userTimezone="UTC"
        reportTimezone="America/New_York"
        tags={[]}
        positions={[POS_AAPL_USD]}
      />,
    );

    const qtyEl = document.getElementById('bs-qty') as HTMLInputElement;
    fireEvent.change(qtyEl, { target: { value: '12.5' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveAndApprove' }),
    );

    await waitFor(() => expect(approveMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: baseTradeItem.id,
      input: {
        draft: { quantity: '12.5' },
      },
    });
    expect(approveMutateAsync).toHaveBeenCalledWith([baseTradeItem.id]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('sends draft.currency even when unchanged to confirm CURRENCY_UNCONFIRMED Futu cash logs and hides IBKR reset button', async () => {
    const futuCashlog: BrokerPendingItem = {
      ...baseTradeItem,
      id: '88888888-8888-4888-8888-888888888888',
      provider: 'FUTU',
      recordKind: 'CASHFLOW',
      externalId: 'futu:cash:1',
      rawPayload: {
        transaction_name: 'Cash Deposit',
        cash_change: '10000',
        created_time: '12/20/2026 10:00:00',
      },
      draftPayload: {
        recordKind: 'CASHFLOW',
        date: '2026-12-20T02:00:00.000Z',
        type: 'DEPOSIT',
        amount: '10000',
        currency: 'HKD',
        symbol: null,
        description: 'Cash Deposit',
        remarks: null,
        tags: [],
      },
      targetMode: null,
      targetPositionId: null,
      validationErrors: ['CURRENCY_UNCONFIRMED'],
    };

    expect(
      buildPendingUpdatePayload(
        futuCashlog,
        initialFormValuesFromItem(futuCashlog),
      ),
    ).toEqual({
      draft: { currency: 'HKD' },
    });

    updateMutateAsync.mockResolvedValue({
      ...futuCashlog,
      validationErrors: [],
    });

    const onOpenChange = vi.fn();
    render(
      <PendingItemEditDialog
        open
        onOpenChange={onOpenChange}
        item={futuCashlog}
        userTimezone="UTC"
        reportTimezone="Asia/Hong_Kong"
        tags={[]}
        positions={[POS_AAPL_USD, POS_BTC_USD]}
      />,
    );

    expect(
      screen.getByText('brokerSync.editDialog.currencyUnconfirmedHint'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'brokerSync.actions.resetToIbkr' }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'brokerSync.actions.saveDraft' }),
    );

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: futuCashlog.id,
      input: {
        draft: { currency: 'HKD' },
      },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('filters target positions to CRYPTO for Futu crypto trades and hides IBKR reset button', () => {
    const futuCryptoTrade: BrokerPendingItem = {
      ...baseTradeItem,
      id: '99999999-9999-4999-8999-999999999999',
      provider: 'FUTU',
      externalId: 'futu:crypto:fill:1',
      rawPayload: {
        fill_id: '1',
        symbol: 'BTCUSD',
        side: 'BUY',
      },
      draftPayload: {
        ...baseTradeDraft,
        assetType: 'CRYPTO',
        symbol: 'BTC',
        currency: 'USD',
      },
      targetMode: 'EXISTING_POSITION',
      targetPositionId: POS_BTC_USD.id,
      validationErrors: [],
    };

    render(
      <PendingItemEditDialog
        open
        onOpenChange={vi.fn()}
        item={futuCryptoTrade}
        userTimezone="UTC"
        reportTimezone="Asia/Hong_Kong"
        tags={[]}
        positions={[POS_AAPL_USD, POS_BTC_USD]}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'brokerSync.actions.resetToIbkr' }),
    ).not.toBeInTheDocument();

    fireEvent.click(document.getElementById('bs-target') as HTMLElement);
    expect(screen.getByRole('option', { name: /BTC/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /AAPL/ })).toBeNull();
  });
});
