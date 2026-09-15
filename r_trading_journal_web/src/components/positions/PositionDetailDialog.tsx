import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Calendar,
  Info,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  ClosedPosition,
  OpenPosition,
  PositionRecord,
  Tag,
  Transaction,
} from '../../types';
import { Decimal, formatDecimal } from '../../utils/decimal';
import { ManualPriceStatInput } from './ManualPriceEditor';
import { isValidTargetNavPercent } from '../../utils/positionTargetNav';
import {
  averageCostPrice,
  dilutedCostPrice,
  formatCurrency,
  formatNumberClean,
  formatPriceCompact,
  positionReturnFraction,
} from '../../utils/calculations';
import { showsDilutedCost } from './positionCostDisplay';
import {
  useDeletePosition,
  useDeleteTransaction,
  useUpdatePosition,
  useTransactionsByPosition,
  useUserTimezone,
} from '../../hooks';
import {
  combineLocalDateWithTime,
  formatDate,
  formatTime,
  localDateForDisplay,
} from '../../utils/datetime';
import { useDialog } from '../DialogProvider';
import { useMasking } from '../../masking-context';
import { keepVisible } from '../../utils/masking';
import {
  TransactionFormDialog,
  type PositionForTxnForm,
} from '../transactions/TransactionFormDialog';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '../ds-primitives/dialog';
import { DateTimePicker } from '../ds-primitives/date-time-picker';
import { DecimalInput } from '../ds-primitives/decimal-input';
import { Button } from '../ds-primitives/button';
import { Textarea } from '../ds-primitives/textarea';
import { TagSelector } from '../TagSelector';
import { BenchmarkSelect } from '../ds-primitives/benchmark-select';
import { positionEditSignature } from './positionEditSignature';
import {
  deriveRUnit,
  computeLivePositionSizeInR,
  computeLiveCurrentRiskInR,
} from './positionRPreview';
import { TypeBadge } from '../ds-primitives/type-badge';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../ds-primitives/popover';
import { FitText } from '../ds/FitText';
import { FilterChip } from '../ds-primitives/filter-chip';
import { cn } from '../ds-primitives/utils';

interface PositionDetailDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  position: OpenPosition | ClosedPosition | null;
  positionRecord: PositionRecord | null;
  tags: Tag[];
  entryDateTime: Date | null;
  rPercentage: Decimal;
  baseCurrency: string;
  fxRates?: Record<string, number> | null;
  nav?: Decimal | null;
  onAddTransaction?: () => void;
}

type TxFilter = 'ALL' | 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';

const ZERO = new Decimal(0);

// ── Stat card shell ──────────────────────────────────────────────────────────
type StatHighlight = 'priceUp' | 'priceDown' | 'dividends';

function StatCard({
  label,
  hint,
  children,
  highlight,
  editable,
  className,
}: {
  label: string;
  /** Short meaning of the figure, opened from an info icon beside the label. */
  hint?: string;
  children: React.ReactNode;
  highlight?: StatHighlight;
  editable?: boolean;
  className?: string;
}) {
  const bg =
    highlight === 'priceUp'
      ? 'bg-price-up-soft ring-price-up/30'
      : highlight === 'priceDown'
        ? 'bg-price-down-soft ring-price-down/30'
        : highlight === 'dividends'
          ? 'bg-dividends-soft ring-dividends/30'
          : 'bg-surface ring-border';
  const labelColor =
    highlight === 'priceUp'
      ? 'fg-price-up'
      : highlight === 'priceDown'
        ? 'fg-price-down'
        : highlight === 'dividends'
          ? 'fg-dividends'
          : 'fg-muted';
  return (
    <div
      className={cn(
        'min-w-0 rounded-[10px] p-3 ring-1 transition-all',
        bg,
        editable &&
          'group cursor-text hover:bg-primary/[0.04] hover:ring-primary/40 has-[:focus-within]:!bg-surface has-[:focus-within]:ring-primary/70 has-[:focus-within]:ring-[1.5px]',
        className,
      )}
      onClick={
        editable
          ? (e) => {
              const input = (e.currentTarget as HTMLDivElement).querySelector(
                'input',
              );
              input?.focus();
            }
          : undefined
      }
    >
      <div
        className={cn(
          't-caption mb-0.5 flex items-center justify-between',
          labelColor,
        )}
      >
        <span className="inline-flex min-w-0 items-center gap-1">
          <span className="truncate">{label}</span>
          {hint && <StatHint label={label} hint={hint} />}
        </span>
        {editable && (
          <Pencil className="w-3 h-3 fg-primary opacity-0 group-hover:opacity-70 group-focus-within:!opacity-0 transition-opacity shrink-0" />
        )}
      </div>
      {children}
    </div>
  );
}

// Main value of a stat card. One line that shrinks to fit the card, so a long
// amount (e.g. a JPY-scale market value on a narrow phone) is never clipped or
// broken in the middle.
function StatVal({ value, className }: { value: string; className?: string }) {
  return (
    <FitText
      maxFontSize={15}
      className={cn('font-semibold tabular-nums whitespace-nowrap', className)}
    >
      {value}
    </FitText>
  );
}

// Info icon that opens a short explanation of a stat card. A click/tap
// popover (not a hover tooltip) so it also works on touch screens.
function StatHint({ label, hint }: { label: string; hint: string }) {
  const { t } = useTranslation();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('positions.aboutMetric', { metric: label })}
          className="-m-1.5 inline-flex shrink-0 items-center rounded-full p-1.5 opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <Info className="h-3 w-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-64 p-3 text-[12px] leading-snug">
        {hint}
      </PopoverContent>
    </Popover>
  );
}

// Secondary line in a stat card (smaller, muted by default)
function StatSub({ value, className }: { value: string; className?: string }) {
  return (
    <div
      className={cn(
        'text-[10.5px] tabular-nums mt-0.5',
        className ?? 'fg-muted',
      )}
    >
      {value}
    </div>
  );
}

