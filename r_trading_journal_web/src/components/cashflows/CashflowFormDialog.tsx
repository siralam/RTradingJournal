import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Cashflow, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import {
  useAddCashflow,
  useUpdateCashflow,
  useUserTimezone,
} from '../../hooks';
import {
  defaultEntryTime,
  formatTime,
  combineLocalDateWithTime,
  localDateForDisplay,
} from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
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
import { CurrencySelect } from '../ds-primitives/currency-select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import { TimePicker } from '../ds-primitives/time-picker';
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';

interface CashflowFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  editingCashflow: Cashflow | null;
  tags: Tag[];
  currency: string;
  onAddSuccess?: () => void;
}

export function CashflowFormDialog({
  isOpen,
  onOpenChange,
  editingCashflow,
  tags,
  currency,
  onAddSuccess,
}: CashflowFormDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const addMutation = useAddCashflow();
  const updateMutation = useUpdateCashflow();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null);

  const [cashflowDate, setCashflowDate] = useState<Date | null>(null);
  const [cashflowTime, setCashflowTime] = useState<string>(''); // seeded on open
  // True while a picker displays text that isn't the committed value — the
  // form must not submit then, or it would save the stale last-good date/time
  // behind the (rejected) text the user sees.
  const [dateInvalid, setDateInvalid] = useState(false);
  const [timeInvalid, setTimeInvalid] = useState(false);
  const [type, setType] = useState<
    'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'
  >('DEPOSIT');
  const [amount, setAmount] = useState<Decimal | null>(null);
  const [cashflowCurrency, setCashflowCurrency] = useState(currency);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    if (editingCashflow) {
      const cfDate = new Date(editingCashflow.date);
      // Show calendar date and wall-clock time in the user's journal TZ,
      // not the browser system TZ, so picker and input match what was entered.
      setCashflowDate(localDateForDisplay(cfDate, tz));
      setCashflowTime(formatTime(cfDate, tz));
      setType(editingCashflow.type);
      setAmount(editingCashflow.amount);
      setCashflowCurrency(editingCashflow.currency);
      setRemarks(editingCashflow.remarks || '');
      setSelectedTags(editingCashflow.tags || []);
    } else {
      // Default the date + time to "now", rendered in the journal timezone.
      const defaultDate = defaultEntryTime(tz);
      setCashflowDate(localDateForDisplay(defaultDate, tz));
      setCashflowTime(formatTime(defaultDate, tz));
      setType('DEPOSIT');
      setAmount(null);
      setCashflowCurrency(currency);
      setRemarks('');
      setSelectedTags([]);
    }
  }, [isOpen, editingCashflow, currency, tz]);

  const isFormValid = () => {
    return (
      !dateInvalid &&
      !timeInvalid &&
      cashflowDate &&
      cashflowTime &&
      type &&
      amount !== null &&
      amount.gt(0) &&
      cashflowCurrency
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid()) return;

    if (!cashflowDate) {
      dialog.error(t('cashflows.selectStartDateError'), t('common.error'));
      return;
    }

    try {
      const cashflowDateTime = combineLocalDateWithTime(
        cashflowDate,
        cashflowTime,
        tz,
      );

      const cashflowData = {
        type,
        amount: amount!,
        currency: cashflowCurrency.toUpperCase(),
        date: cashflowDateTime.toISOString(),
        // Send "" on edit so a cleared remark actually persists — the backend
        // update only applies provided fields, so a dropped `undefined` would
        // leave the old remark. Omit on create so empty stays null.
        remarks: remarks || (editingCashflow ? '' : undefined),
        tags: selectedTags,
      };

      if (editingCashflow) {
        await updateMutation.mutateAsync({
          id: editingCashflow.id,
          data: cashflowData,
        });
      } else {
        await addMutation.mutateAsync(cashflowData);
        onAddSuccess?.();
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error saving cashflow:', error);
      dialog.error(t('cashflows.saveFailed'));
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent ref={setDialogEl} className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingCashflow
              ? t('cashflows.editTitle')
              : t('cashflows.addTitle')}
          </DialogTitle>
          <DialogDescription>
            {editingCashflow
              ? t('cashflows.editDescription')
              : t('cashflows.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="type">
              {t('common.type')} <span className="text-destructive">*</span>
            </Label>
            <Select
              value={type}
              onValueChange={(v) =>
                setType(v as 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT')
              }
            >
              <SelectTrigger id="type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEPOSIT">
                  {t('cashflows.deposit')}
                </SelectItem>
                <SelectItem value="WITHDRAWAL">
                  {t('cashflows.withdrawal')}
                </SelectItem>
                <SelectItem value="PROFIT">{t('cashflows.profit')}</SelectItem>
                <SelectItem value="COST">{t('cashflows.cost')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>
                {t('common.date')} <span className="text-destructive">*</span>
              </Label>
              <DateTimePicker
                value={cashflowDate}
                onChange={(newValue) => setCashflowDate(newValue)}
                onInvalidChange={setDateInvalid}
              />
            </div>
            <div className="space-y-2">
              <Label>
                {t('common.time')} <span className="text-destructive">*</span>
              </Label>
              <TimePicker
                value={cashflowTime}
                onChange={setCashflowTime}
                onInvalidChange={setTimeInvalid}
                portalContainer={dialogEl}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="amount">
                {t('common.amount')} <span className="text-destructive">*</span>
              </Label>
              <DecimalInput
                id="amount"
                value={amount}
                onChange={(v) => setAmount(v)}
                placeholder=""
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="currency">
                {t('common.currency')}{' '}
                <span className="text-destructive">*</span>
              </Label>
              <CurrencySelect
                id="currency"
                value={cashflowCurrency}
                onValueChange={setCashflowCurrency}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('common.remarksOptional')}</Label>
            <Textarea
              id="remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('cashflows.remarksPlaceholder')}
              rows={3}
            />
          </div>

          <TagSelector
            options={tags}
            value={selectedTags}
            onChange={setSelectedTags}
          />

          <div className="flex gap-2">
            <Button
              type="submit"
              className="flex-1 bg-primary-fill hover:bg-primary-fill-hover"
              disabled={!isFormValid() || isSubmitting}
            >
              {isSubmitting
                ? t('common.saving')
                : editingCashflow
                  ? t('common.update')
                  : t('common.add')}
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
