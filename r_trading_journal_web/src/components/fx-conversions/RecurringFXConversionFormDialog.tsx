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
import { AmountCurrencyField } from '../ds-primitives/amount-currency-field';
import { CURRENCY_CODES } from '../ds-primitives/currency-select';
import { Checkbox } from '../ds-primitives/checkbox';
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
import { ArrowRight } from 'lucide-react';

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
  // The TimePicker popover portals into the dialog so it isn't clipped.
  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null);

  // No toAmount: the target amount of each generated occurrence is computed
  // from the latest FX rate at generation time, so the form only collects the
  // source amount + the two currencies.
  const [fromCurrency, setFromCurrency] = useState(currency);
  const [fromAmount, setFromAmount] = useState<Decimal | null>(null);
  const [toCurrency, setToCurrency] = useState('');
  const [transactionCostCurrency, setTransactionCostCurrency] =
    useState(currency);
  const [transactionCost, setTransactionCost] = useState<Decimal | null>(ZERO);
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
  // Create-only: backfill every occurrence from startDate up to today.
  const [backfillFromStartDate, setBackfillFromStartDate] = useState(false);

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
      setStartTime(formatTime(new Date(editingRecurring.startDate), tz));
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
      setTransactionCostCurrency(currency);
      setTransactionCost(ZERO);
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
    }
    // Backfill is a create-only choice; always start unchecked.
    setBackfillFromStartDate(false);
  }, [isOpen, editingRecurring, currency, tz]);

  const isFormValid = () => {
    if (startDateInvalid || startTimeInvalid) return false;
    if (!startDate || !fromCurrency || !fromAmount || fromAmount.lte(0))
      return false;
    if (!toCurrency) return false;
    if (
      !transactionCostCurrency ||
      transactionCost === null ||
      transactionCost.lt(0)
    )
      return false;
    if (!interval || parseInt(interval) <= 0) return false;
    if (endType === 'AFTER_COUNT' && (!endCount || parseInt(endCount) <= 0))
      return false;
    // endDateInvalid only matters while the end-date picker is shown: it can
    // stay stale-true after the picker unmounts on an endType switch.
    if (endType === 'ON_DATE' && (endDateInvalid || !endDate)) return false;
    return true;
  };

  // Localized unit noun for the "Repeat every N ___" suffix (mirrors the
  // recurring-cashflow dialog).
  const UNIT_KEY: Record<typeof frequency, [string, string]> = {
    DAILY: ['recurring.unitDay', 'recurring.unitDays'],
    WEEKLY: ['recurring.unitWeek', 'recurring.unitWeeks'],
    MONTHLY: ['recurring.unitMonth', 'recurring.unitMonths'],
    YEARLY: ['recurring.unitYear', 'recurring.unitYears'],
  };
  const [oneUnitKey, manyUnitKey] = UNIT_KEY[frequency];
  const unitLabel = interval === '1' ? t(oneUnitKey) : t(manyUnitKey);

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
        transactionCostCurrency: transactionCostCurrency.toUpperCase(),
        // Non-null by construction: isFormValid() blocks submit while the cost
        // is null, so assert rather than `?? ZERO` (which would quietly turn a
        // genuinely-cleared cost into 0 — convention 14).
        transactionCost: transactionCost!,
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
        // Create-only flag (omit when false / on edit). Carried through the
        // serializer's spread; the backend backfills occurrences from startDate.
        backfillFromStartDate: backfillFromStartDate || undefined,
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
      <DialogContent
        ref={setDialogEl}
        className="max-h-[90vh] max-w-lg overflow-y-auto"
      >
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
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Conversion: source amount + currency → target currency only. The
              target amount is computed from the latest rate at generation time,
              so there is no to-amount input — which lets From → To fit one row. */}
          <div className="space-y-2">
            <Label>{t('fxConversions.conversion')}</Label>
            {/* Two-row grid (labels row · fields row) sharing the same 3
                columns [From=1fr · arrow=auto · To=112px], so each label sits
                exactly over its field and the From/To controls align by
                construction — no dependence on the two controls being identical
                heights. `items-center` vertically centres the arrow on the
                fields. */}
            <div className="grid grid-cols-[1fr_auto_112px] items-center gap-x-2 gap-y-1.5">
              <Label
                htmlFor="rec-fromAmount"
                className="text-xs font-normal text-fg-muted"
              >
                {t('common.from')}
              </Label>
              <span aria-hidden="true" />
              <Label
                htmlFor="rec-toCurrency"
                className="text-xs font-normal text-fg-muted"
              >
                {t('common.to')}
              </Label>

              <div className="min-w-0">
                <AmountCurrencyField
                  id="rec-fromAmount"
                  amount={fromAmount}
                  onAmountChange={setFromAmount}
                  currency={fromCurrency}
                  onCurrencyChange={setFromCurrency}
                />
              </div>
              <ArrowRight className="h-4 w-4 text-fg-muted" />
              {/* Placeholder is the short "Select" (not "Currency", which
                  overflows this code-sized field and truncated to "Curren…").
                  Height matches the AmountCurrencyField; codes are already
                  uppercase so no `uppercase` class. */}
              <Select value={toCurrency} onValueChange={setToCurrency}>
                <SelectTrigger
                  id="rec-toCurrency"
                  style={{ height: 'var(--control-h-xl)' }}
                  className="w-full font-semibold"
                >
                  <SelectValue placeholder={t('common.select')} />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_CODES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-fg-muted">
              {t('fxConversions.recurringRateHint')}
            </p>
          </div>

          {/* Transaction cost — amount + currency fused, like From. */}
          <div className="space-y-2">
            <Label htmlFor="rec-cost">
              {t('fxConversions.transactionCost')}
            </Label>
            <AmountCurrencyField
              id="rec-cost"
              amount={transactionCost}
              onAmountChange={setTransactionCost}
              currency={transactionCostCurrency}
              onCurrencyChange={setTransactionCostCurrency}
            />
          </div>

          {/* Frequency + interval ("Repeat every N units"). */}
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
              <div className="flex items-center gap-2">
                <Input
                  id="rec-interval"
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
              wall-clock time (mirrors the one-off FX dialog). */}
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

          {/* Create-only: backfill past occurrences from startDate to today.
              Each backfilled conversion is valued at the LATEST rate (no
              historical FX is stored) — the hint discloses this at the choice. */}
          {!editingRecurring && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="rec-backfillFromStartDate"
                  checked={backfillFromStartDate}
                  onCheckedChange={(v) => setBackfillFromStartDate(!!v)}
                />
                <Label
                  htmlFor="rec-backfillFromStartDate"
                  className="cursor-pointer text-sm font-normal"
                >
                  {t('fxConversions.backfillFromStartDate')}
                </Label>
              </div>
              <p className="ml-6 text-xs text-fg-muted">
                {t('fxConversions.backfillRateHint')}
              </p>
            </div>
          )}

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
                onInvalidChange={setEndDateInvalid}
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
              className="flex-1 bg-primary-fill hover:bg-primary-fill-hover"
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
