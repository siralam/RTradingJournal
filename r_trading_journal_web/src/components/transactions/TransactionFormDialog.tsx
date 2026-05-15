import { useState, useEffect } from 'react';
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
  'id' | 'ticker' | 'assetType' | 'tags' | 'entryDate'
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
import { Textarea } from '../ui/textarea';
import { TagSelector } from '../TagSelector';

interface TransactionFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  positions: PositionForTxnForm[];
  tags: Tag[];
  editingTransaction: Transaction | null;
  defaultPositionId?: string | null;
  onAddSuccess?: () => void;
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

  const [selectedPosition, setSelectedPosition] = useState('');
  const [type, setType] = useState<'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS'>(
    'BUY',
  );
  const [transactionDateTime, setTransactionDateTime] = useState<Date | null>(
    new Date(),
  );
  const [quantity, setQuantity] = useState<Decimal | null>(null);
  const [price, setPrice] = useState<Decimal | null>(null);
  const [fees, setFees] = useState<Decimal | null>(ZERO);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const resetForm = () => {
    setSelectedPosition('');
    setType('BUY');
    setTransactionDateTime(new Date());
    setQuantity(null);
    setPrice(null);
    setFees(ZERO);
    setRemarks('');
    setSelectedTags([]);
  };

  useEffect(() => {
    if (isOpen) {
      if (editingTransaction) {
        setSelectedPosition(editingTransaction.positionId || '');
        setType(
          editingTransaction.type as 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS',
        );
        setTransactionDateTime(new Date(editingTransaction.date));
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
    if (!selectedPosition || !type || !transactionDateTime) return false;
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

    if (!transactionDateTime) {
      dialog.error(t('transactions.selectDateTimeError'), t('common.error'));
      return;
    }

    try {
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
        fees: type === 'DIVIDEND' || type === 'OTHERS' ? ZERO : (fees ?? ZERO),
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

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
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
            <div className="grid grid-cols-4 gap-2">
              {(['BUY', 'SELL', 'DIVIDEND', 'OTHERS'] as const).map((v) => {
                const isActive = type === v;
                const activeClass =
                  v === 'BUY'
                    ? 'bg-green-600 border-green-600 text-white hover:bg-green-700'
                    : v === 'SELL'
                      ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                      : 'bg-primary border-primary text-primary-foreground hover:bg-primary/90';
                const inactiveClass =
                  v === 'BUY'
                    ? 'border-green-600 text-green-600 hover:bg-green-50 dark:hover:bg-green-950'
                    : v === 'SELL'
                      ? 'border-red-600 text-red-600 hover:bg-red-50 dark:hover:bg-red-950'
                      : 'border-primary text-primary hover:bg-primary/10';
                const label =
                  v === 'BUY'
                    ? t('transactions.buy')
                    : v === 'SELL'
                      ? t('transactions.sell')
                      : v === 'DIVIDEND'
                        ? t('transactions.dividend')
                        : t('transactions.others');
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setType(v)}
                    className={cn(
                      'rounded-md border px-3 py-2 text-sm font-medium transition-colors',
                      isActive ? activeClass : inactiveClass,
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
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
                {editingTransaction.ticker} ({editingTransaction.assetType})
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
                          {pos.ticker} ({pos.assetType}) {dateLabel}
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
                <Label htmlFor="price">
                  {t('transactions.price')}{' '}
                  <span className="text-red-500">*</span>
                </Label>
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
              <Label htmlFor="dividendAmount">
                {t('common.amount')} <span className="text-red-500">*</span>
              </Label>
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
              <Label htmlFor="othersAmount">
                {t('common.amount')} <span className="text-red-500">*</span>
              </Label>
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

          <div className="space-y-2">
            <Label>
              {t('common.dateTime')} <span className="text-red-500">*</span>
            </Label>
            <DateTimePicker
              value={transactionDateTime}
              onChange={(newValue) => setTransactionDateTime(newValue)}
            />
          </div>

          {(type === 'BUY' || type === 'SELL') && (
            <div className="space-y-2">
              <Label htmlFor="fees">{t('transactions.fees')}</Label>
              <DecimalInput
                id="fees"
                placeholder=""
                value={fees}
                onChange={(v) => setFees(v)}
              />
            </div>
          )}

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
              className="flex-1 bg-primary hover:bg-primary/90"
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
