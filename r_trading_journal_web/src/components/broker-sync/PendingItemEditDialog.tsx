import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Loader2, RotateCcw } from 'lucide-react';
import {
  BROKER_PENDING_REMARKS_MAX_LENGTH,
  type BrokerCashflowType,
  type BrokerPendingItem,
  type BrokerValidationErrorCode,
} from '../../utils/api';
import type { Tag } from '../../types';
import {
  useApproveBrokerPendingItems,
  useUpdateBrokerPendingItem,
} from '../../hooks';
import {
  combineLocalDateWithTime,
  formatTime,
  localDateForDisplay,
} from '../../utils/datetime';
import { parseDecimal } from '../../utils/decimal';
import { useDialog } from '../DialogProvider';
import { AnnouncementBanner } from '../ds';
import { Button } from '../ds-primitives/button';
import { CurrencySelect } from '../ds-primitives/currency-select';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import { DecimalInput } from '../ds-primitives/decimal-input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ds-primitives/dialog';
import { DialogTimePicker } from '../ds-primitives/dialog-time-picker';
import { Input } from '../ds-primitives/input';
import { Label } from '../ds-primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';
import {
  TARGET_AUTO_MATCH,
  TARGET_CREATE_NEW,
  buildPendingUpdatePayload,
  canonicalizeAndValidateDraftDecimals,
  deriveResetValuesFromRaw,
  initialFormValuesFromItem,
  initialTargetChoice,
  parseNewPositionGroupKey,
  resolveBrokerSyncErrorMessage,
  resolveValidationErrorText,
  type PendingEditFormValues,
  type TargetPositionOption,
} from './brokerSyncFormat';

export interface PendingItemEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: BrokerPendingItem | null;
  userTimezone: string;
  reportTimezone: string;
  tags: Tag[];
  positions: TargetPositionOption[];
  onSaved?: (item: BrokerPendingItem) => void;
  onApproved?: (itemId: string) => void;
}

const CASHFLOW_TYPES: BrokerCashflowType[] = [
  'DEPOSIT',
  'WITHDRAWAL',
  'COST',
  'PROFIT',
];

const CASHFLOW_LABEL_KEYS: Record<BrokerCashflowType, string> = {
  DEPOSIT: 'cashflows.deposit',
  WITHDRAWAL: 'cashflows.withdrawal',
  COST: 'cashflows.cost',
  PROFIT: 'cashflows.profit',
};