// ── Transaction row ───────────────────────────────────────────────────────────
function TxRow({
  tx,
  impliedFxRate,
  baseCurrency,
  positionCurrency,
  onEdit,
  onDelete,
}: {
  tx: Transaction;
  impliedFxRate: Decimal | null;
  baseCurrency: string;
  positionCurrency: string;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}) {
  const { t } = useTranslation();
  const { mask } = useMasking();
  const hasQtyPrice =
    (tx.type === 'BUY' || tx.type === 'SELL') && tx.quantity && tx.price;
  const totalAmount =
    hasQtyPrice && tx.quantity && tx.price
      ? tx.quantity.mul(tx.price)
      : tx.amount;
  const showDual = !!impliedFxRate && positionCurrency !== baseCurrency;
  const totalAmountBase =
    showDual && impliedFxRate ? totalAmount.mul(impliedFxRate) : null;

  const colorCls =
    tx.type === 'BUY'
      ? 'bg-price-up-soft fg-price-up'
      : tx.type === 'SELL'
        ? 'bg-price-down-soft fg-price-down'
        : tx.type === 'DIVIDEND'
          ? 'bg-dividends-soft fg-dividends'
          : 'bg-surface-sunken fg-muted';

  const barColor =
    tx.type === 'BUY'
      ? 'bg-price-up'
      : tx.type === 'SELL'
        ? 'bg-price-down'
        : tx.type === 'DIVIDEND'
          ? 'bg-dividends'
          : 'bg-fg-muted';

  return (
    <div className="group relative rounded-lg px-3 py-2.5 min-h-[80px] hover:bg-surface-sunken/40">
      <div
        className={cn(
          'absolute left-0 top-2 bottom-2 w-[3px] rounded-r-sm',
          barColor,
        )}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={cn(
              'h-7 w-7 rounded-md flex items-center justify-center mt-0.5 shrink-0',
              colorCls,
            )}
          >
            {tx.type === 'BUY' && <ArrowDown className="w-3.5 h-3.5" />}
            {tx.type === 'SELL' && <ArrowUp className="w-3.5 h-3.5" />}
            {tx.type === 'DIVIDEND' && (
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v8M8 12h8" />
              </svg>
            )}
            {tx.type === 'OTHERS' && (
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="1" />
                <circle cx="19" cy="12" r="1" />
                <circle cx="5" cy="12" r="1" />
              </svg>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <TypeBadge variant={tx.type} />
            </div>
            {hasQtyPrice && tx.quantity && tx.price ? (
              <div className="mt-1 text-[12.5px] tabular-nums">
                <span className="font-semibold">
                  {mask(formatNumberClean(tx.quantity))}
                </span>
                <span className="fg-muted"> × </span>
                <span className="font-semibold">
                  {mask(formatNumberClean(tx.price))}
                </span>
              </div>
            ) : (
              tx.remarks && (
                <div className="mt-1 text-[12.5px] fg-muted truncate max-w-[160px]">
                  {tx.remarks}
                </div>
              )
            )}
            {tx.fees.gt(0) && (
              <div className="t-caption fg-muted mt-0.5">
                {t('common.fees')} {mask(formatNumberClean(tx.fees))}
              </div>
            )}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[13.5px] font-semibold tabular-nums">
            {mask(
              totalAmountBase
                ? formatCurrency(totalAmountBase, baseCurrency)
                : formatCurrency(totalAmount, positionCurrency),
            )}
          </div>
          {totalAmountBase && (
            <div className="t-caption fg-muted tabular-nums mt-0.5">
              {mask(formatCurrency(totalAmount, positionCurrency))}
            </div>
          )}
        </div>
      </div>

      {/* Hover action buttons — absolute so they float above the bottom padding zone */}
      <div className="absolute bottom-2 right-2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEdit(tx);
          }}
          className="p-1 rounded fg-muted hover:text-fg hover:bg-surface-sunken transition-colors"
          title={t('actions.editTransaction')}
        >
          <Pencil className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(tx);
          }}
          className="p-1 rounded fg-muted hover:text-destructive hover:bg-destructive/10 transition-colors"
          title={t('common.delete')}
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export function PositionDetailDialog({
  isOpen,
  onOpenChange,
  position: positionProp,
  positionRecord,
  tags,
  entryDateTime,
  rPercentage,
  baseCurrency,
  fxRates,
  nav,
  onAddTransaction,
}: PositionDetailDialogProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const dialog = useDialog();
  const { mask } = useMasking();
  const updatePositionMutation = useUpdatePosition();
  const deletePositionMutation = useDeletePosition();
  const deleteTransactionMutation = useDeleteTransaction();
  const isSubmitting =
    updatePositionMutation.isPending || deletePositionMutation.isPending;

  // Normalize ClosedPosition → OpenPosition shape so the rest of the dialog
  // renders uniformly. ClosedPosition has no live fields (quantity, avgEntry,
  // market value, etc.) so they default to zero/null.
  const position: OpenPosition | null = useMemo(() => {
    if (!positionProp) return null;
    if ('isOpen' in positionProp) return positionProp;
    const c = positionProp;
    return {
      ...c,
      quantity: ZERO,
      initialEntry: null,
      avgEntry: ZERO,
      currentPrice: null,
      // Live / window fields are meaningless for a closed position → null gaps,
      // never fabricated 0 (convention 14).
      change: null,
      changePercent: null,
      marketValue: ZERO,
      marketValueInBase: ZERO,
      totalPnl: c.realisedPnl,
      unrealisedPnl: ZERO,
      realisedPnl: c.realisedPnl,
      // Closed-position normalization: `lifetimeCostBasis: null` makes the
      // lifetime-return helper return null (no header %), and quantity 0 makes
      // both cost helpers (average + diluted) return null (`--`).
      lifetimeCostBasis: null,
      percentOfNav: ZERO,
      riskInR: null,
      positionSizeInR: null,
      isOpen: false,
      benchmarkPriceAtEntry: null,
      benchmarkPriceAtWindowEnd: null,
    };
  }, [positionProp]);

  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [isEditTxOpen, setIsEditTxOpen] = useState(false);

  const [editEntryDateTime, setEditEntryDateTime] = useState<Date | null>(null);
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editInitialStopLoss, setEditInitialStopLoss] =
    useState<Decimal | null>(null);
  const [editCurrentStopLoss, setEditCurrentStopLoss] =
    useState<Decimal | null>(null);
  const [editBenchmark, setEditBenchmark] = useState<string | null>(null);
  const [editTargetNavPercent, setEditTargetNavPercent] =
    useState<Decimal | null>(null);
  const [editRemarks, setEditRemarks] = useState('');
  // Signature of the edit fields at the moment of the last successful save (or
  // the value we optimistically committed). While the live edits still match
  // it, the form is treated as clean — this bridges the window between the save
  // resolving and the position query refetching, so the action buttons don't
  // flicker back to an "unsaved" state. Reset to null on open / discard.
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [isDateEditing, setIsDateEditing] = useState(false);
  const [txFilter, setTxFilter] = useState<TxFilter>('ALL');
  const [mobileTab, setMobileTab] = useState<'details' | 'transactions'>(
    'details',
  );

  const txQuery = useTransactionsByPosition(
    positionRecord?.id ?? '',
    isOpen && !!positionRecord?.id,
  );

  useEffect(() => {
    if (isOpen && positionRecord) {
      setEditEntryDateTime(entryDateTime);
      setEditTags(positionRecord.tags);
      setEditInitialStopLoss(positionRecord.initialStopLoss);
      setEditCurrentStopLoss(positionRecord.currentStopLoss);
      setEditBenchmark(positionRecord.benchmark ?? null);
      setEditTargetNavPercent(positionRecord.targetNavPercent);
      setEditRemarks(positionRecord.remarks ?? '');
      setSavedSignature(null);
      setIsDateEditing(false);
      setTxFilter('ALL');
      setMobileTab('details');
      setEditingTx(null);
      setIsEditTxOpen(false);
    }
  }, [positionRecord?.id, isOpen]);

  // Signatures of the live edit values and the saved record baseline — a single
  // source of truth for what makes the form dirty (see positionEditSignature).
  const editSignature = useMemo(
    () =>
      positionEditSignature({
        entryDateTime: editEntryDateTime,
        tags: editTags,
        initialStopLoss: editInitialStopLoss,
        currentStopLoss: editCurrentStopLoss,
        benchmark: editBenchmark,
        targetNavPercent: editTargetNavPercent,
        remarks: editRemarks,
      }),
    [
      editEntryDateTime,
      editTags,
      editInitialStopLoss,
      editCurrentStopLoss,
      editBenchmark,
      editTargetNavPercent,
      editRemarks,
    ],
  );

  const recordSignature = useMemo(
    () =>
      positionRecord
        ? positionEditSignature({
            entryDateTime,
            tags: positionRecord.tags,
            initialStopLoss: positionRecord.initialStopLoss,
            currentStopLoss: positionRecord.currentStopLoss,
            benchmark: positionRecord.benchmark ?? null,
            targetNavPercent: positionRecord.targetNavPercent,
            remarks: positionRecord.remarks ?? '',
          })
        : null,
    [entryDateTime, positionRecord],
  );

  const isDirty = useMemo(() => {
    if (recordSignature === null) return false;
    // Just saved (and the edits are unchanged since) → clean, even if the
    // position query hasn't refetched the new record yet.
    if (editSignature === savedSignature) return false;
    return editSignature !== recordSignature;
  }, [editSignature, recordSignature, savedSignature]);

  const transactions: Transaction[] = txQuery.data ?? [];

  const txCounts = useMemo(
    () => ({
      ALL: transactions.length,
      BUY: transactions.filter((tx) => tx.type === 'BUY').length,
      SELL: transactions.filter((tx) => tx.type === 'SELL').length,
      DIVIDEND: transactions.filter((tx) => tx.type === 'DIVIDEND').length,
      OTHERS: transactions.filter((tx) => tx.type === 'OTHERS').length,
    }),
    [transactions],
  );

  const filteredTransactions = useMemo(
    () =>
      txFilter === 'ALL'
        ? transactions
        : transactions.filter((tx) => tx.type === txFilter),
    [transactions, txFilter],
  );

  const dividendTotal = useMemo(
    () =>
      transactions
        .filter((tx) => tx.type === 'DIVIDEND')
        .reduce((sum, tx) => sum.add(tx.amount), new Decimal(0)),
    [transactions],
  );

  const groupedTransactions = useMemo(() => {
    const groups: { date: string; txs: Transaction[] }[] = [];
    const seen = new Map<string, Transaction[]>();
    for (const tx of filteredTransactions) {
      const key = formatDate(tx.date, tz);
      if (!seen.has(key)) {
        seen.set(key, []);
        groups.push({ date: key, txs: seen.get(key)! });
      }
      seen.get(key)!.push(tx);
    }
    return groups;
  }, [filteredTransactions, tz]);

  const positionCurrency = positionRecord?.currency ?? '';

  // Derive the FX rate from the passed-in fxRates map (base-currency-per-unit-of-position-currency).
  // Fall back to deriving from server-computed marketValue/marketValueInBase for open positions
  // where live prices are available.
  const impliedFxRate = useMemo((): Decimal | null => {
    if (!position || positionCurrency === baseCurrency || !baseCurrency)
      return null;
    if (fxRates && fxRates[positionCurrency] !== undefined) {
      return new Decimal(fxRates[positionCurrency]);
    }
    if (
      position.isOpen &&
      position.marketValue !== null &&
      position.marketValueInBase !== null &&
      position.marketValue.gt(0)
    ) {
      return position.marketValueInBase.div(position.marketValue);
    }
    return null;
  }, [position, positionCurrency, baseCurrency, fxRates]);
  const hasDualCurrency = !!impliedFxRate;

  // Effective R unit (money per 1R, in the POSITION's currency) used to show
  // live-updating R values while editing stops. Math lives in `deriveRUnit`
  // (positionRPreview.ts) so the currency-conversion rules are unit-tested.
  // Back-calculated from `initialEntry` — the SAME basis the server uses for
  // `positionSizeInR` — so this is exact, not an approximation, even once
  // avgEntry has drifted from initialEntry after scaling in/out.
  const derivedRUnit = useMemo((): Decimal | null => {
    if (!position) return null;
    return deriveRUnit({
      positionSizeInR: position.positionSizeInR,
      initialStopLoss: positionRecord?.initialStopLoss ?? null,
      initialEntry: position.initialEntry,
      quantity: position.quantity,
      nav: nav ?? null,
      rPercentage,
      positionCurrency,
      baseCurrency,
      impliedFxRate,
    });
  }, [
    position,
    positionRecord,
    nav,
    rPercentage,
    positionCurrency,
    baseCurrency,
    impliedFxRate,
  ]);

  // Live R previews are shown signed, matching the SIGN convention of the
  // server positionSizeInR in the open-positions table: a negative
  // livePositionSizeInR means the stop is on the wrong side of entry (no defined
  // downside risk at that stop), and a negative liveCurrentRiskInR means the
  // price has already moved past the stop.
  const livePositionSizeInR = useMemo((): Decimal | null => {
    if (!position) return null;
    return computeLivePositionSizeInR({
      derivedRUnit,
      initialStopLoss: editInitialStopLoss,
      initialEntry: position.initialEntry,
      quantity: position.quantity,
    });
  }, [derivedRUnit, editInitialStopLoss, position]);

  const liveCurrentRiskInR = useMemo((): Decimal | null => {
    if (!position) return null;
    return computeLiveCurrentRiskInR({
      derivedRUnit,
      currentStopLoss: editCurrentStopLoss,
      currentPrice: position.currentPrice,
      quantity: position.quantity,
      isOpen: position.isOpen,
    });
  }, [derivedRUnit, editCurrentStopLoss, position]);

  const handleDiscard = () => {
    if (!positionRecord) return;
    setEditEntryDateTime(entryDateTime);
    setEditTags(positionRecord.tags);
    setEditInitialStopLoss(positionRecord.initialStopLoss);
    setEditCurrentStopLoss(positionRecord.currentStopLoss);
    setEditBenchmark(positionRecord.benchmark ?? null);
    setEditTargetNavPercent(positionRecord.targetNavPercent);
    setEditRemarks(positionRecord.remarks ?? '');
    setIsDateEditing(false);
  };

  const handleSave = async () => {
    if (!positionRecord) return;
    if (!isValidTargetNavPercent(editTargetNavPercent)) {
      dialog.error(
        t('positions.targetNavInvalid'),
        t('positions.validationError'),
      );
      return;
    }
    // Mark the form clean immediately (the edits won't change while the button
    // is disabled). The button shows a spinner via `isPending`; once the save
    // resolves the form stays clean instead of flashing "unsaved" while the
    // position query refetches. Restored on failure so the user can retry.
    setSavedSignature(editSignature);
    try {
      const updateData: Parameters<
        typeof updatePositionMutation.mutateAsync
      >[0]['data'] = {
        tags: editTags,
        initialStopLoss: editInitialStopLoss ?? null,
        currentStopLoss: editCurrentStopLoss ?? null,
        benchmark: editBenchmark,
        targetNavPercent: editTargetNavPercent,
        remarks: editRemarks,
      };
      if (editEntryDateTime) {
        updateData.entryDate = editEntryDateTime.toISOString();
      }
      await updatePositionMutation.mutateAsync({
        id: positionRecord.id,
        data: updateData,
      });
    } catch {
      setSavedSignature(null);
      dialog.error(t('positions.updateFailed'));
    }
  };

  const handleEditTx = (tx: Transaction) => {
    setEditingTx(tx);
    setIsEditTxOpen(true);
  };

  const handleDeleteTx = async (tx: Transaction) => {
    const confirmed = await dialog.showDialog({
      title: t('transactions.deleteTitle'),
      message: t('transactions.deleteMessage'),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    try {
      await deleteTransactionMutation.mutateAsync(tx.id);
    } catch {
      dialog.error(t('transactions.deleteFailed'));
    }
  };

  const handleDelete = async () => {
    if (!positionRecord || !position) return;
    const confirmed = await dialog.showDialog({
      title: t('positions.deleteTitle'),
      message: t('positions.deleteMessage', {
        ticker: position.ticker,
        count: transactions.length,
      }),
      icon: 'delete',
      primaryButton: { label: t('common.delete'), variant: 'destructive' },
      showCancel: true,
    });
    if (!confirmed) return;
    try {
      await deletePositionMutation.mutateAsync(positionRecord.id);
      onOpenChange(false);
    } catch {
      dialog.error(t('positions.deleteFailed'));
    }
  };

  if (!position) return null;

  // Built only from a LIVE record — `positionRecord` goes null the moment the
  // position leaves the query data (deleted while the dialog is mid-close, or
  // closed onto a page the closed list isn't showing). Fabricating fields for
  // a gone record (e.g. entryDate '') crashes the txn form's date formatting
  // (convention 14: never a sentinel for a missing value) — render nothing
  // instead.
  const positionForTxnForm: PositionForTxnForm | null = positionRecord
    ? {
        id: positionRecord.id,
        ticker: position.ticker,
        assetType: position.assetType,
        currency: positionRecord.currency,
        tags: editTags,
        entryDate: positionRecord.entryDate,
        isOpen: position.isOpen,
        exitDate: positionRecord.exitDate ?? null,
        // Drives the "fill quantity from holding" chip. Real open holding for
        // an open position; ZERO for a closed one (synthesized above) → the
        // chip's own zero-check hides it.
        quantity: position.quantity,
      }
    : null;

  const isPositionOpen = position.isOpen;
  const exchange = positionRecord?.exchange ?? '';

  // The two costs the open-positions table shows: average cost (units held
  // now) and diluted cost (break-even after the P&L already taken, ADR-77).
  // Both null for a closed position (quantity 0) → `--`, never a fake 0.
  const averageCost = averageCostPrice(position);
  const dilutedCost = dilutedCostPrice(position);
  // Same rule as the table: the diluted cost card (and the average cost's
  // hint, which only matters when there are two costs to tell apart) show
  // only when the two costs print differently.
  const showDiluted = showsDilutedCost(position);

  // Lifetime money put in (ADR-77) — the denominator of the header total P&L %,
  // shown on the "Invested" card so the % can be checked by hand.
  const investedBasis = isPositionOpen ? position.lifetimeCostBasis : null;

  // Header total P&L % = the same lifetime return as the table's Performance
  // column. Null P&L (no current price) keeps the % a gap too — never a
  // fabricated 0.
  const totalPnlPctFraction = positionReturnFraction(position);
  const totalPnlPct =
    totalPnlPctFraction !== null ? totalPnlPctFraction.mul(100) : null;

  // Unrealised % stays on the CURRENT-lot basis (quantity × avgEntry): the
  // unrealised P&L is measured against avgEntry, not against the diluted cost
  // (which can be 0 or negative).
  const currentLotBasis =
    isPositionOpen && position.quantity.gt(0)
      ? position.quantity.mul(position.avgEntry)
      : null;
  const unrealisedPct =
    currentLotBasis && currentLotBasis.gt(0) && position.unrealisedPnl !== null
      ? position.unrealisedPnl.div(currentLotBasis).mul(100)
      : null;

  // Helpers to format a monetary value in one or two currencies. Masked here
  // (per-call-site annotation); callers that compose the result into a larger
  // string re-mask the whole thing — idempotent, `mask('****')` is `'****'`.
  function fmtPrimary(posVal: Decimal): string {
    if (hasDualCurrency && impliedFxRate) {
      return mask(formatCurrency(posVal.mul(impliedFxRate), baseCurrency));
    }
    return mask(formatCurrency(posVal, positionCurrency));
  }

  function fmtSecondary(posVal: Decimal): string | null {
    if (!hasDualCurrency) return null;
    return mask(formatCurrency(posVal, positionCurrency));
  }

  function pnlSign(val: Decimal): string {
    return val.gte(0) ? '+' : '';
  }

  // ── Details content (shared between desktop left col and mobile details tab)
  // `@container` so the card grids follow the width of THIS column (full
  // screen on phones, the left column of the two-column dialog on md+), not
  // the width of the whole window.
  const DetailsContent = (
    <div className="@container space-y-7">
      {/* Position Summary */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <div className={'ds-section-label'}>
            {t('positions.positionSummary')}
          </div>
          <div className="text-[10.5px] fg-muted inline-flex items-center gap-1.5">
            {isPositionOpen && (
              <>
                <span className="font-semibold fg tabular-nums">
                  {/* Null while any live price is missing (NAV unknowable) —
                      a bare gap, not "--%". */}
                  {position.percentOfNav !== null ? (
                    <>
                      {keepVisible(
                        formatDecimal(position.percentOfNav, {
                          minDp: 2,
                          maxDp: 2,
                          grouping: false,
                        }),
                      )}
                      %
                    </>
                  ) : (
                    '--'
                  )}
                </span>
                <span>{t('common.percentOfNav')}</span>
                <span className="w-px h-3 bg-border" />
              </>
            )}
            <span className="t-overline-xs px-1.5 py-0.5 rounded bg-surface-sunken fg-muted uppercase">
              {positionCurrency}
            </span>
          </div>
        </div>
        {/* Per-unit prices: how the position started → what the units cost →
            break-even → where the price is now. Diluted cost sits next to the
            current price so the break-even comparison reads at a glance.
            Without a distinct diluted cost the row has 3 cards, and on the
            2-column grid the current price spans the row. */}
        <div
          className={cn(
            'grid grid-cols-2 gap-2',
            showDiluted ? '@md:grid-cols-4' : '@md:grid-cols-3',
          )}
        >
          <StatCard label={t('positions.initialEntry')}>
            <StatVal
              value={
                position.initialEntry
                  ? mask(formatPriceCompact(position.initialEntry))
                  : '--'
              }
            />
          </StatCard>
          <StatCard
            label={t('positions.avgCost')}
            hint={showDiluted ? t('positions.avgCostHint') : undefined}
          >
            <StatVal value={mask(formatPriceCompact(averageCost))} />
          </StatCard>
          {showDiluted && (
            <StatCard
              label={t('positions.dilutedCost')}
              hint={t('positions.dilutedCostHint')}
            >
              <StatVal value={mask(formatPriceCompact(dilutedCost))} />
            </StatCard>
          )}
          <StatCard
            label={t('positions.currentPrice')}
            editable={isPositionOpen && position.assetType === 'CUSTOM'}
            className={showDiluted ? undefined : 'col-span-2 @md:col-span-1'}
          >
            {isPositionOpen && position.assetType === 'CUSTOM' ? (
              // Manually-priced (ADR-51): the current-price box edits in
              // place, styled like the risk-section stop-loss fields — the
              // mobile path to price updates (cards open this dialog; the
              // table's inline cell is desktop-only).
              <ManualPriceStatInput
                positionId={position.id}
                currentPrice={position.currentPrice}
              />
            ) : (
              <StatVal
                value={
                  isPositionOpen && position.currentPrice !== null
                    ? keepVisible(formatPriceCompact(position.currentPrice))
                    : '--'
                }
              />
            )}
          </StatCard>
        </div>
        {/* Amounts: units held → money put in → what they are worth now. On a
            2-column grid the last card spans the row so nothing is left alone. */}
        <div className="mt-2 grid grid-cols-2 @md:grid-cols-3 gap-2">
          <StatCard label={t('positions.quantity')}>
            <StatVal
              value={
                isPositionOpen
                  ? mask(formatNumberClean(position.quantity))
                  : '--'
              }
            />
          </StatCard>
          <StatCard
            label={t('positions.invested')}
            hint={t('positions.investedHint')}
          >
            {investedBasis ? (
              <>
                <StatVal value={mask(fmtPrimary(investedBasis))} />
                {hasDualCurrency && (
                  <StatSub value={mask(fmtSecondary(investedBasis) ?? '')} />
                )}
              </>
            ) : (
              <StatVal value="--" />
            )}
          </StatCard>
          <StatCard
            label={t('positions.marketValue')}
            className="col-span-2 @md:col-span-1"
          >
            {/* Null marketValue = no current price → mark-to-market unknowable
                → gap, never a fabricated 0. */}
            {isPositionOpen && position.marketValue !== null ? (
              <>
                <StatVal value={mask(fmtPrimary(position.marketValue))} />
                {hasDualCurrency && (
                  <StatSub
                    value={mask(fmtSecondary(position.marketValue) ?? '')}
                  />
                )}
              </>
            ) : (
              <StatVal value="--" />
            )}
          </StatCard>
        </div>
      </section>

      {/* Performance */}
      <section>
        <div className={cn('ds-section-label', 'mb-3')}>
          {t('positions.performance')}
        </div>
        <div className="grid grid-cols-2 @md:grid-cols-3 gap-2">
          {/* Unrealised */}
          <StatCard
            label={t('positions.unrealised')}
            highlight={
              // Null (no current price) gets no tone — it is a gap, not a 0.
              isPositionOpen && position.unrealisedPnl !== null
                ? position.unrealisedPnl.gte(0)
                  ? 'priceUp'
                  : 'priceDown'
                : undefined
            }
          >
            {isPositionOpen && position.unrealisedPnl !== null ? (
              <>
                <StatVal
                  value={mask(
                    `${pnlSign(position.unrealisedPnl)}${fmtPrimary(position.unrealisedPnl)}`,
                  )}
                  className={
                    position.unrealisedPnl.gte(0)
                      ? 'fg-price-up'
                      : 'fg-price-down'
                  }
                />
                <StatSub
                  value={[
                    hasDualCurrency
                      ? mask(
                          `${pnlSign(position.unrealisedPnl)}${fmtSecondary(position.unrealisedPnl)}`,
                        )
                      : null,
                    unrealisedPct
                      ? `${pnlSign(position.unrealisedPnl)}${keepVisible(formatDecimal(unrealisedPct, { minDp: 2, maxDp: 2, grouping: false }))}%`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  className={
                    position.unrealisedPnl.gte(0)
                      ? 'fg-price-up'
                      : 'fg-price-down'
                  }
                />
              </>
            ) : (
              <StatVal value="--" />
            )}
          </StatCard>

          {/* Realised */}
          <StatCard
            label={t('positions.realised')}
            hint={t('positions.realisedHint')}
            highlight={
              position.realisedPnl.gt(0)
                ? 'priceUp'
                : position.realisedPnl.lt(0)
                  ? 'priceDown'
                  : undefined
            }
          >
            <StatVal
              value={mask(
                `${pnlSign(position.realisedPnl)}${fmtPrimary(position.realisedPnl)}`,
              )}
              className={
                position.realisedPnl.gt(0)
                  ? 'fg-price-up'
                  : position.realisedPnl.lt(0)
                    ? 'fg-price-down'
                    : ''
              }
            />
            {hasDualCurrency && (
              <StatSub
                value={mask(
                  `${pnlSign(position.realisedPnl)}${fmtSecondary(position.realisedPnl) ?? ''}`,
                )}
                className={
                  position.realisedPnl.gt(0)
                    ? 'fg-price-up'
                    : position.realisedPnl.lt(0)
                      ? 'fg-price-down'
                      : 'fg-muted'
                }
              />
            )}
          </StatCard>

          {/* Dividends */}
          <StatCard
            label={t('positions.dividends')}
            highlight={dividendTotal.gt(0) ? 'dividends' : undefined}
            className="col-span-2 @md:col-span-1"
          >
            {dividendTotal.gt(0) ? (
              <>
                <StatVal
                  value={mask(`+${fmtPrimary(dividendTotal)}`)}
                  className="fg-dividends"
                />
                {hasDualCurrency && (
                  <StatSub
                    value={[
                      mask(`+${fmtSecondary(dividendTotal)}`),
                      `${txCounts.DIVIDEND} ${t('positions.payments')}`,
                    ].join(' · ')}
                  />
                )}
                {!hasDualCurrency && txCounts.DIVIDEND > 0 && (
                  <StatSub
                    value={`${txCounts.DIVIDEND} ${t('positions.payments')}`}
                  />
                )}
              </>
            ) : (
              <StatVal value="--" />
            )}
          </StatCard>
        </div>
      </section>

      {/* Risk */}
      <section>
        <div className={cn('ds-section-label', 'mb-3')}>
          {t('positions.risk')}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <StatCard label={t('positions.initialStopLoss')} editable>
            <DecimalInput
              value={editInitialStopLoss}
              onChange={setEditInitialStopLoss}
              placeholder="--"
              className="h-7 text-[15px] font-semibold px-0 border-0 shadow-none bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 tabular-nums"
            />
          </StatCard>
          <StatCard label={t('positions.currentStopLoss')} editable>
            <DecimalInput
              value={editCurrentStopLoss}
              onChange={setEditCurrentStopLoss}
              placeholder="--"
              className="h-7 text-[15px] font-semibold px-0 border-0 shadow-none bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 tabular-nums"
            />
          </StatCard>
          <StatCard label={t('positions.positionSizeR')}>
            <div className="flex items-baseline gap-1">
              <StatVal
                value={
                  livePositionSizeInR !== null
                    ? keepVisible(formatNumberClean(livePositionSizeInR, 2))
                    : '--'
                }
              />
              {livePositionSizeInR !== null && (
                <span className="text-[11px] fg-muted font-medium">R</span>
              )}
            </div>
          </StatCard>
          <StatCard label={t('positions.currentRiskR')}>
            <div className="flex items-baseline gap-1">
              <StatVal
                value={
                  isPositionOpen && liveCurrentRiskInR !== null
                    ? keepVisible(formatNumberClean(liveCurrentRiskInR, 2))
                    : '--'
                }
              />
              {isPositionOpen && liveCurrentRiskInR !== null && (
                <span className="text-[11px] fg-muted font-medium">R</span>
              )}
            </div>
          </StatCard>
        </div>
        <p className="t-caption fg-muted mt-2">
          {t('positions.stopLossEditHint', { percentage: rPercentage })}
        </p>
      </section>

      {/* Benchmark + target allocation */}
      <section className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-3">
        <div>
          <div className={cn('ds-section-label', 'mb-2')}>
            {t('positions.benchmark')}
          </div>
          <BenchmarkSelect
            value={editBenchmark}
            onValueChange={setEditBenchmark}
            triggerClassName="h-9 w-full"
          />
          <p className="t-caption fg-muted mt-2">
            {t('positions.benchmarkHint')}
          </p>
        </div>

        <div>
          <div className={cn('ds-section-label', 'mb-2')}>
            {t('positions.targetNav')}
          </div>
          <DecimalInput
            value={editTargetNavPercent}
            onChange={(v) => setEditTargetNavPercent(v)}
            suffix="%"
            className="h-9 tabular-nums"
          />
          <p className="t-caption fg-muted mt-2">
            {t('positions.targetNavHint')}
          </p>
        </div>
      </section>

      {/* Remarks */}
      <section>
        <div className={cn('ds-section-label', 'mb-2')}>
          {t('positions.remarks')}
        </div>
        <Textarea
          value={editRemarks}
          onChange={(e) => setEditRemarks(e.target.value)}
          placeholder={t('positions.remarksPlaceholder')}
          rows={3}
          className="resize-none t-body-md leading-relaxed"
        />
      </section>
    </div>
  );

  // ── Transactions panel (shared between desktop right col and mobile tab)
  const TransactionsContent = (
    <div className="flex flex-col h-full min-h-0">
      {/* Sticky header */}
      <div className="px-5 pt-5 pb-3 border-b shrink-0">
        <div className="flex items-center justify-between mb-0.5">
          <div className="text-[15px] font-semibold">
            {t('positions.transactionsTab')}
          </div>
          {onAddTransaction && (
            <button
              type="button"
              onClick={onAddTransaction}
              className="flex items-center gap-1 text-[12px] font-medium fg-primary hover:text-primary/80 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('actions.addTransaction')}
            </button>
          )}
        </div>
        {txQuery.isSuccess && (
          <div className="text-[11.5px] fg-muted mb-3">
            {transactions.length} {t('positions.records')}
          </div>
        )}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(['ALL', 'BUY', 'SELL', 'DIVIDEND', 'OTHERS'] as TxFilter[]).map(
            (f) => (
              <FilterChip
                key={f}
                label={
                  f === 'ALL'
                    ? t('common.all')
                    : f === 'DIVIDEND'
                      ? t('transactions.dividend')
                      : f === 'OTHERS'
                        ? t('transactions.others')
                        : f
                }
                count={txCounts[f]}
                active={txFilter === f}
                onClick={() => setTxFilter(f)}
              />
            ),
          )}
        </div>
      </div>

      {/* Scrollable list */}
      <div className="flex-1 overflow-y-auto px-2 pb-3 min-h-0">
        {txQuery.isLoading && (
          <div className="py-8 text-center t-body-lg fg-muted">
            {t('common.loading')}
          </div>
        )}
        {txQuery.isSuccess && groupedTransactions.length === 0 && (
          <div className="py-8 text-center t-body-lg fg-muted">
            {t('positions.noTransactions')}
          </div>
        )}
        {groupedTransactions.map((group) => (
          <div key={group.date}>
            <div className="px-3 pt-3 pb-1.5 ds-section-label">
              {group.date}
            </div>
            {group.txs.map((tx) => (
              <TxRow
                key={tx.id}
                tx={tx}
                impliedFxRate={impliedFxRate}
                baseCurrency={baseCurrency}
                positionCurrency={positionCurrency}
                onEdit={handleEditTx}
                onDelete={(t) => void handleDeleteTx(t)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );

  const MobileTabBar = (
    <div className="flex border-b shrink-0">
      {(['details', 'transactions'] as const).map((tab) => (
        <button
          key={tab}
          type="button"
          onClick={() => setMobileTab(tab)}
          className={cn(
            'flex-1 py-2.5 text-sm font-medium transition-colors border-b-2',
            mobileTab === tab
              ? 'border-primary fg'
              : 'border-transparent fg-muted hover:text-fg',
          )}
        >
          {tab === 'details'
            ? t('positions.detailsTab')
            : t('positions.transactionsTab')}
        </button>
      ))}
    </div>
  );

  // Total P&L display values. Null (no current price → unrealised leg
  // unknowable) renders a muted gap with no tone, never a fabricated 0.
  const totalPnlColor =
    position.totalPnl === null
      ? 'fg-muted'
      : position.totalPnl.gte(0)
        ? 'fg-price-up'
        : 'fg-price-down';
  const totalPnlPrimary =
    position.totalPnl === null
      ? '--'
      : mask(
          hasDualCurrency && impliedFxRate
            ? `${pnlSign(position.totalPnl)}${formatCurrency(position.totalPnl.mul(impliedFxRate), baseCurrency)}`
            : `${pnlSign(position.totalPnl)}${formatCurrency(position.totalPnl, positionCurrency)}`,
        );
  const totalPnlSecondary =
    hasDualCurrency && position.totalPnl !== null
      ? mask(
          `${pnlSign(position.totalPnl)}${formatCurrency(position.totalPnl, positionCurrency)}`,
        )
      : null;

  return (
    <>
      <Dialog open={isOpen} onOpenChange={onOpenChange}>
        <DialogContent
          className={cn(
            'w-full p-0 gap-0 overflow-hidden flex flex-col bg-surface',
            // Phone / small tablet: full screen, so the tabs get the whole
            // height instead of a small window inside a floating card.
            'max-w-none h-dvh max-h-none rounded-none',
            // md+: the floating two-column dialog.
            'md:max-w-[min(960px,calc(100%-32px))] md:h-auto md:max-h-[92dvh] md:rounded-[var(--radius-3xl)]',
          )}
        >
          <DialogTitle className="sr-only">
            {position.ticker} — {t('positions.positionDetails')}
          </DialogTitle>

          {/* ── HEADER ── */}
          <header className="relative px-4 md:px-7 pt-4 md:pt-5 pb-4 md:pb-5 border-b shrink-0">
            {/* Phone: one column — identity, then Total P&L, then tags.
                md+: identity + tags on the left, Total P&L on the right
                (pr-12 reserves space for the built-in close button,
                absolute top-4 right-4). */}
            <div className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_auto] md:gap-x-6 md:gap-y-3 md:pr-12">
              {/* Identity: ticker + meta (pr-10 clears the close button on
                  phones, where this row sits beside it) */}
              <div className="min-w-0 pr-10 md:pr-0 md:col-start-1 md:row-start-1">
                {/* Ticker row */}
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight leading-none">
                    {position.ticker}
                  </h2>
                  <TypeBadge variant={position.assetType} />
                </div>

                {/* Meta row: exchange + entry date (no currency — shown next to %NAV below) */}
                <div className="mt-2 flex items-center gap-x-4 gap-y-1 flex-wrap t-body-md fg-muted">
                  {exchange && (
                    <span
                      className="flex min-w-0 max-w-full items-center gap-1.5"
                      title={exchange}
                    >
                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate md:whitespace-normal">
                        {exchange}
                      </span>
                    </span>
                  )}

                  {/* Entry date: display chip / edit mode toggle */}
                  {isDateEditing ? (
                    <div className="flex items-center gap-2">
                      <DateTimePicker
                        value={
                          editEntryDateTime
                            ? localDateForDisplay(editEntryDateTime, tz)
                            : null
                        }
                        onChange={(v) => {
                          if (v) {
                            // Anchor the picked calendar day in the journal TZ,
                            // preserving the original entry time-of-day, so the
                            // stored instant doesn't drift when browser TZ ≠
                            // journal TZ (entry date is date-only here).
                            const time = formatTime(
                              editEntryDateTime ?? entryDateTime ?? v,
                              tz,
                            );
                            setEditEntryDateTime(
                              combineLocalDateWithTime(v, time, tz),
                            );
                          } else {
                            setEditEntryDateTime(null);
                          }
                          setIsDateEditing(false);
                        }}
                        autoOpen
                      />
                      <button
                        type="button"
                        className="t-body-sm fg-muted hover:text-fg transition-colors"
                        onClick={() => setIsDateEditing(false)}
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={cn(
                        'flex items-center gap-1.5 whitespace-nowrap px-1.5 py-0.5 -mx-1.5 rounded-md transition-colors group',
                        editEntryDateTime?.getTime() !==
                          entryDateTime?.getTime()
                          ? 'fg-primary bg-primary/5'
                          : 'hover:bg-primary/5 hover:text-primary',
                      )}
                      onClick={() => setIsDateEditing(true)}
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span className="font-medium fg">
                        {editEntryDateTime
                          ? formatDate(editEntryDateTime, tz)
                          : '--'}
                      </span>
                      {editEntryDateTime?.getTime() !==
                        entryDateTime?.getTime() && (
                        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                      )}
                      <Pencil className="w-3 h-3 opacity-0 group-hover:opacity-60 transition-opacity" />
                    </button>
                  )}
                </div>
              </div>

              {/* Total P&L — below the identity on phones (left-aligned, %
                  and the position-currency amount on one line), the right
                  column on md+ */}
              <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2 md:text-right md:self-start md:pt-0.5">
                <div className={cn('ds-section-label', 'mb-1 md:text-right')}>
                  {t('positions.totalPnl')}
                </div>
                <div
                  className={cn(
                    'text-[24px] md:text-[28px] font-bold leading-none tabular-nums tracking-tight',
                    totalPnlColor,
                  )}
                >
                  {totalPnlPrimary}
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 md:mt-0 md:block">
                  {totalPnlPct && position.totalPnl !== null && (
                    <div
                      className={cn(
                        'text-[14px] font-semibold tabular-nums md:mt-0.5',
                        totalPnlColor,
                      )}
                    >
                      {pnlSign(position.totalPnl)}
                      {keepVisible(
                        formatDecimal(totalPnlPct, {
                          minDp: 2,
                          maxDp: 2,
                          grouping: false,
                        }),
                      )}
                      %
                    </div>
                  )}
                  {totalPnlSecondary && (
                    <div className="text-[11.5px] fg-muted tabular-nums md:mt-1">
                      {totalPnlSecondary}
                    </div>
                  )}
                </div>
              </div>

              {/* Tags */}
              <div className="min-w-0 md:col-start-1 md:row-start-2">
                <TagSelector
                  value={editTags}
                  options={tags}
                  onChange={setEditTags}
                />
              </div>
            </div>
          </header>

          {/* ── BODY: Mobile (direct flex child so flex-1 works) ── */}
          <div className="md:hidden flex-1 min-h-0 flex flex-col overflow-hidden">
            {MobileTabBar}
            <div className="flex-1 overflow-y-auto min-h-0">
              {mobileTab === 'details' ? (
                <div className="px-4 py-4">{DetailsContent}</div>
              ) : (
                TransactionsContent
              )}
            </div>
          </div>

          {/* ── BODY: Desktop two-column (direct flex child so flex-1 works) ── */}
          <div className="hidden md:grid grid-cols-12 grid-rows-1 flex-1 min-h-0 overflow-hidden">
            <div className="col-span-7 overflow-y-auto min-h-0 px-7 py-6 border-r">
              {DetailsContent}
            </div>
            <div className="col-span-5 flex flex-col overflow-hidden min-h-0">
              {TransactionsContent}
            </div>
          </div>

          {/* ── FOOTER ── */}
          <footer className="px-4 md:px-7 py-3 md:py-4 border-t shrink-0 flex items-center justify-between gap-3 md:gap-4">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => void handleDelete()}
              disabled={isSubmitting}
              className="fg-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="w-4 h-4 md:mr-1.5" />
              {/* Phones: icon only, so Discard + Save fit on one row */}
              <span className="sr-only md:not-sr-only">
                {deletePositionMutation.isPending
                  ? t('common.deleting')
                  : t('positions.deletePosition')}
              </span>
            </Button>

            <div className="flex items-center gap-2">
              {isDirty && (
                <span className="text-[12px] fg-primary font-medium hidden md:block">
                  {t('positions.unsavedChanges')}
                </span>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDiscard}
                disabled={!isDirty || isSubmitting}
              >
                {t('common.discard')}
              </Button>
              <Button
                size="sm"
                onClick={() => void handleSave()}
                disabled={!isDirty || isSubmitting}
              >
                {updatePositionMutation.isPending ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-3 animate-spin rounded-full border-2 border-current/30 border-t-current" />
                    {t('common.saving')}
                  </span>
                ) : (
                  t('common.saveChanges')
                )}
              </Button>
              {/* Divider + close */}
              <span className="w-px h-5 bg-border mx-0.5 hidden md:block" />
              <DialogClose asChild>
                <Button variant="ghost" size="sm" className="hidden md:flex">
                  <X className="w-3.5 h-3.5 mr-1" />
                  {t('common.close')}
                </Button>
              </DialogClose>
            </div>
          </footer>
        </DialogContent>
      </Dialog>

      {positionForTxnForm && (
        <TransactionFormDialog
          isOpen={isEditTxOpen}
          onOpenChange={setIsEditTxOpen}
          positions={[positionForTxnForm]}
          tags={tags}
          editingTransaction={editingTx}
          defaultPositionId={positionForTxnForm.id}
        />
      )}
    </>
  );
}
