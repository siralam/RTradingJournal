import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PencilIcon } from 'lucide-react';
import { Decimal } from '../../utils/decimal';
import { formatPriceCompact } from '../../utils/calculations';
import { keepVisible } from '../../utils/masking';
import { useUpdateManualPrice } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { DecimalInput } from '../ds-primitives/decimal-input';
import { cn } from '../ds-primitives/utils';

/**
 * Shared commit rule for a CUSTOM position's manual price (ADR-51), used by
 * both editing surfaces. Committing an empty or unchanged value is a silent
 * cancel — never a spurious write (every real write re-anchors the historical
 * NAV segment server-side); a failed write surfaces the error dialog.
 * `commit` resolves `true` when the input now matches the server value
 * (written or already equal), `false` when the caller should revert.
 */
function useManualPriceCommit(positionId: string) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const mutation = useUpdateManualPrice();

  const commit = async (
    value: Decimal | null,
    currentPrice: Decimal | null,
  ): Promise<boolean> => {
    if (value === null) return false;
    if (currentPrice !== null && value.eq(currentPrice)) return true;
    try {
      await mutation.mutateAsync({ id: positionId, price: value });
      return true;
    } catch {
      dialog.error(t('positions.manualPriceUpdateFailed'));
      return false;
    }
  };

  return { commit, isPending: mutation.isPending };
}

interface ManualPriceEditorProps {
  positionId: string;
  /**
   * The position's effective current price (server-resolved: the manual price
   * or the last trade fallback). Seeds the edit input; null = no observation
   * yet, shown as `--`.
   */
  currentPrice: Decimal | null;
  /** Styles for the read-mode price text (size/weight differ per surface). */
  displayClassName?: string;
  /** Styles for the edit-mode input (width differs per surface). */
  inputClassName?: string;
}

/**
 * Inline editor for the positions-table price cell: click the price → edit in
 * place; Enter/blur commits (via the shared rule above), Escape cancels.
 */
export function ManualPriceEditor({
  positionId,
  currentPrice,
  displayClassName,
  inputClassName,
}: ManualPriceEditorProps) {
  const { t } = useTranslation();
  const { commit, isPending } = useManualPriceCommit(positionId);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<Decimal | null>(null);
  // Escape must cancel WITHOUT the blur-commit that follows it firing a write.
  const cancelledRef = useRef(false);

  const startEdit = () => {
    setValue(currentPrice);
    cancelledRef.current = false;
    setEditing(true);
  };

  const commitEdit = async () => {
    if (cancelledRef.current || isPending) return;
    await commit(value, currentPrice);
    setEditing(false);
  };

  if (editing) {
    return (
      <DecimalInput
        autoFocus
        value={value}
        onChange={(v) => setValue(v)}
        disabled={isPending}
        aria-label={t('positions.updatePrice')}
        className={cn('h-7 tabular-nums', inputClassName)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur(); // blur commits (single path)
          } else if (e.key === 'Escape') {
            e.stopPropagation(); // keep the surrounding table row inert
            cancelledRef.current = true;
            setEditing(false);
          }
        }}
        onBlur={() => void commitEdit()}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        startEdit();
      }}
      title={t('positions.updatePrice')}
      aria-label={t('positions.updatePrice')}
      className={cn(
        'group inline-flex items-center gap-1 rounded px-1 -mx-1 transition-colors hover:bg-surface-sunken',
        displayClassName,
      )}
    >
      <span className="tabular-nums">
        {keepVisible(formatPriceCompact(currentPrice))}
      </span>
      <PencilIcon className="size-3 shrink-0 fg-muted opacity-50 transition-opacity group-hover:opacity-100" />
    </button>
  );
}

const sameDecimal = (a: Decimal | null, b: Decimal | null): boolean =>
  a === null ? b === null : b !== null && a.eq(b);

/**
 * The detail dialog's current-price editor: an always-visible borderless
 * input matching the risk-section stop-loss fields (rendered inside a
 * `StatCard editable`, which supplies the hover pencil, focus ring, and
 * click-to-focus). Unlike the stop-loss fields it is NOT part of the
 * dialog's save-form — Enter/blur commits immediately through the shared
 * rule; Escape reverts to the server value.
 */
export function ManualPriceStatInput({
  positionId,
  currentPrice,
}: {
  positionId: string;
  currentPrice: Decimal | null;
}) {
  const { t } = useTranslation();
  const { commit, isPending } = useManualPriceCommit(positionId);
  const [value, setValue] = useState<Decimal | null>(currentPrice);
  // Re-seed when the server value changes (successful commit → refetch, or
  // the dialog is reopened on another position) — render-time state
  // adjustment, the React-sanctioned prop→state reset pattern.
  const [seededFrom, setSeededFrom] = useState<Decimal | null>(currentPrice);
  if (!sameDecimal(currentPrice, seededFrom)) {
    setSeededFrom(currentPrice);
    setValue(currentPrice);
  }
  // Escape must revert WITHOUT the blur-commit that follows it firing a write.
  const cancelledRef = useRef(false);

  const commitEdit = async () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    if (isPending) return;
    const ok = await commit(value, currentPrice);
    // Empty input or failed write → revert to the server value (an
    // uncommitted number must never keep displaying as if it were saved).
    if (!ok) setValue(currentPrice);
  };

  return (
    <DecimalInput
      value={value}
      onChange={(v) => setValue(v)}
      disabled={isPending}
      placeholder="--"
      aria-label={t('positions.updatePrice')}
      className="h-7 text-[15px] font-semibold px-0 border-0 shadow-none bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 tabular-nums"
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur(); // blur commits (single path)
        } else if (e.key === 'Escape') {
          // Radix also closes the dialog on Escape (capture-phase document
          // listener — unstoppable from here), same as in the stop-loss
          // fields. Our job is only to guarantee the discarded value never
          // commits through the blur that follows.
          cancelledRef.current = true;
          setValue(currentPrice);
          e.currentTarget.blur();
        }
      }}
      onBlur={() => void commitEdit()}
    />
  );
}
