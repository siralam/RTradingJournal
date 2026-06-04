import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RecurringFXConversion, Tag } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';
import {
  useAddRecurringFXConversion,
  useUpdateRecurringFXConversion,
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
import { ArrowRightLeft } from 'lucide-react';

interface RecurringFXConversionFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  editingRecurring: RecurringFXConversion | null;
  tags: Tag[];
  currency: string;
}

export function RecurringFXConversionFormDialog({
  isOpen,
  onOpenChange,
  editingRecurring,
  tags,
  currency,
}: RecurringFXConversionFormDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const addMutation = useAddRecurringFXConversion();
  const updateMutation = useUpdateRecurringFXConversion();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [fromCurrency, setFromCurrency] = useState(currency);
  const [fromAmount, setFromAmount] = useState<Decimal | null>(null);
  const [toCurrency, setToCurrency] = useState('');
  const [toAmount, setToAmount] = useState<Decimal | null>(null);
  const [transactionCostCurrency, setTransactionCostCurrency] =
    useState(currency);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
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

  useEffect(() => {
    if (!isOpen) return;
    if (editingRecurring) {
      setFromCurrency(editingRecurring.fromCurrency);
      setFromAmount(
        editingRecurring.fromAmount instanceof Decimal
          ? editingRecurring.fromAmount
          : new Decimal(editingRecurring.fromAmount),
      );
      setToCurrency(editingRecurring.toCurrency);
      setToAmount(
        editingRecurring.toAmount instanceof Decimal
          ? editingRecurring.toAmount
          : new Decimal(editingRecurring.toAmount),
      );
      setTransactionCostCurrency(editingRecurring.transactionCostCurrency);
      setTransactionCost(
        editingRecurring.transactionCost instanceof Decimal
          ? editingRecurring.transactionCost
          : new Decimal(editingRecurring.transactionCost),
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
      setFromCurrency(currency);
      setFromAmount(null);
      setToCurrency('');
      setToAmount(null);
      setTransactionCostCurrency(currency);
      setTransactionCost(ZERO);
      setRemarks('');
      setSelectedTags([]);
      setFrequency('MONTHLY');
      setInterval('1');
      setStartDate(localDateForDisplay(new Date(), tz));
      setEndType('NEVER');
      setEndCount('12');
      setEndDate(null);
    }
  }, [isOpen, editingRecurring, currency, tz]);

  const isFormValid = () => {
    if (!startDate || !fromCurrency || !fromAmount || fromAmount.lte(0))
      return false;
    if (!toCurrency || !toAmount || toAmount.lte(0)) return false;
    if (
      !transactionCostCurrency ||
      transactionCost === null ||
      transactionCost.lt(0)
    )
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
      dialog.error(t('fxConversions.selectStartDateError'), t('common.error'));
      return;
    }

    try {
      const recurringData = {
        fromCurrency: fromCurrency.toUpperCase(),
        fromAmount: fromAmount!,
        toCurrency: toCurrency.toUpperCase(),
        toAmount: toAmount!,
        transactionCostCurrency: transactionCostCurrency.toUpperCase(),
        transactionCost: transactionCost ?? ZERO,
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
        await addMutation.mutateAsync(recurringData);
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error saving recurring FX conversion:', error);
      if (errorReferenceCode(error) === 'RECURRING_LIMIT_REACHED') {
        dialog.error(
          t('fxConversions.recurringLimitReached'),
          t('common.error'),
        );
      } else {
        dialog.error(t('fxConversions.savingRecurringFailed'));
      }
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editingRecurring
              ? t('fxConversions.editRecurringTitle')
              : t('fxConversions.addRecurringTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('fxConversions.recurringSetupDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-4 p-4 border rounded-lg">
            <Label className="text-base">{t('common.from')}</Label>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rec-fromAmount">{t('common.amount')}</Label>
                <DecimalInput
                  id="rec-fromAmount"
                  value={fromAmount}
                  onChange={(v) => setFromAmount(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rec-fromCurrency">{t('common.currency')}</Label>
                <CurrencySelect
                  id="rec-fromCurrency"
                  value={fromCurrency}
                  onValueChange={setFromCurrency}
                />
              </div>
            </div>
          </div>

          <div className="flex justify-center">
            <ArrowRightLeft className="w-5 h-5 text-gray-400" />
          </div>

          <div className="space-y-4 p-4 border rounded-lg">
            <Label className="text-base">{t('common.to')}</Label>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rec-toAmount">{t('common.amount')}</Label>
                <DecimalInput
                  id="rec-toAmount"
                  value={toAmount}
                  onChange={(v) => setToAmount(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rec-toCurrency">{t('common.currency')}</Label>
                <CurrencySelect
                  id="rec-toCurrency"
                  value={toCurrency}
                  onValueChange={setToCurrency}
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 p-4 border rounded-lg bg-gray-50">
            <Label className="text-base">
              {t('fxConversions.transactionCost')}
            </Label>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rec-transactionCost">
                  {t('common.amount')}
                </Label>
                <DecimalInput
                  id="rec-transactionCost"
                  value={transactionCost}
                  onChange={(v) => setTransactionCost(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rec-transactionCostCurrency">
                  {t('common.currency')}
                </Label>
                <CurrencySelect
                  id="rec-transactionCostCurrency"
                  value={transactionCostCurrency}
                  onValueChange={setTransactionCostCurrency}
                />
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

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="rec-frequency">{t('recurring.frequency')}</Label>
              <Select
                value={frequency}
                onValueChange={(value) =>
                  setFrequency(value as typeof frequency)
                }
              >
                <SelectTrigger id="rec-frequency">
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
              <Label htmlFor="rec-interval">{t('recurring.repeatEvery')}</Label>
              <Input
                id="rec-interval"
                type="number"
                min="1"
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
                placeholder="1"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="rec-endType">{t('recurring.endCondition')}</Label>
            <Select
              value={endType}
              onValueChange={(value) => setEndType(value as typeof endType)}
            >
              <SelectTrigger id="rec-endType">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="NEVER">{t('recurring.never')}</SelectItem>
                <SelectItem value="AFTER_COUNT">
                  {t('recurring.endAfterCount')}
                </SelectItem>
                <SelectItem value="ON_DATE">
                  {t('recurring.endOnDate')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {endType === 'AFTER_COUNT' && (
            <div className="space-y-2">
              <Label htmlFor="rec-endCount">
                {t('recurring.numberOfOccurrences')}
              </Label>
              <Input
                id="rec-endCount"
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

          <div className="space-y-2">
            <Label htmlFor="rec-remarks">{t('common.remarksOptional')}</Label>
            <Textarea
              id="rec-remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={t('fxConversions.remarksPlaceholder')}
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
              className="flex-1 bg-primary hover:bg-primary/90"
              disabled={!isFormValid() || isSubmitting}
            >
              {isSubmitting
                ? t('common.saving')
                : editingRecurring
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
