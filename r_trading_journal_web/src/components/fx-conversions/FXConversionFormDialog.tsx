import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FXConversion, Tag } from '../../types';
import { Decimal, ZERO } from '../../utils/decimal';
import {
  useAddFXConversion,
  useUpdateFXConversion,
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
import { ArrowRightLeft } from 'lucide-react';

interface FXConversionFormDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  editingFXConversion: FXConversion | null;
  tags: Tag[];
  currency: string;
  onAddSuccess?: () => void;
}

export function FXConversionFormDialog({
  isOpen,
  onOpenChange,
  editingFXConversion,
  tags,
  currency,
  onAddSuccess,
}: FXConversionFormDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const addMutation = useAddFXConversion();
  const updateMutation = useUpdateFXConversion();
  const isSubmitting = addMutation.isPending || updateMutation.isPending;

  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null);

  const [fxDate, setFXDate] = useState<Date | null>(null);
  const [fxTime, setFXTime] = useState<string>('09:00');
  const [fromCurrency, setFromCurrency] = useState(currency);
  const [fromAmount, setFromAmount] = useState<Decimal | null>(null);
  const [toCurrency, setToCurrency] = useState('');
  const [toAmount, setToAmount] = useState<Decimal | null>(null);
  const [transactionCostCurrency, setTransactionCostCurrency] =
    useState(currency);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    if (editingFXConversion) {
      const fxDt = new Date(editingFXConversion.date);
      // Show calendar date and wall-clock time in the user's journal TZ,
      // not the browser system TZ, so picker and input match what was entered.
      setFXDate(localDateForDisplay(fxDt, tz));
      setFXTime(formatTime(fxDt, tz));
      setFromCurrency(editingFXConversion.fromCurrency);
      setFromAmount(editingFXConversion.fromAmount);
      setToCurrency(editingFXConversion.toCurrency);
      setToAmount(editingFXConversion.toAmount);
      setTransactionCostCurrency(editingFXConversion.transactionCostCurrency);
      setTransactionCost(editingFXConversion.transactionCost);
      setRemarks(editingFXConversion.remarks || '');
      setSelectedTags(editingFXConversion.tags || []);
    } else {
      // Default to today at 09:00 in the user's journal timezone.
      const defaultDate = defaultEntryTime(tz);
      setFXDate(localDateForDisplay(defaultDate, tz));
      setFXTime(formatTime(defaultDate, tz));
      setFromCurrency(currency);
      setFromAmount(null);
      setToCurrency('');
      setToAmount(null);
      setTransactionCostCurrency(currency);
      setTransactionCost(ZERO);
      setRemarks('');
      setSelectedTags([]);
    }
  }, [isOpen, editingFXConversion, currency, tz]);

  const isFormValid = () => {
    return (
      fxDate &&
      fxTime &&
      fromCurrency &&
      fromAmount !== null &&
      fromAmount.gt(0) &&
      toCurrency &&
      toAmount !== null &&
      toAmount.gt(0) &&
      transactionCostCurrency &&
      transactionCost !== null &&
      transactionCost.gte(0)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid()) return;

    if (!fxDate) {
      dialog.error(t('fxConversions.selectStartDateError'), t('common.error'));
      return;
    }

    try {
      const fxDateTime = combineLocalDateWithTime(fxDate, fxTime, tz);

      const fxConversionData = {
        date: fxDateTime.toISOString(),
        fromCurrency: fromCurrency.toUpperCase(),
        fromAmount: fromAmount!,
        toCurrency: toCurrency.toUpperCase(),
        toAmount: toAmount!,
        transactionCostCurrency: transactionCostCurrency.toUpperCase(),
        transactionCost: transactionCost ?? ZERO,
        // Send "" on edit so a cleared remark actually persists — the backend
        // update only applies provided fields, so a dropped `undefined` would
        // leave the old remark. Omit on create so empty stays null.
        remarks: remarks || (editingFXConversion ? '' : undefined),
        tags: selectedTags,
      };

      if (editingFXConversion) {
        await updateMutation.mutateAsync({
          id: editingFXConversion.id,
          data: fxConversionData,
        });
      } else {
        await addMutation.mutateAsync(fxConversionData);
        onAddSuccess?.();
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error saving FX conversion:', error);
      dialog.error(t('fxConversions.saveFailed'));
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent ref={setDialogEl} className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingFXConversion
              ? t('fxConversions.editTitle')
              : t('fxConversions.addTitle')}
          </DialogTitle>
          <DialogDescription>
            {editingFXConversion
              ? t('fxConversions.editDescription')
              : t('fxConversions.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{t('common.date')}</Label>
              <DateTimePicker
                value={fxDate}
                onChange={(newValue) => setFXDate(newValue)}
              />
            </div>
            <div className="space-y-2">
              <Label>{t('common.time')}</Label>
              <TimePicker
                value={fxTime}
                onChange={setFXTime}
                portalContainer={dialogEl}
              />
            </div>
          </div>

          <div className="space-y-4 p-4 border rounded-lg">
            <Label className="text-base">{t('common.from')}</Label>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="fromAmount">{t('common.amount')}</Label>
                <DecimalInput
                  id="fromAmount"
                  value={fromAmount}
                  onChange={(v) => setFromAmount(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fromCurrency">{t('common.currency')}</Label>
                <CurrencySelect
                  id="fromCurrency"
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
                <Label htmlFor="toAmount">{t('common.amount')}</Label>
                <DecimalInput
                  id="toAmount"
                  value={toAmount}
                  onChange={(v) => setToAmount(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="toCurrency">{t('common.currency')}</Label>
                <CurrencySelect
                  id="toCurrency"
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
                <Label htmlFor="transactionCost">{t('common.amount')}</Label>
                <DecimalInput
                  id="transactionCost"
                  value={transactionCost}
                  onChange={(v) => setTransactionCost(v)}
                  placeholder=""
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="transactionCostCurrency">
                  {t('common.currency')}
                </Label>
                <CurrencySelect
                  id="transactionCostCurrency"
                  value={transactionCostCurrency}
                  onValueChange={setTransactionCostCurrency}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="remarks">{t('common.remarksOptional')}</Label>
            <Textarea
              id="remarks"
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
                : editingFXConversion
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
