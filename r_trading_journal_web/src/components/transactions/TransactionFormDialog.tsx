import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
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
> & { isOpen: boolean; exitDate?: string | null };
import { Decimal, ZERO } from '../../utils/decimal';
import { useAddTransaction, useUpdateTransaction } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Button } from '../ui/button';
import { DecimalInput } from '../ui/decimal-input';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { cn } from '../ui/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { DateTimePicker } from '../ui/date-time-picker';
import { TimePicker } from '../ui/time-picker';
import { SlideTabSelector } from '../ui/slide-tab-selector';
import { Textarea } from '../ui/textarea';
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
  BUY: 'text-green-600',
  SELL: 'text-red-600',
  DIVIDEND: 'text-purple-600',
  OTHERS: 'text-gray-600',
};

const SUBMIT_COLORS: Record<TxnType, string> = {
  BUY: 'bg-green-600 hover:bg-green-700 focus-visible:ring-green-600',
  SELL: 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-600',
  DIVIDEND: 'bg-purple-600 hover:bg-purple-700 focus-visible:ring-purple-600',
  OTHERS: 'bg-gray-600 hover:bg-gray-700 focus-visible:ring-gray-600',
};

function formatTime(date: Date): string {
  return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
}

function combineDateTime(date: Date, time: string): Date {
  const [h, m] = time.split(':').map(Number);
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return d;
}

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
  const dialog = useDialog();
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
  const [transactionDate, setTransactionDate] = useState<Date | null>(
    new Date(),
  );
  const [transactionTime, setTransactionTime] = useState<string>(
    formatTime(new Date()),
  );
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [fees, setFees] = useState<Decimal | null>(ZERO);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const resetForm = () => {
    const now = new Date();
    setSelectedPosition('');
    setType('BUY');
    setTransactionDate(now);
    setTransactionTime(formatTime(now));
    setQuantity(null);
    setPrice(null);
    setFees(ZERO);
    setRemarks('');
    setSelectedTags([]);
  };

  useEffect(() => {
    if (isOpen) {
      if (editingTransaction) {
        const txnDate = new Date(editingTransaction.date);
        setSelectedPosition(editingTransaction.positionId || '');
        setType(editingTransaction.type as TxnType);
        setTransactionDate(txnDate);
        setTransactionTime(formatTime(txnDate));
        setQuantity(editingTransaction.quantity ?? null);
        setPrice(editingTransaction.price ?? editingTransaction.amount ?? null);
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
    }
  }, [isOpen, editingTransaction, defaultPositionId, positions]);

  const handlePositionChange = (positionId: string) => {
    setSelectedPosition(positionId);
    if (!editingTransaction) {
      const pos = positions.find((p) => p.id === positionId);
      if (pos) setSelectedTags(pos.tags || []);
    }
  };

  const isFormValid = () => {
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
      const transactionDateTime = combineDateTime(
        transactionDate,
        transactionTime,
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
        remarks: remarks || undefined,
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
        className="max-w-md max-h-[90vh] overflow-y-auto"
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
              {t('common.type')} <span className="text-red-500">*</span>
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
              <span className="text-red-500">*</span>
            </Label>
            {editingTransaction ? (
              // A transaction's positionId is immutable on the backend
              // (Step B3 removed it from UpdateTransactionDto). Render
              // the position as a read-only label sourced from the txn
              // itself, so closed-position txns also display correctly
              // without the picker needing to fetch closed positions.
              <div
                id="position"
                className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-foreground"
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
                    <div className="px-2 py-6 text-center text-sm text-gray-500">
                      {t('transactions.noPositionsAvailable')}
                    </div>
                  ) : (
                    positions.map((pos) => {
                      const dateLabel = pos.isOpen
                        ? t('transactions.openedAt', {
                            date: format(
                              new Date(pos.entryDate),
                              'MMM dd, yyyy',
                            ),
                          })
                        : t('transactions.closedAt', {
                            date: format(
                              new Date(pos.exitDate ?? pos.entryDate),
                              'MMM dd, yyyy',
                            ),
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
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="quantity">
                  {t('transactions.quantity')}{' '}
                  <span className="text-red-500">*</span>
                </Label>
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
                    <span className="text-red-500">*</span>
                  </Label>
                  {selectedCurrency && (
                    <span className="text-xs font-normal text-muted-foreground">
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
                  {t('common.amount')} <span className="text-red-500">*</span>
                </Label>
                {selectedCurrency && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {selectedCurrency}
                  </span>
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
                  {t('common.amount')} <span className="text-red-500">*</span>
                </Label>
                {selectedCurrency && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {selectedCurrency}
                  </span>
                )}
              </div>
              <DecimalInput
                id="othersAmount"
                placeholder=""
                value={price}
                onChange={(v) => setPrice(v)}
                allowNegative
              />
              <p className="text-xs text-gray-500">
                {t('transactions.othersHint')}
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>
                {t('common.date')} <span className="text-red-500">*</span>
              </Label>
              <DateTimePicker
                value={transactionDate}
                onChange={(newValue) => setTransactionDate(newValue)}
              />
            </div>
            <div className="space-y-2">
              <Label>
                {t('common.time')} <span className="text-red-500">*</span>
              </Label>
              <TimePicker
                value={transactionTime}
                onChange={setTransactionTime}
                portalContainer={dialogEl}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="fees">{t('transactions.fees')}</Label>
              {selectedCurrency && (
                <span className="text-xs font-normal text-muted-foreground">
                  {selectedCurrency}
                </span>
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
              className={cn('flex-1', SUBMIT_COLORS[type])}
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
              variant="outline"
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
