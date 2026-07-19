import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CornerLeftDown } from 'lucide-react';
import { Transaction, Tag, Position } from '../../types';

/**
 * Slim shape of a Position needed to render and submit the txn form.
 * Accepting this superset means PositionList can pass both open positions
 * (the full enriched `OpenPosition`) and closed positions (the lean
 * `ClosedPosition`) without an adapter — only `id`, `ticker`, `assetType`,
 * `tags`, and `isOpen` are read here.
 */
export type PositionForTxnForm = Pick<
  Position,
  'id' | 'ticker' | 'assetType' | 'tags' | 'entryDate' | 'currency'
> & {
  isOpen: boolean;
  exitDate?: string | null;
  /**
   * Current open holding (signed; negative for shorts). Drives the
   * "fill quantity from current holding" chip — clicking it sets the quantity
   * input to the absolute value. Null/absent when there is no live holding to
   * read (closed / flat positions), in which case the chip is hidden.
   */
  quantity?: Decimal | null;
};
import { Decimal, ZERO } from '../../utils/decimal';
import { formatNumberClean } from '../../utils/calculations';
import {
  useAddTransaction,
  useUpdateTransaction,
  useUserTimezone,
} from '../../hooks';
import {
  formatDate,
  formatTime,
  combineLocalDateWithTime,
  localDateForDisplay,
  defaultEntryTime,
} from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
import { useMasking } from '../../masking-context';
import { Button } from '../ds-primitives/button';
import { DecimalInput } from '../ds-primitives/decimal-input';
import { Label } from '../ds-primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import { TimePicker } from '../ds-primitives/time-picker';
import { SlideTabSelector } from '../ds-primitives/slide-tab-selector';
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';

type TxnType = 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';

interface TransactionFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  positions: PositionForTxnForm[];
  tags: Tag[];
  editingTransaction: Transaction | null;
  defaultPositionId?: string | null;
  onAddSuccess?: () => void;
}

const TYPE_COLORS: Record<TxnType, string> = {
  BUY: 'fg-price-up',
  SELL: 'fg-price-down',
  DIVIDEND: 'fg-dividends',
  OTHERS: 'fg-muted',
};

type SubmitVariant = 'priceUp' | 'priceDown' | 'dividends' | 'neutral';
const SUBMIT_VARIANT: Record<TxnType, SubmitVariant> = {
  BUY: 'priceUp',
  SELL: 'priceDown',
  DIVIDEND: 'dividends',
  OTHERS: 'neutral',
};

