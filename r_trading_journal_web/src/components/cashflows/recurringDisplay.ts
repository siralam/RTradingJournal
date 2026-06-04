import type { TFunction } from 'i18next';
import type { RecurringCashflow } from '../../types';
import { formatDate } from '../../utils/datetime';

/**
 * Shared, presentation-agnostic label helpers for recurring-cashflow templates.
 *
 * These encode the two domain mappings that BOTH the desktop table and the
 * mobile card must render identically — the frequency-enum → label and the
 * end-condition → label decisions. Keeping them here is the single source of
 * truth so the two surfaces can never silently drift (they previously did, on
 * the AFTER_COUNT wording). Per-surface chrome (pill vs stat cell, icon, tone)
 * stays in each component — only the *value decision* lives here.
 */

const FREQ_KEY: Record<RecurringCashflow['frequency'], string> = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

/** Frequency word — "Daily" / "Weekly" / "Monthly" / "Yearly". */
export function frequencyLabel(rec: RecurringCashflow, t: TFunction): string {
  return t(`recurring.${FREQ_KEY[rec.frequency]}`);
}

export type EndConditionKind = 'never' | 'date' | 'count';

export interface EndConditionDisplay {
  kind: EndConditionKind;
  /** Short label safe for a pill / narrow stat cell. */
  label: string;
  /** Optional full-phrase title (hover) when the short label is abbreviated. */
  title?: string;
}

/**
 * End-condition → display. Both surfaces show the SAME short label:
 *   NEVER       → "Never ends"
 *   ON_DATE     → the end date
 *   AFTER_COUNT → "{remaining} / {total}" (with a full-phrase title) when the
 *                 backend has computed a remaining count, else "{total} times".
 * `endCount` is typed optional; if an AFTER_COUNT row somehow lacks it we render
 * an em-dash rather than an empty interpolation.
 */
export function endConditionDisplay(
  rec: RecurringCashflow,
  t: TFunction,
  tz: string,
): EndConditionDisplay {
  if (rec.endType === 'NEVER') {
    return { kind: 'never', label: t('recurring.neverEnds') };
  }
  if (rec.endType === 'ON_DATE') {
    return {
      kind: 'date',
      label: rec.endDate ? formatDate(rec.endDate, tz) : '—',
    };
  }
  // AFTER_COUNT
  if (rec.endCount == null) {
    return { kind: 'count', label: '—' };
  }
  if (rec.remainingCount != null) {
    return {
      kind: 'count',
      label: `${rec.remainingCount} / ${rec.endCount}`,
      title: t('recurring.endsAfterCountWithRemaining', {
        remaining: rec.remainingCount,
        total: rec.endCount,
      }),
    };
  }
  return {
    kind: 'count',
    label: t('recurring.timesCount', { count: rec.endCount }),
    title: t('recurring.endsAfterCount', { count: rec.endCount }),
  };
}
