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
  defaultEntryTime,
  formatTime,
} from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
import { errorReferenceCode } from '../../utils/api';
import { Button } from '../ds-primitives/button';
import { Input } from '../ds-primitives/input';
import { Label } from '../ds-primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { SlideTabSelector } from '../ds-primitives/slide-tab-selector';
import { AmountCurrencyField } from '../ds-primitives/amount-currency-field';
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
import { Checkbox } from '../ds-primitives/checkbox';

type CashflowType = 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';

// Active-tab colour by money direction (inflow = green, outflow = red); the
// label disambiguates the two types that share a colour.
const TYPE_COLORS: Record<CashflowType, string> = {
  DEPOSIT: 'fg-price-up',
  PROFIT: 'fg-price-up',
  WITHDRAWAL: 'fg-price-down',
  COST: 'fg-price-down',
};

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
  // The TimePicker popover portals into the dialog so it isn't clipped.
  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null);

  const [type, setType] = useState<CashflowType>('DEPOSIT');
  const [selectedCurrency, setSelectedCurrency] = useState(currency);
  const [amount, setAmount] = useState<Decimal | null>(null);
  const [remarks, setRemarks] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [frequency, setFrequency] = useState<
    'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  >('MONTHLY');
  const [interval, setInterval] = useState('1');
  // Seeded on open by the effect below (09:00 for create, stored value for
  // edit); unset until then.
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [startTime, setStartTime] = useState('');
  // True while a picker displays text that isn't the committed value — the
  // form must not submit then, or it would save the stale last-good date/time
  // behind the (rejected) text the user sees.
  const [startDateInvalid, setStartDateInvalid] = useState(false);
  const [startTimeInvalid, setStartTimeInvalid] = useState(false);
  const [endDateInvalid, setEndDateInvalid] = useState(false);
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
      setStartTime(formatTime(new Date(editingRecurring.startDate), tz));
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
      // Anchor a new schedule at a clean 09:00 (a recurring template reads
      // better at a fixed wall-clock than "now + random minutes"). Source the
      // date AND time from one instant so they can't drift.
      const defaultStart = defaultEntryTime(tz, '09:00');
      setStartDate(localDateForDisplay(defaultStart, tz));
      setStartTime(formatTime(defaultStart, tz));
      setEndType('NEVER');
      setEndCount('12');
      setEndDate(null);
      setBackfillFromStartDate(false);
    }
  }, [isOpen, editingRecurring, currency, tz]);

  const isFormValid = () => {
    if (startDateInvalid || startTimeInvalid) return false;
    if (!type || !startDate || !amount || amount.lte(0) || !selectedCurrency)
      return false;
    if (!interval || parseInt(interval) <= 0) return false;
    if (endType === 'AFTER_COUNT' && (!endCount || parseInt(endCount) <= 0))
      return false;
    // endDateInvalid only matters while the end-date picker is shown: it can
    // stay stale-true after the picker unmounts on an endType switch.
    if (endType === 'ON_DATE' && (endDateInvalid || !endDate)) return false;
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
        // Anchor the picked calendar day + chosen wall-clock time in the
        // journal TZ, so each occurrence fires at that time and the stored
        // instant lands on the correct UTC day even when browser TZ ≠ journal TZ.
        startDate: combineLocalDateWithTime(
          startDate,
          startTime,
          tz,
        ).toISOString(),
        endType,
        endCount: endType === 'AFTER_COUNT' ? parseInt(endCount) : undefined,
        // Anchor the end boundary at END of the chosen day so an occurrence ON
        // that day is still included (the backend stops when occurrence >
        // endDate; with a non-midnight start time a 00:00 boundary would drop
        // the end-day occurrence).
        endDate:
          endType === 'ON_DATE' && endDate
            ? combineLocalDateWithTime(endDate, '23:59', tz).toISOString()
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

  const typeOptions = [
    {
      value: 'DEPOSIT' as const,
      label: t('cashflows.deposit'),
      activeColor: TYPE_COLORS.DEPOSIT,
    },
    {
      value: 'WITHDRAWAL' as const,
      label: t('cashflows.withdrawal'),
      activeColor: TYPE_COLORS.WITHDRAWAL,
    },
    {
      value: 'PROFIT' as const,
      label: t('cashflows.profit'),
      activeColor: TYPE_COLORS.PROFIT,
    },
    {
      value: 'COST' as const,
      label: t('cashflows.costLabel'),
      activeColor: TYPE_COLORS.COST,
    },
  ];

  // Localized unit noun for the "Repeat every N ___" suffix. Singular when the
  // interval is 1; the prior inline form lowercased the enum ("monthlys") and
  // bypassed i18n.
  const UNIT_KEY: Record<typeof frequency, [string, string]> = {
    DAILY: ['recurring.unitDay', 'recurring.unitDays'],
    WEEKLY: ['recurring.unitWeek', 'recurring.unitWeeks'],
    MONTHLY: ['recurring.unitMonth', 'recurring.unitMonths'],
    YEARLY: ['recurring.unitYear', 'recurring.unitYears'],
  };
  const [oneUnitKey, manyUnitKey] = UNIT_KEY[frequency];
  const unitLabel = interval === '1' ? t(oneUnitKey) : t(manyUnitKey);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        ref={setDialogEl}
        className="max-h-[90vh] max-w-lg overflow-y-auto"
      >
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
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Type — segmented selector (same reusable control as the txn form). */}
          <div className="space-y-2">
            <Label>{t('common.type')}</Label>
            <SlideTabSelector
              options={typeOptions}
              value={type}
              onChange={setType}
            />
          </div>

          {/* Amount + currency fused into one reusable field. */}
          <div className="space-y-2">
            <Label htmlFor="amount">{t('common.amount')}</Label>
            <AmountCurrencyField
              id="amount"
              amount={amount}
              onAmountChange={setAmount}
              currency={selectedCurrency}
              onCurrencyChange={setSelectedCurrency}
            />
          </div>

          {/* Frequency + interval ("Repeat every N units"). */}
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
                <span className="text-sm text-fg-muted">{unitLabel}</span>
              </div>
            </div>
          </div>

          {/* Start date + time of day — each generated occurrence fires at this
              wall-clock time (mirrors the one-off dialogs). */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{t('recurring.startDate')}</Label>
              <DateTimePicker
                value={startDate}
                onChange={(newValue) => setStartDate(newValue)}
                onInvalidChange={setStartDateInvalid}
              />
            </div>
            <div className="space-y-2">
              <Label>{t('common.time')}</Label>
              <TimePicker
                value={startTime}
                onChange={setStartTime}
                onInvalidChange={setStartTimeInvalid}
                portalContainer={dialogEl}
              />
            </div>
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
                className="cursor-pointer text-sm font-normal"
              >
                {t('cashflows.backfillFromStartDate')}
              </Label>
            </div>
          )}

          {/* End condition. */}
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
                  onInvalidChange={setEndDateInvalid}
                />
              </div>
            )}
          </div>

          {/* Remarks. */}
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

          <div className="flex gap-2 pt-1">
            <Button
              type="submit"
              className="flex-1 bg-primary-fill hover:bg-primary-fill-hover"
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