function PendingItemEditDialogBody({
  onOpenChange,
  item,
  userTimezone,
  reportTimezone,
  tags,
  positions,
  onSaved,
  onApproved,
}: Omit<PendingItemEditDialogProps, 'open' | 'item'> & {
  item: BrokerPendingItem;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const updateMutation = useUpdateBrokerPendingItem();
  const approveMutation = useApproveBrokerPendingItems();

  // Keep the diff baseline local so a partial PATCH (e.g. Save & Approve stopping on validation errors) stays in sync without remounting the dialog.
  const [baselineItem, setBaselineItem] = useState<BrokerPendingItem>(item);
  const [rawOpen, setRawOpen] = useState(false);
  const [resetNotice, setResetNotice] = useState(false);
  const [dateInvalid, setDateInvalid] = useState(false);
  const [dateClearedError, setDateClearedError] = useState(false);
  const [timeInvalid, setTimeInvalid] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [liveErrors, setLiveErrors] = useState<BrokerValidationErrorCode[]>(
    () => item.validationErrors,
  );
  const [activeAction, setActiveAction] = useState<'save' | 'approve' | null>(
    null,
  );

  const form = useForm<PendingEditFormValues>({
    defaultValues: initialFormValuesFromItem(item),
  });

  const { control, reset, setValue, getValues, handleSubmit } = form;

  const draftSymbol = useWatch({ control, name: 'symbol' });
  const draftCurrency = useWatch({ control, name: 'currency' });
  const currentDateIso = useWatch({ control, name: 'dateIso' });
  const targetChoice = useWatch({ control, name: 'targetChoice' });

  const itemAssetType: 'STOCK' | 'CRYPTO' =
    baselineItem.draftPayload.recordKind === 'TRADE' &&
    baselineItem.draftPayload.assetType === 'CRYPTO'
      ? 'CRYPTO'
      : 'STOCK';

  const compatiblePositions = useMemo(() => {
    const normalizedCurrency = (draftCurrency ?? '').trim().toUpperCase();
    return positions.filter(
      (pos) =>
        pos.assetType === itemAssetType &&
        (!normalizedCurrency || pos.currency === normalizedCurrency),
    );
  }, [positions, itemAssetType, draftCurrency]);

  const missingSelectedPositionId = useMemo(() => {
    if (
      baselineItem.recordKind !== 'TRADE' &&
      baselineItem.recordKind !== 'DIVIDEND'
    ) {
      return null;
    }
    if (
      targetChoice &&
      targetChoice !== TARGET_CREATE_NEW &&
      targetChoice !== TARGET_AUTO_MATCH &&
      !compatiblePositions.some((p) => p.id === targetChoice)
    ) {
      return targetChoice;
    }
    return null;
  }, [baselineItem.recordKind, targetChoice, compatiblePositions]);

  // Keep the Date object stable across keystrokes so DateTimePicker doesn't overwrite uncommitted text.
  const displayDate = useMemo(() => {
    if (!currentDateIso) return null;
    const parsed = new Date(currentDateIso);
    if (Number.isNaN(parsed.getTime())) return null;
    return localDateForDisplay(parsed, userTimezone);
  }, [currentDateIso, userTimezone]);

  const displayTime = useMemo(() => {
    if (!currentDateIso) return '12:00';
    const parsed = new Date(currentDateIso);
    if (Number.isNaN(parsed.getTime())) return '12:00';
    return formatTime(parsed, userTimezone);
  }, [currentDateIso, userTimezone]);

  const isBusy =
    updateMutation.isPending ||
    approveMutation.isPending ||
    activeAction !== null;

  const handleDateChange = (nextLocalDate: Date | null) => {
    if (!nextLocalDate) {
      setDateClearedError(true);
      return;
    }
    setDateClearedError(false);
    const nextIso = combineLocalDateWithTime(
      nextLocalDate,
      displayTime,
      userTimezone,
    ).toISOString();
    setValue('dateIso', nextIso, { shouldDirty: true });
    setValue('dateChanged', true);
  };

  const handleTimeChange = (nextHHMM: string) => {
    if (!displayDate) return;
    const nextIso = combineLocalDateWithTime(
      displayDate,
      nextHHMM,
      userTimezone,
    ).toISOString();
    setValue('dateIso', nextIso, { shouldDirty: true });
    setValue('dateChanged', true);
  };

  const reconcileTargetForCurrency = (nextCurrency: string) => {
    if (
      baselineItem.recordKind !== 'TRADE' &&
      baselineItem.recordKind !== 'DIVIDEND'
    ) {
      return;
    }
    const baselineCurrency =
      baselineItem.draftPayload.recordKind === 'TRADE' ||
      baselineItem.draftPayload.recordKind === 'DIVIDEND'
        ? baselineItem.draftPayload.currency
        : '';
    const selected = getValues('targetChoice');
    const selectedStillCompatible =
      selected === TARGET_CREATE_NEW ||
      selected === TARGET_AUTO_MATCH ||
      positions.some(
        (p) =>
          p.id === selected &&
          p.assetType === itemAssetType &&
          p.currency === nextCurrency,
      );

    if (!selectedStillCompatible) {
      setValue(
        'targetChoice',
        baselineItem.recordKind === 'TRADE'
          ? TARGET_CREATE_NEW
          : TARGET_AUTO_MATCH,
      );
      setValue('targetDirty', false);
    } else if (nextCurrency === baselineCurrency && !getValues('targetDirty')) {
      setValue('targetChoice', initialTargetChoice(baselineItem));
    }
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    setValue('currency', nextCurrency, { shouldDirty: true });
    reconcileTargetForCurrency(nextCurrency);
  };

  const handleResetToRaw = () => {
    const rawValues = deriveResetValuesFromRaw(baselineItem, reportTimezone);
    const current = getValues();
    const nextValues: PendingEditFormValues = {
      ...current,
      ...rawValues,
      tags: current.tags,
    };
    reset(nextValues);
    if (rawValues.currency) {
      reconcileTargetForCurrency(rawValues.currency);
    }
    setDateClearedError(false);
    setResetNotice(true);
    setSubmitError(null);
  };

  const persistItem = async (
    values: PendingEditFormValues,
    andApprove: boolean,
  ) => {
    if (dateInvalid || dateClearedError || timeInvalid) {
      if (dateClearedError) {
        setSubmitError(t('brokerSync.editDialog.dateRequired'));
      }
      return;
    }

    const decimalCheck = canonicalizeAndValidateDraftDecimals(
      baselineItem.recordKind,
      values,
    );
    if (!decimalCheck.valid) {
      setSubmitError(t('brokerSync.validation.INVALID_AMOUNT'));
      return;
    }

    setSubmitError(null);
    setActiveAction(andApprove ? 'approve' : 'save');
    try {
      const payload = buildPendingUpdatePayload(
        baselineItem,
        decimalCheck.normalized,
      );
      let latest = baselineItem;
      if (Object.keys(payload).length > 0) {
        latest = await updateMutation.mutateAsync({
          id: baselineItem.id,
          input: payload,
        });
        setBaselineItem(latest);
        setLiveErrors(latest.validationErrors);
        onSaved?.(latest);
      }

      if (!andApprove) {
        dialog.success(t('brokerSync.editDialog.savedDraft'));
        onOpenChange(false);
        return;
      }

      if (latest.validationErrors.length > 0) {
        setSubmitError(t('brokerSync.errors.ITEM_VALIDATION_FAILED'));
        return;
      }

      await approveMutation.mutateAsync([baselineItem.id]);
      onApproved?.(baselineItem.id);
      onOpenChange(false);
    } catch (err) {
      setSubmitError(resolveBrokerSyncErrorMessage(err, t));
    } finally {
      setActiveAction(null);
    }
  };

  const baselineMatchesIdentity =
    (baselineItem.draftPayload.recordKind === 'TRADE' ||
      baselineItem.draftPayload.recordKind === 'DIVIDEND') &&
    draftSymbol.trim().toUpperCase() === baselineItem.draftPayload.symbol &&
    draftCurrency.trim().toUpperCase() === baselineItem.draftPayload.currency;
  const needsCurrencyConfirm = liveErrors.includes('CURRENCY_UNCONFIRMED');
  const otherErrors = liveErrors.filter((c) => c !== 'CURRENCY_UNCONFIRMED');

  const newGroupParsed =
    baselineMatchesIdentity && baselineItem.targetMode === 'CREATE_NEW'
      ? parseNewPositionGroupKey(baselineItem.newPositionGroupKey)
      : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit((values) => persistItem(values, false))(e);
      }}
      className="space-y-4"
    >
      {needsCurrencyConfirm && (
        <AnnouncementBanner
          tone="warning"
          toneLabel={t('a11y.bannerTone.warning')}
        >
          {t('brokerSync.editDialog.currencyUnconfirmedHint')}
        </AnnouncementBanner>
      )}

      {otherErrors.length > 0 && (
        <AnnouncementBanner
          tone="danger"
          toneLabel={t('a11y.bannerTone.danger')}
        >
          <ul className="space-y-0.5">
            {otherErrors.map((code) => (
              <li key={code}>{resolveValidationErrorText(code, t)}</li>
            ))}
          </ul>
        </AnnouncementBanner>
      )}

      {submitError && (
        <AnnouncementBanner
          tone="danger"
          toneLabel={t('a11y.bannerTone.danger')}
        >
          {submitError}
        </AnnouncementBanner>
      )}

      {resetNotice && (
        <AnnouncementBanner tone="info" toneLabel={t('a11y.bannerTone.info')}>
          {t('brokerSync.editDialog.resetHint')}
        </AnnouncementBanner>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>{t('common.date')}</Label>
          <DateTimePicker
            value={displayDate}
            onChange={handleDateChange}
            onInvalidChange={setDateInvalid}
            disabled={isBusy}
          />
          {dateClearedError && (
            <p className="text-xs text-destructive">
              {t('brokerSync.editDialog.dateRequired')}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>{t('common.time')}</Label>
          <DialogTimePicker
            value={displayTime}
            onChange={handleTimeChange}
            onInvalidChange={setTimeInvalid}
            disabled={isBusy}
          />
        </div>
      </div>

      {baselineItem.recordKind === 'TRADE' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-symbol">
                {t('brokerSync.editDialog.symbol')}
              </Label>
              <Controller
                control={control}
                name="symbol"
                render={({ field }) => (
                  <Input
                    id="bs-symbol"
                    maxLength={32}
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-side">{t('brokerSync.editDialog.side')}</Label>
              <Controller
                control={control}
                name="side"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  >
                    <SelectTrigger id="bs-side">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BUY">
                        {t('transactions.buy')}
                      </SelectItem>
                      <SelectItem value="SELL">
                        {t('transactions.sell')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-qty">
                {t('brokerSync.editDialog.quantity')}
              </Label>
              <Controller
                control={control}
                name="quantity"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-qty"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-price">
                {t('brokerSync.editDialog.price')}
              </Label>
              <Controller
                control={control}
                name="price"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-price"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-fees">{t('brokerSync.editDialog.fees')}</Label>
              <Controller
                control={control}
                name="fees"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-fees"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-currency">{t('common.currency')}</Label>
              <Controller
                control={control}
                name="currency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-currency"
                    value={field.value}
                    onValueChange={handleCurrencyChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>
        </>
      )}

      {baselineItem.recordKind === 'DIVIDEND' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-symbol">
                {t('brokerSync.editDialog.symbol')}
              </Label>
              <Controller
                control={control}
                name="symbol"
                render={({ field }) => (
                  <Input
                    id="bs-symbol"
                    maxLength={32}
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-currency">{t('common.currency')}</Label>
              <Controller
                control={control}
                name="currency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-currency"
                    value={field.value}
                    onValueChange={handleCurrencyChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bs-amount">
              {t('brokerSync.editDialog.amount')}
            </Label>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <DecimalInput
                  id="bs-amount"
                  value={parseDecimal(field.value)}
                  onChange={(_d, raw) => field.onChange(raw.replace(/,/g, ''))}
                  disabled={isBusy}
                />
              )}
            />
          </div>
        </>
      )}

      {baselineItem.recordKind === 'CASHFLOW' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-cf-type">
                {t('brokerSync.editDialog.cashflowType')}
              </Label>
              <Controller
                control={control}
                name="type"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  >
                    <SelectTrigger id="bs-cf-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CASHFLOW_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {t(CASHFLOW_LABEL_KEYS[type])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-currency">{t('common.currency')}</Label>
              <Controller
                control={control}
                name="currency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-currency"
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bs-amount">
              {t('brokerSync.editDialog.amount')}
            </Label>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <DecimalInput
                  id="bs-amount"
                  value={parseDecimal(field.value)}
                  onChange={(_d, raw) => field.onChange(raw.replace(/,/g, ''))}
                  disabled={isBusy}
                />
              )}
            />
          </div>
        </>
      )}

      {baselineItem.recordKind === 'FX_CONVERSION' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-from-ccy">
                {t('brokerSync.editDialog.fromCurrency')}
              </Label>
              <Controller
                control={control}
                name="fromCurrency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-from-ccy"
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-from-amt">
                {t('brokerSync.editDialog.fromAmount')}
              </Label>
              <Controller
                control={control}
                name="fromAmount"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-from-amt"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-to-ccy">
                {t('brokerSync.editDialog.toCurrency')}
              </Label>
              <Controller
                control={control}
                name="toCurrency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-to-ccy"
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-to-amt">
                {t('brokerSync.editDialog.toAmount')}
              </Label>
              <Controller
                control={control}
                name="toAmount"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-to-amt"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bs-fx-cost">
                {t('brokerSync.editDialog.transactionCost')}
              </Label>
              <Controller
                control={control}
                name="transactionCost"
                render={({ field }) => (
                  <DecimalInput
                    id="bs-fx-cost"
                    value={parseDecimal(field.value)}
                    onChange={(_d, raw) =>
                      field.onChange(raw.replace(/,/g, ''))
                    }
                    disabled={isBusy}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bs-fx-cost-ccy">
                {t('brokerSync.editDialog.transactionCostCurrency')}
              </Label>
              <Controller
                control={control}
                name="transactionCostCurrency"
                render={({ field }) => (
                  <CurrencySelect
                    id="bs-fx-cost-ccy"
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isBusy}
                  />
                )}
              />
            </div>
          </div>
        </>
      )}

      {(baselineItem.recordKind === 'TRADE' ||
        baselineItem.recordKind === 'DIVIDEND') && (
        <div className="space-y-1.5">
          <Label htmlFor="bs-target">
            {t('brokerSync.editDialog.targetPosition')}
          </Label>
          <Controller
            control={control}
            name="targetChoice"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(next) => {
                  field.onChange(next);
                  setValue('targetDirty', true, { shouldDirty: true });
                }}
                disabled={isBusy}
              >
                <SelectTrigger id="bs-target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {baselineItem.recordKind === 'TRADE' ? (
                    <SelectItem value={TARGET_CREATE_NEW}>
                      {newGroupParsed
                        ? t(
                            'brokerSync.target.createNewGrouped',
                            newGroupParsed,
                          )
                        : t('brokerSync.target.createNew')}
                    </SelectItem>
                  ) : (
                    <SelectItem value={TARGET_AUTO_MATCH}>
                      {t('brokerSync.target.autoMatch')}
                    </SelectItem>
                  )}
                  {missingSelectedPositionId && (
                    <SelectItem value={missingSelectedPositionId}>
                      {t('brokerSync.target.unknownPosition', {
                        id: missingSelectedPositionId.slice(0, 8),
                      })}
                    </SelectItem>
                  )}
                  {compatiblePositions.map((pos) => (
                    <SelectItem key={pos.id} value={pos.id}>
                      {pos.ticker} ({pos.currency} ·{' '}
                      {t(
                        pos.isOpen
                          ? 'brokerSync.target.openTag'
                          : 'brokerSync.target.closedTag',
                      )}
                      )
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {baselineItem.recordKind === 'TRADE' &&
            targetChoice === TARGET_CREATE_NEW &&
            baselineMatchesIdentity &&
            baselineItem.newPositionGroupKey && (
              <p className="text-xs text-fg-muted">
                {t('brokerSync.editDialog.newGroupHint')} (
                <span className="font-mono">
                  {baselineItem.newPositionGroupKey}
                </span>
                )
              </p>
            )}
          {compatiblePositions.length === 0 && draftCurrency && (
            <p className="text-xs text-fg-muted">
              {t(
                itemAssetType === 'CRYPTO'
                  ? 'brokerSync.target.noCompatibleCrypto'
                  : 'brokerSync.target.noCompatible',
                {
                  currency: draftCurrency.trim().toUpperCase(),
                },
              )}
            </p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label>{t('brokerSync.editDialog.tags')}</Label>
        <Controller
          control={control}
          name="tags"
          render={({ field }) => (
            <TagSelector
              value={field.value}
              options={tags}
              onChange={field.onChange}
            />
          )}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="bs-remarks">{t('brokerSync.editDialog.remarks')}</Label>
        <Controller
          control={control}
          name="remarks"
          render={({ field }) => (
            <Textarea
              id="bs-remarks"
              rows={2}
              maxLength={BROKER_PENDING_REMARKS_MAX_LENGTH}
              value={field.value}
              onChange={(e) => field.onChange(e.target.value)}
              disabled={isBusy}
            />
          )}
        />
      </div>

      <div className="rounded-lg border border-border">
        <button
          type="button"
          onClick={() => setRawOpen((v) => !v)}
          aria-expanded={rawOpen}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-fg-muted hover:text-fg transition-colors"
        >
          <span>
            {t(
              rawOpen
                ? 'brokerSync.editDialog.rawDataHide'
                : 'brokerSync.editDialog.rawDataShow',
            )}
          </span>
          {rawOpen ? (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" aria-hidden />
          )}
        </button>
        {rawOpen && (
          <pre className="border-t border-border bg-surface-sunken/60 p-3 text-[11px] leading-relaxed text-fg overflow-x-auto max-h-48">
            {JSON.stringify(baselineItem.rawPayload, null, 2)}
          </pre>
        )}
      </div>

      <DialogFooter className="flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2">
        <div>
          {baselineItem.provider === 'IBKR' && (
            <Button
              type="button"
              variant="quiet"
              size="sm"
              disabled={isBusy}
              onClick={handleResetToRaw}
              className="w-full sm:w-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('brokerSync.actions.resetToIbkr')}
            </Button>
          )}
        </div>
        <div className="flex flex-col-reverse sm:flex-row gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={isBusy}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="ghost"
            disabled={isBusy || dateInvalid || timeInvalid}
          >
            {activeAction === 'save' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('common.saving')}
              </>
            ) : (
              t('brokerSync.actions.saveDraft')
            )}
          </Button>
          <Button
            type="button"
            disabled={isBusy || dateInvalid || timeInvalid}
            onClick={() =>
              void handleSubmit((values) => persistItem(values, true))()
            }
          >
            {activeAction === 'approve' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('brokerSync.actions.approving')}
              </>
            ) : (
              t('brokerSync.actions.saveAndApprove')
            )}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function PendingItemEditDialog({
  open,
  onOpenChange,
  item,
  userTimezone,
  reportTimezone,
  tags,
  positions,
  onSaved,
  onApproved,
}: PendingItemEditDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('brokerSync.editDialog.title')}</DialogTitle>
          <DialogDescription>
            {t('brokerSync.editDialog.description')}
          </DialogDescription>
        </DialogHeader>
        {open && item && (
          <PendingItemEditDialogBody
            key={item.id}
            onOpenChange={onOpenChange}
            item={item}
            userTimezone={userTimezone}
            reportTimezone={reportTimezone}
            tags={tags}
            positions={positions}
            onSaved={onSaved}
            onApproved={onApproved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
