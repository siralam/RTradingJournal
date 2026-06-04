import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringCashflow, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import {
  useAddRecurringCashflow,
  useUpdateRecurringCashflow,
  useUserTimezone,
} from '../../hooks';
import {
  combineLocalDateWithTime,
  localDateForDisplay,
} from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
import { errorReferenceCode } from '../../utils/api';
import { Button } from '../ds-primitives/button';
import { Input } from '../ds-primitives/input';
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
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';
import { Checkbox } from '../ds-primitives/checkbox';

interface RecurringCashflowFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  editingRecurring: RecurringCashflow | null;
  tags: Tag[];
  currency: string;
}

export function RecurringCashflowFormDialog({
  isOpen,
  onOpenChange,
  editingRecurring,
  tags,
  currency,
}: RecurringCashflowFormDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const addMutation = useAddRecurringCashflow();
  const updateMutation = useUpdateRecurringCashflow();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [type, setType] = useState<
    'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'
  >('DEPOSIT');
  const [selectedCurrency, setSelectedCurrency] = useState(currency);
  const [amount, setAmount] = useState<Decimal | null>(null);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [frequency, setFrequency] = useState<
    'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  >('MONTHLY');
  const [interval, setInterval] = useState('1');
  const [startDate, setStartDate] = useState<Date | null>(new Date());
  const [endType, setEndType] = useState<'NEVER' | 'AFTER_COUNT' | 'ON_DATE'>(
    'NEVER',
  );
  const [endCount, setEndCount] = useState('12');
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [backfillFromStartDate, setBackfillFromStartDate] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingRecurring) {
      setType(editingRecurring.type);
      setSelectedCurrency(editingRecurring.currency);
      setAmount(
        editingRecurring.amount instanceof Decimal
          ? editingRecurring.amount
          : new Decimal(editingRecurring.amount),
      );
      setRemarks(editingRecurring.remarks || '');
      setSelectedTags(editingRecurring.tags || []);
      setFrequency(editingRecurring.frequency);
      setInterval(editingRecurring.interval.toString());
      // Render the stored instant as the journal-TZ calendar day so the picker
      // shows (and round-trips) the right date regardless of the browser TZ.
      setStartDate(
        localDateForDisplay(new Date(editingRecurring.startDate), tz),
      );
      setEndType(editingRecurring.endType);
      setEndCount(editingRecurring.endCount?.toString() || '12');
      setEndDate(
        editingRecurring.endDate
          ? localDateForDisplay(new Date(editingRecurring.endDate), tz)
          : null,
      );
    } else {
      setType('DEPOSIT');
      setSelectedCurrency(currency);
      setAmount(null);
      setRemarks('');
      setSelectedTags([]);
      setFrequency('MONTHLY');
      setInterval('1');
      setStartDate(localDateForDisplay(new Date(), tz));
      setEndType('NEVER');
      setEndCount('12');
      setEndDate(null);
      setBackfillFromStartDate(false);
    }
  }, [isOpen, editingRecurring, currency, tz]);

  const isFormValid = () => {
    if (!type || !startDate || !amount || amount.lte(0) || !selectedCurrency)
      return false;
    if (!interval || parseInt(interval) <= 0) return false;
    if (endType === 'AFTER_COUNT' && (!endCount || parseInt(endCount) <= 0))
      return false;
    if (endType === 'ON_DATE' && !endDate) return false;
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid()) return;

    if (!startDate) {
      dialog.error(t('cashflows.selectStartDateError'), t('common.error'));
      return;
    }

    try {
      const recurringData = {
        type,
        currency: selectedCurrency,
        amount: amount!,
        // Send "" on edit so a cleared remark actually persists — the backend
        // update only applies provided fields, so a dropped `undefined` would
        // leave the old remark. Omit on create so empty stays null.
        remarks: remarks || (editingRecurring ? '' : undefined),
        tags: selectedTags,
        frequency,
        interval: parseInt(interval),
        // Anchor the picked calendar day at journal-TZ midnight so the stored
        // instant lands on the correct UTC day even when browser TZ ≠ journal TZ.
        startDate: combineLocalDateWithTime(
          startDate,
          '00:00',
          tz,
        ).toISOString(),
        endType,
        endCount: endType === 'AFTER_COUNT' ? parseInt(endCount) : undefined,
        endDate:
          endType === 'ON_DATE' && endDate
            ? combineLocalDateWithTime(endDate, '00:00', tz).toISOString()
            : undefined,
      };

      if (editingRecurring) {
        await updateMutation.mutateAsync({
          id: editingRecurring.id,
          data: recurringData,
        });
      } else {
        await addMutation.mutateAsync({
          ...recurringData,
          backfillFromStartDate: backfillFromStartDate || undefined,
        });
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error saving recurring cashflow:', error);
      if (errorReferenceCode(error) === 'RECURRING_LIMIT_REACHED') {
        dialog.error(t('cashflows.recurringLimitReached'), t('common.error'));
      } else {
        dialog.error(t('cashflows.savingRecurringFailed'));
      }
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editingRecurring
              ? t('cashflows.editRecurringTitle')
              : t('cashflows.addRecurringTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('cashflows.recurringSetupDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="type">{t('common.type')}</Label>
              <Select
                value={type}
                onValueChange={(value) => setType(value as typeof type)}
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
                  <SelectItem value="COST">
                    {t('cashflows.costLabel')}
                  </SelectItem>
                  <SelectItem value="PROFIT">
                    {t('cashflows.profit')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="amount">{t('common.amount')}</Label>
              <DecimalInput
                id="amount"
                value={amount}
                onChange={(v) => setAmount(v)}
                placeholder=""
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="frequency">{t('recurring.frequency')}</Label>
              <Select
                value={frequency}
                onValueChange={(value) =>
                  setFrequency(value as typeof frequency)
                }
              >
                <SelectTrigger id="frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAILY">{t('recurring.daily')}</SelectItem>
                  <SelectItem value="WEEKLY">
                    {t('recurring.weekly')}
                  </SelectItem>
                  <SelectItem value="MONTHLY">
                    {t('recurring.monthly')}
                  </SelectItem>
                  <SelectItem value="YEARLY">
                    {t('recurring.yearly')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="interval">{t('recurring.repeatEvery')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="interval"
                  type="number"
                  min="1"
                  value={interval}
                  onChange={(e) => setInterval(e.target.value)}
                  className="w-20"
                />
                <span className="text-sm text-fg-muted">
                  {frequency.toLowerCase()}
                  {interval !== '1' ? 's' : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t('recurring.startDate')}</Label>
            <DateTimePicker
              value={startDate}
              onChange={(newValue) => setStartDate(newValue)}
            />
          </div>

          {!editingRecurring && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="backfillFromStartDate"
                checked={backfillFromStartDate}
                onCheckedChange={(v) => setBackfillFromStartDate(!!v)}
              />
              <Label
                htmlFor="backfillFromStartDate"
                className="text-sm font-normal cursor-pointer"
              >
                {t('cashflows.backfillFromStartDate')}
              </Label>
            </div>
          )}

          <div className="space-y-3">
            <Label>{t('recurring.endCondition')}</Label>
            <Select
              value={endType}
              onValueChange={(value) => setEndType(value as typeof endType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="NEVER">{t('recurring.endNever')}</SelectItem>
                <SelectItem value="AFTER_COUNT">
                  {t('recurring.endAfterCount')}
                </SelectItem>
                <SelectItem value="ON_DATE">
                  {t('recurring.endOnDate')}
                </SelectItem>
              </SelectContent>
            </Select>

            {endType === 'AFTER_COUNT' && (
              <div className="space-y-2">
                <Label htmlFor="endCount">
                  {t('recurring.numberOfOccurrences')}
                </Label>
                <Input
                  id="endCount"
                  type="number"
                  min="1"
                  value={endCount}
                  onChange={(e) => setEndCount(e.target.value)}
                  placeholder="12"
                />
              </div>
            )}

            {endType === 'ON_DATE' && (
              <div className="space-y-2">
                <Label>{t('recurring.endDate')}</Label>
                <DateTimePicker
                  value={endDate}
                  onChange={(newValue) => setEndDate(newValue)}
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="currency">{t('common.currency')}</Label>
            <CurrencySelect
              id="currency"
              value={selectedCurrency}
              onValueChange={setSelectedCurrency}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('common.remarksOptional')}</Label>
            <Textarea
              id="remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('cashflows.remarksPlaceholder')}
              rows={2}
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
              className="flex-1 bg-primary hover:bg-primary/90"
              disabled={!isFormValid() || isSubmitting}
            >
              {isSubmitting
                ? t('common.saving')
                : editingRecurring
                  ? t('common.update')
                  : t('common.create')}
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
