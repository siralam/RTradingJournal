import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Decimal } from '../../utils/decimal';
import type { Transaction } from '../../types';

// Capture what the add / update mutations receive.
const mutateAsync = vi.fn().mockResolvedValue({});
const addMutateAsync = vi.fn().mockResolvedValue({});

vi.mock('../../hooks', () => ({
  useAddTransaction: () => ({ mutateAsync: addMutateAsync, isPending: false }),
  useUpdateTransaction: () => ({ mutateAsync, isPending: false }),
  useUserTimezone: () => 'UTC',
}));
vi.mock('../DialogProvider', () => ({
  useDialog: () => ({
    error: vi.fn(),
    success: vi.fn(),
    showDialog: vi.fn(),
    confirm: vi.fn(),
    alert: vi.fn(),
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
// TagSelector pulls its own data hooks; stub it out.
vi.mock('../TagSelector', () => ({ TagSelector: () => null }));

import { TransactionFormDialog } from './TransactionFormDialog';
import { MaskingProvider } from '../../masking-context';

// The dialog reads useMasking() (holding-quantity chip); RTL's wrapper option
// applies the provider to the initial render AND every rerender.
const withMasking = { wrapper: MaskingProvider };

const editingTx: Transaction = {
  id: 'txn-zd',
  positionId: 'pos-zd',
  type: 'BUY',
  ticker: 'ZD',
  assetType: 'STOCK',
  date: '2026-06-02T15:50:00.000Z',
  quantity: new Decimal('10'),
  price: new Decimal('100'),
  fees: new Decimal('0'),
  amount: new Decimal('0'),
  remarks: '',
  tags: [],
  createdAt: '2026-06-02T15:50:00.000Z',
} as unknown as Transaction;

const positions = [
  {
    id: 'pos-zd',
    ticker: 'ZD',
    assetType: 'STOCK',
    currency: 'USD',
    tags: [],
    entryDate: '2026-06-02',
    isOpen: true,
    exitDate: null,
  },
];

describe('TransactionFormDialog — edit submits the changed date (repro)', () => {
  beforeEach(() => mutateAsync.mockClear());

  it('sends the edited date/time, not the original', async () => {
    render(
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={positions as never}
        tags={[]}
        editingTransaction={editingTx}
      />,
      withMasking,
    );

    // Sanity: the date input pre-fills with the original calendar date.
    const dateInput = screen.getByPlaceholderText(
      'YYYY-MM-DD',
    ) as HTMLInputElement;
    const timeInput = screen.getByPlaceholderText('HH:MM') as HTMLInputElement;
    expect(dateInput.value).toBe('2026-06-02');
    expect(timeInput.value).toBe('15:50');

    // User edits both date and time.
    fireEvent.change(dateInput, { target: { value: '2026-06-05' } });
    fireEvent.change(timeInput, { target: { value: '10:00' } });

    // Submit (the update button label resolves to the i18n key under our mock).
    fireEvent.click(screen.getByRole('button', { name: 'common.update' }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const arg = mutateAsync.mock.calls[0][0] as {
      id: string;
      data: { date: string };
    };
    expect(arg.id).toBe('txn-zd');
    // tz=UTC, so the wire value is the edited wall-clock directly.
    expect(arg.data.date).toBe('2026-06-05T10:00:00.000Z');
  });

  it('keeps the edit when the parent re-renders with a fresh positions array (PositionDetailDialog churn)', () => {
    const renderProps = (pos: unknown[]) => (
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={pos as never}
        tags={[]}
        editingTransaction={editingTx}
      />
    );
    const { rerender } = render(renderProps(positions), withMasking);

    const dateInput = screen.getByPlaceholderText(
      'YYYY-MM-DD',
    ) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-06-05' } });
    expect(dateInput.value).toBe('2026-06-05');

    // Parent re-renders passing a BRAND-NEW array literal (same data) — exactly
    // what `PositionDetailDialog` does: `positions={[positionForTxnForm]}`.
    act(() => {
      rerender(renderProps([{ ...positions[0] }]));
    });

    // The in-progress edit must survive the re-render.
    expect(
      (screen.getByPlaceholderText('YYYY-MM-DD') as HTMLInputElement).value,
    ).toBe('2026-06-05');

    fireEvent.click(screen.getByRole('button', { name: 'common.update' }));
    const arg = mutateAsync.mock.calls[0][0] as { data: { date: string } };
    expect(arg.data.date).toBe('2026-06-05T15:50:00.000Z');
  });
});

describe('TransactionFormDialog — cleared-remark + dividend-seed regressions', () => {
  beforeEach(() => mutateAsync.mockClear());

  it('clearing a remark on edit sends remarks: "" so the backend clears it', () => {
    const withRemark = {
      ...editingTx,
      remarks: 'old note',
    } as unknown as Transaction;

    render(
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={positions as never}
        tags={[]}
        editingTransaction={withRemark}
      />,
      withMasking,
    );

    const remarksEl = document.getElementById('remarks') as HTMLTextAreaElement;
    expect(remarksEl.value).toBe('old note');

    // User wipes the remark.
    fireEvent.change(remarksEl, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.update' }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const arg = mutateAsync.mock.calls[0][0] as { data: { remarks?: string } };
    // Must be an explicit "" — a dropped `undefined` would leave the old remark
    // in place because the backend update only applies provided fields.
    expect(arg.data.remarks).toBe('');
  });

  it('opening a DIVIDEND edit pre-fills the amount from `amount`, not the persisted price=0', () => {
    // DIVIDEND/OTHERS persist their value in `amount` and store `price` as 0.
    const dividendTx = {
      ...editingTx,
      id: 'txn-div',
      type: 'DIVIDEND',
      quantity: null,
      price: new Decimal('0'),
      amount: new Decimal('12.5'),
    } as unknown as Transaction;

    render(
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={positions as never}
        tags={[]}
        editingTransaction={dividendTx}
      />,
      withMasking,
    );

    const amountEl = document.getElementById(
      'dividendAmount',
    ) as HTMLInputElement;
    // Regression: shows the real amount, not the "0" that `price ?? amount`
    // would surface (0 is a real value, so ?? never falls through it).
    expect(amountEl.value).toBe('12.5');

    fireEvent.click(screen.getByRole('button', { name: 'common.update' }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const arg = mutateAsync.mock.calls[0][0] as { data: { amount: Decimal } };
    expect(arg.data.amount.toString()).toBe('12.5');
  });
});

describe('TransactionFormDialog — "fill quantity from holding" chip', () => {
  beforeEach(() => {
    mutateAsync.mockClear();
    addMutateAsync.mockClear();
  });

  // The chip's accessible name is its visible text (label + number) — there is
  // no aria-label override, so it matches what voice-control users would say.
  const holdingChip = () =>
    screen.queryByRole('button', { name: /transactions\.currentHolding/ });

  const positionsHolding = (quantity: Decimal | null) => [
    { ...positions[0], quantity },
  ];

  // The chip is CREATE-ONLY, so the tests drive the create form. `defaultPositionId`
  // pre-selects the position (no Select picker interaction needed in jsdom).
  const renderCreate = (pos: unknown[]) =>
    render(
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={pos as never}
        tags={[]}
        editingTransaction={null}
        defaultPositionId="pos-zd"
      />,
      withMasking,
    );

  const setPrice = (value: string) => {
    const priceEl = document.getElementById('price') as HTMLInputElement;
    fireEvent.change(priceEl, { target: { value } });
  };

  const submitNew = () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'transactions.addTitle' }),
    );

  it('shows the chip on a NEW BUY and fills the quantity with the holding on click', () => {
    renderCreate(positionsHolding(new Decimal('120')));

    const chip = holdingChip();
    expect(chip).not.toBeNull();
    // Displays the holding number.
    expect(chip).toHaveTextContent('120');
    // Click-and-forget, not a toggle — no pressed state.
    expect(chip).not.toHaveAttribute('aria-pressed');

    fireEvent.click(chip!);
    setPrice('10');
    submitNew();

    expect(addMutateAsync).toHaveBeenCalledTimes(1);
    const arg = addMutateAsync.mock.calls[0][0] as { quantity: Decimal };
    expect(arg.quantity.toString()).toBe('120');
  });

  it('shows the chip on a NEW SELL as well', () => {
    renderCreate(positionsHolding(new Decimal('120')));
    fireEvent.click(screen.getByRole('tab', { name: 'transactions.sell' }));
    expect(holdingChip()).not.toBeNull();
  });

  it('fills the ABSOLUTE holding for a short position (negative quantity)', () => {
    renderCreate(positionsHolding(new Decimal('-120')));

    const chip = holdingChip();
    expect(chip).toHaveTextContent('120');

    fireEvent.click(chip!);
    setPrice('10');
    submitNew();

    const arg = addMutateAsync.mock.calls[0][0] as { quantity: Decimal };
    expect(arg.quantity.toString()).toBe('120');
  });

  it('displays the holding ungrouped + 8dp, but fills the EXACT full-precision value', () => {
    renderCreate(positionsHolding(new Decimal('12345.123456789')));

    const chip = holdingChip();
    // Matches how quantities render elsewhere (PositionTable / TransactionTable):
    // no thousands grouping, capped at 8 decimals (ROUND_HALF_UP).
    expect(chip).toHaveTextContent('12345.12345679');
    expect(chip).not.toHaveTextContent('12,345');

    fireEvent.click(chip!);
    setPrice('10');
    submitNew();

    // The value WRITTEN is exact full precision — the display rounding must not
    // leak into the stored quantity.
    const arg = addMutateAsync.mock.calls[0][0] as { quantity: Decimal };
    expect(arg.quantity.toString()).toBe('12345.123456789');
  });

  it('hides the chip when the position has no current holding (absent / null / flat zero)', () => {
    const noHolding = [
      positions[0], // `quantity` field absent entirely
      { ...positions[0], quantity: null }, // closed position (PositionList maps → null)
      { ...positions[0], quantity: new Decimal('0') }, // flat
    ];
    for (const pos of noHolding) {
      const { unmount } = renderCreate([pos]);
      expect(holdingChip()).toBeNull();
      unmount();
    }
  });

  it('does NOT show the chip when EDITING, even if the position has a holding', () => {
    // The current net holding already reflects the edited txn, so offering it
    // on edit would mislead — the chip is create-only.
    render(
      <TransactionFormDialog
        isOpen
        onOpenChange={vi.fn()}
        positions={positionsHolding(new Decimal('120')) as never}
        tags={[]}
        editingTransaction={editingTx}
      />,
      withMasking,
    );
    expect(holdingChip()).toBeNull();
  });
});
