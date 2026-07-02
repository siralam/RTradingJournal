import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PencilIcon } from 'lucide-react';
import { Decimal } from '../../utils/decimal';
import { formatPriceCompact } from '../../utils/calculations';
import { useUpdateManualPrice } from '../../hooks';
import { useDialog } from '../DialogProvider';
import { DecimalInput } from '../ds-primitives/decimal-input';
import { cn } from '../ds-primitives/utils';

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
 * Inline editor for a CUSTOM position's manual price (ADR-51). Click the
 * price → edit in place; Enter/blur commits, Escape cancels. Committing an
 * unchanged or empty value is a silent cancel (never a spurious write —
 * every real write rewrites the historical NAV segment server-side).
 * Used by both the positions-table price cell and the detail dialog's
 * current-price card; self-contained (own mutation + error dialog).
 */
export function ManualPriceEditor({
  positionId,
  currentPrice,
  displayClassName,
  inputClassName,
}: ManualPriceEditorProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const mutation = useUpdateManualPrice();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<Decimal | null>(null);
  // Escape must cancel WITHOUT the blur-commit that follows it firing a write.
  const cancelledRef = useRef(false);

  const startEdit = () => {
    setValue(currentPrice);
    cancelledRef.current = false;
    setEditing(true);
  };

  const commit = async () => {
    if (cancelledRef.current || mutation.isPending) return;
    // Empty input or no change → plain cancel, not a write (a manual-price
    // write is a real mutation: it re-anchors the historical price line).
    if (value === null || (currentPrice !== null && value.eq(currentPrice))) {
      setEditing(false);
      return;
    }
    try {
      await mutation.mutateAsync({ id: positionId, price: value });
      setEditing(false);
    } catch {
      setEditing(false);
      dialog.error(t('positions.manualPriceUpdateFailed'));
    }
  };

  if (editing) {
    return (
      <DecimalInput
        autoFocus
        value={value}
        onChange={(v) => setValue(v)}
        disabled={mutation.isPending}
        aria-label={t('positions.updatePrice')}
        className={cn('h-7 tabular-nums', inputClassName)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur(); // blur commits (single path)
          } else if (e.key === 'Escape') {
            e.stopPropagation(); // keep the surrounding dialog/row open
            cancelledRef.current = true;
            setEditing(false);
          }
        }}
        onBlur={() => void commit()}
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
      <span className="tabular-nums">{formatPriceCompact(currentPrice)}</span>
      <PencilIcon className="size-3 shrink-0 fg-muted opacity-50 transition-opacity group-hover:opacity-100" />
    </button>
  );
}