export function TransactionFormDialog({
  isOpen,
  onOpenChange,
  positions,
  tags,
  editingTransaction,
  defaultPositionId,
  onAddSuccess,
}: TransactionFormDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const { mask } = useMasking();
  const addMutation = useAddTransaction();
  const updateMutation = useUpdateTransaction();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null);

  const [selectedPosition, setSelectedPosition] = useState('');
  const [type, setType] = useState<TxnType>('BUY');

  const selectedCurrency = useMemo(() => {
    const posId = editingTransaction
      ? editingTransaction.positionId
      : selectedPosition;
    return positions.find((p) => p.id === posId)?.currency ?? null;
  }, [selectedPosition, positions, editingTransaction]);

  // Absolute current holding of the selected position, used by the "fill
  // quantity from holding" chip. CREATE-ONLY: on edit we never offer it,
  // because the position's current net holding already reflects the very
  // transaction being edited (and every later one), so filling it would be
  // misleading. `null` when there is no real, non-zero holding to fill (no
  // position selected, or a closed/flat position) — the chip is then hidden
  // rather than fabricating 0 (convention 14). Shorts store a negative
  // quantity, so we take `.abs()`.
  const holdingQuantity = useMemo(() => {
    if (editingTransaction) return null;
    const qty =
      positions.find((p) => p.id === selectedPosition)?.quantity ?? null;
    if (qty == null || qty.isZero()) return null;
    return qty.abs();
  }, [selectedPosition, positions, editingTransaction]);
  // Seeded on open by the effect below (now for create, stored value for edit);
  // unset until then.
  const [transactionDate, setTransactionDate] = useState<Date | null>(null);
  const [transactionTime, setTransactionTime] = useState<string>('');
  // True while a picker displays text that isn't the committed value — the
  // form must not submit then, or it would save the stale last-good date/time
  // behind the (rejected) text the user sees.
  const [dateInvalid, setDateInvalid] = useState(false);
  const [timeInvalid, setTimeInvalid] = useState(false);
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [fees, setFees] = useState<Decimal | null>(ZERO);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const resetForm = () => {
    setSelectedPosition('');
    setType('BUY');
    // Default the date + time to "now", rendered in the user's journal TZ (not
    // the browser system TZ) so the date picker and time input stay consistent.
    const defaultDate = defaultEntryTime(tz);
    setTransactionDate(localDateForDisplay(defaultDate, tz));
    setTransactionTime(formatTime(defaultDate, tz));
    setQuantity(null);
    setPrice(null);
    setFees(ZERO);
    setRemarks('');
    setSelectedTags([]);
  };

  // Identity of the form's data source: which transaction we're editing, or
  // which position a new transaction defaults to. Re-initialization keys off
  // THIS, not off the raw effect dependencies — see the guard below.
  const formKey = editingTransaction
    ? `edit:${editingTransaction.id}`
    : `new:${defaultPositionId ?? ''}`;
  // The form target we last seeded the fields from. `null` while the dialog is
  // closed, so the next open always re-initializes.
  const initializedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      return;
    }
    // Seed the fields ONCE per (open session × target). Some callers pass a
    // fresh `positions` array literal on every render (e.g.
    // PositionDetailDialog → `positions={[positionForTxnForm]}`); without this
    // guard, any parent re-render while the user is mid-edit would re-run this
    // effect and silently overwrite their in-progress date/time/quantity edits
    // with the original values — the edit then "saves" but nothing changes.
    if (initializedKeyRef.current === formKey) return;
    initializedKeyRef.current = formKey;

    if (editingTransaction) {
      const txnType = editingTransaction.type as TxnType;
      const txnDate = new Date(editingTransaction.date);
      setSelectedPosition(editingTransaction.positionId || '');
      setType(txnType);
      // Show the calendar date and wall-clock time in the user's journal TZ,
      // not the browser system TZ, so the picker and input match what was
      // originally entered.
      setTransactionDate(localDateForDisplay(txnDate, tz));
      setTransactionTime(formatTime(txnDate, tz));
      setQuantity(editingTransaction.quantity ?? null);
      // The single `price` state backs the per-unit price for BUY/SELL and the
      // monetary amount for DIVIDEND/OTHERS (those persist `price` as 0). Seed
      // from the field the type actually uses — a plain `price ?? amount` would
      // read the persisted 0 and show "0" for dividends (convention 14: 0 is a
      // real value, so ?? never falls through it).
      setPrice(
        txnType === 'DIVIDEND' || txnType === 'OTHERS'
          ? (editingTransaction.amount ?? null)
          : (editingTransaction.price ?? null),
      );
      setFees(editingTransaction.fees ?? ZERO);
      setRemarks(editingTransaction.remarks || '');
      setSelectedTags(editingTransaction.tags || []);
    } else {
      resetForm();
      if (defaultPositionId) {
        setSelectedPosition(defaultPositionId);
        const pos = positions.find((p) => p.id === defaultPositionId);
        if (pos) setSelectedTags(pos.tags || []);
      }
    }
  }, [isOpen, formKey, editingTransaction, defaultPositionId, positions, tz]);

  const handlePositionChange = (positionId: string) => {
    setSelectedPosition(positionId);
    if (!editingTransaction) {
      const pos = positions.find((p) => p.id === positionId);
      if (pos) setSelectedTags(pos.tags || []);
    }
  };

  const isFormValid = () => {
    if (dateInvalid || timeInvalid) return false;
    if (!selectedPosition || !type || !transactionDate || !transactionTime)
      return false;
    if (type === 'BUY' || type === 'SELL') {
      return !!quantity && quantity.gt(0) && !!price && price.gt(0);
    }
    if (type === 'DIVIDEND' || type === 'OTHERS') {
      return price !== null;
    }
    return false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid()) return;

    if (!transactionDate) {
      dialog.error(t('transactions.selectDateTimeError'), t('common.error'));
      return;
    }

    try {
      const transactionDateTime = combineLocalDateWithTime(
        transactionDate,
        transactionTime,
        tz,
      );

      // On edit, the txn's position is immutable — source ticker /
      // assetType from the transaction itself rather than looking up
      // from the (open-only) positions array, which would miss txns on
      // closed positions. On create, the picker is the source of truth.
      const selectedPos = positions.find((p) => p.id === selectedPosition);
      const ticker = editingTransaction
        ? editingTransaction.ticker
        : (selectedPos?.ticker ?? null);
      const assetType = editingTransaction
        ? editingTransaction.assetType
        : (selectedPos?.assetType ?? null);
      const positionId = editingTransaction
        ? editingTransaction.positionId
        : (selectedPos?.id ?? null);

      if (!ticker || !assetType || !positionId) {
        throw new Error('Selected position not found');
      }

      type CreateData = Parameters<typeof addMutation.mutateAsync>[0];
      const transactionData: Omit<CreateData, 'positionId'> & {
        positionId?: string;
      } = {
        type,
        ticker,
        assetType,
        date: transactionDateTime.toISOString(),
        fees: fees ?? ZERO,
        // On edit, send "" when the remark is cleared so the backend actually
        // clears it — `update` only applies provided fields, so a dropped
        // `undefined` would silently leave the old remark in place. On create,
        // omit when empty so an absent remark stays null rather than "".
        remarks: remarks || (editingTransaction ? '' : undefined),
        tags: selectedTags,
        quantity: ZERO,
        price: ZERO,
        amount: ZERO,
      };
      // positionId is only sent on create (spread into the addMutation
      // call below). UpdateTransactionDto explicitly omits it — txns can't
      // move between positions — so including it on update would 400 under
      // `forbidNonWhitelisted: true`.

      if (type === 'BUY' || type === 'SELL') {
        transactionData.quantity = quantity!;
        transactionData.price = price!;
      } else if (type === 'DIVIDEND' || type === 'OTHERS') {
        transactionData.amount = price!;
      }

      if (editingTransaction) {
        await updateMutation.mutateAsync({
          id: editingTransaction.id,
          data: transactionData,
        });
      } else {
        await addMutation.mutateAsync({ ...transactionData, positionId });
        onAddSuccess?.();
      }

      onOpenChange(false);
      resetForm();
    } catch (error) {
      console.error('Error saving transaction:', error);
      dialog.error(t('transactions.saveFailed'));
    }
  };

  const typeOptions = [
    {
      value: 'BUY' as const,
      label: t('transactions.buy'),
      activeColor: TYPE_COLORS.BUY,
    },
    {
      value: 'SELL' as const,
      label: t('transactions.sell'),
      activeColor: TYPE_COLORS.SELL,
    },
    {
      value: 'DIVIDEND' as const,
      label: t('transactions.dividend'),
      activeColor: TYPE_COLORS.DIVIDEND,
    },
    {
      value: 'OTHERS' as const,
      label: t('transactions.others'),
      activeColor: TYPE_COLORS.OTHERS,
    },
  ];

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        ref={setDialogEl}
        className="max-w-lg max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {editingTransaction
              ? t('transactions.editTitle')
              : t('transactions.addTitle')}
          </DialogTitle>
          <DialogDescription>
            {editingTransaction
              ? t('transactions.editDescription')
              : t('transactions.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>
              {t('common.type')} <span className="fg-destructive">*</span>
            </Label>
            <SlideTabSelector
              options={typeOptions}
              value={type}
              onChange={setType}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="position">
              {t('transactions.existingPosition')}{' '}
              <span className="fg-destructive">*</span>
            </Label>
            {editingTransaction ? (
              // A transaction's positionId is immutable on the backend
              // (Step B3 removed it from UpdateTransactionDto). Render
              // the position as a read-only label sourced from the txn
              // itself, so closed-position txns also display correctly
              // without the picker needing to fetch closed positions.
              <div
                id="position"
                data-readonly="true"
                className="flex h-9 items-center rounded-md border px-3 t-body-md"
              >
                {editingTransaction.ticker} · {editingTransaction.assetType}
              </div>
            ) : (
              <Select
                value={selectedPosition}
                onValueChange={handlePositionChange}
              >
                <SelectTrigger id="position">
                  <SelectValue placeholder={t('transactions.selectPosition')} />
                </SelectTrigger>
                <SelectContent>
                  {positions.length === 0 ? (
                    <div className="px-2 py-6 text-center t-body-md fg-muted">
                      {t('transactions.noPositionsAvailable')}
                    </div>
                  ) : (
                    positions.map((pos) => {
                      const dateLabel = pos.isOpen
                        ? t('transactions.openedAt', {
                            date: formatDate(pos.entryDate, tz),
                          })
                        : t('transactions.closedAt', {
                            date: formatDate(pos.exitDate ?? pos.entryDate, tz),
                          });
                      return (
                        <SelectItem key={pos.id} value={pos.id}>
                          {pos.ticker} · {pos.assetType} · {dateLabel}
                        </SelectItem>
                      );
                    })
                  )}
                </SelectContent>
              </Select>
            )}
          </div>

          {(type === 'BUY' || type === 'SELL') && (
            // `items-end` keeps the two inputs bottom-aligned even when one
            // label row grows taller than the other (e.g. the holding chip
            // wraps below the label in a longer language).
            <div className="grid grid-cols-2 gap-4 items-end">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <Label htmlFor="quantity">
                    {t('transactions.quantity')}{' '}
                    <span className="fg-destructive">*</span>
                  </Label>
                  {/* One-click fill: overrides the quantity with the position's
                      absolute current holding. Click-and-forget (no toggle /
                      pressed state); hidden when there is no holding to fill.
                      `whitespace-nowrap` keeps the chip on one clean line; the
                      row's `flex-wrap` drops the whole chip below the label when
                      it can't fit beside it. */}
                  {holdingQuantity != null && (
                    <button
                      type="button"
                      onClick={() => setQuantity(holdingQuantity)}
                      title={t('transactions.fillWithHolding')}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 py-[3px] text-[11px] font-medium leading-none transition-colors hover:border-border-strong hover:bg-surface-sunken"
                    >
                      <CornerLeftDown
                        className="size-3 fg-muted"
                        aria-hidden="true"
                      />
                      {t('transactions.currentHolding')}{' '}
                      {/* Informational display (not an input) → masked like
                          every other quantity; the fill action still works. */}
                      <span className="tabular-nums font-semibold">
                        {mask(formatNumberClean(holdingQuantity))}
                      </span>
                    </button>
                  )}
                </div>
                <DecimalInput
                  id="quantity"
                  placeholder=""
                  value={quantity}
                  onChange={(v) => setQuantity(v)}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="price">
                    {t('transactions.price')}{' '}
                    <span className="fg-destructive">*</span>
                  </Label>
                  {selectedCurrency && (
                    <span className="t-caption fg-muted">
                      {selectedCurrency}
                    </span>
                  )}
                </div>
                <DecimalInput
                  id="price"
                  placeholder=""
                  value={price}
                  onChange={(v) => setPrice(v)}
                />
              </div>
            </div>
          )}

          {type === 'DIVIDEND' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="dividendAmount">
                  {t('common.amount')} <span className="fg-destructive">*</span>
                </Label>
                {selectedCurrency && (
                  <span className="t-caption fg-muted">{selectedCurrency}</span>
                )}
              </div>
              <DecimalInput
                id="dividendAmount"
                placeholder=""
                value={price}
                onChange={(v) => setPrice(v)}
              />
            </div>
          )}

          {type === 'OTHERS' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="othersAmount">
                  {t('common.amount')} <span className="fg-destructive">*</span>
                </Label>
                {selectedCurrency && (
                  <span className="t-caption fg-muted">{selectedCurrency}</span>
                )}
              </div>
              <DecimalInput
                id="othersAmount"
                placeholder=""
                value={price}
                onChange={(v) => setPrice(v)}
                allowNegative
              />
              <p className="t-caption fg-muted">
                {t('transactions.othersHint')}
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>
                {t('common.date')} <span className="fg-destructive">*</span>
              </Label>
              <DateTimePicker
                value={transactionDate}
                onChange={(newValue) => setTransactionDate(newValue)}
                onInvalidChange={setDateInvalid}
              />
            </div>
            <div className="space-y-2">
              <Label>
                {t('common.time')} <span className="fg-destructive">*</span>
              </Label>
              <TimePicker
                value={transactionTime}
                onChange={setTransactionTime}
                onInvalidChange={setTimeInvalid}
                portalContainer={dialogEl}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="fees">{t('transactions.fees')}</Label>
              {selectedCurrency && (
                <span className="t-caption fg-muted">{selectedCurrency}</span>
              )}
            </div>
            <DecimalInput
              id="fees"
              placeholder=""
              value={fees}
              onChange={(v) => setFees(v)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('positions.remarks')}</Label>
            <Textarea
              id="remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('transactions.remarksPlaceholder')}
              rows={2}
            />
          </div>

          <TagSelector
            options={tags}
            value={selectedTags}
            onChange={setSelectedTags}
          />

          <div className="flex gap-2 pt-4">
            <Button
              type="submit"
              variant={SUBMIT_VARIANT[type]}
              className="flex-1"
              disabled={isSubmitting || !isFormValid()}
            >
              {isSubmitting
                ? t('common.saving')
                : editingTransaction
                  ? t('common.update')
                  : t('transactions.addTitle')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
