import type { Decimal } from '../../utils/decimal';

/**
 * The editable fields of a position, as surfaced by the detail dialog's edit
 * form. The single source of truth for "what makes the form dirty" — both the
 * live edit values and the saved/record baseline are run through
 * {@link positionEditSignature} and compared as strings.
 */
export interface PositionEditableFields {
  entryDateTime: Date | null;
  tags: string[];
  initialStopLoss: Decimal | null;
  currentStopLoss: Decimal | null;
  benchmark: string | null;
  targetNavPercent: Decimal | null;
  remarks: string;
}

/**
 * Deterministic signature of a position's editable fields. Two field sets are
 * equal iff their signatures are equal, so dirtiness is a single string
 * comparison instead of a hand-maintained field-by-field diff (which had to be
 * kept in sync in several places).
 *
 * Normalization notes:
 *  - tags are copied + sorted (order-independent set equality);
 *  - stop losses use decimal.js `.toString()` (no trailing zeros, so `1.50`
 *    and `1.5` collapse — matches how the values round-trip through the API);
 *  - a null entry date / stop loss / benchmark collapses to a stable token
 *    (never a fabricated 0).
 */
export function positionEditSignature(f: PositionEditableFields): string {
  return JSON.stringify([
    f.entryDateTime?.getTime() ?? null,
    [...f.tags].sort(),
    f.initialStopLoss?.toString() ?? '',
    f.currentStopLoss?.toString() ?? '',
    f.benchmark ?? null,
    f.targetNavPercent?.toString() ?? '',
    f.remarks,
  ]);
}
