import type { TFunction } from 'i18next';
import { formatDate } from './datetime';

/**
 * Shared, presentation-agnostic label helpers for recurring templates —
 * recurring CASHFLOWS and recurring FX CONVERSIONS both render these identically.
 *
 * These encode the two domain mappings that every recurring surface (the
 * desktop table and the mobile card, on either page) must render the same way —
 * the frequency-enum → label and the end-condition → label decisions. Keeping
 * them here is the single source of truth so the surfaces can never silently
 * drift (cashflows once drifted on the AFTER_COUNT wording). Per-surface chrome
 * (pill vs stat cell, icon, tone) stays in each component — only the *value
 * decision* lives here.
 *
 * The param is the structural `RecurringScheduleLike` (NOT a specific entity)
 * so both `RecurringCashflow` and `RecurringFXConversion` reuse one copy: the
 * abstraction is the shared scheduling invariant, not look-alike code.
 */

export interface RecurringScheduleLike {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE';
  endCount?: number;
  endDate?: string;
  /** Occurrences still to fire (AFTER_COUNT only); null/absent otherwise. */
  remainingCount?: number | null;
}

const FREQ_KEY: Record<RecurringScheduleLike['frequency'], string> = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

/** Frequency word — "Daily" / "Weekly" / "Monthly" / "Yearly". */
export function frequencyLabel(
  rec: RecurringScheduleLike,
  t: TFunction,
): string {
  return t(`recurring.${FREQ_KEY[rec.frequency]}`);
}

const SCHEDULE_SUB_KEY: Record<
  RecurringScheduleLike['frequency'],
  [string, string]
> = {
  DAILY: ['recurring.everyDay', 'recurring.everyDays'],
  WEEKLY: ['recurring.everyWeek', 'recurring.everyWeeks'],
  MONTHLY: ['recurring.everyMonth', 'recurring.everyMonths'],
  YEARLY: ['recurring.everyYear', 'recurring.everyYears'],
};

/**
 * Natural-language schedule sub-line — "every month" (interval 1) / "every 3
 * months" (interval > 1). Shared by both recurring tables so the interval
 * wording can never drift between them.
 */
export function scheduleSubLabel(
  rec: RecurringScheduleLike,
  t: TFunction,
): string {
  const [oneKey, manyKey] = SCHEDULE_SUB_KEY[rec.frequency];
  return rec.interval === 1 ? t(oneKey) : t(manyKey, { count: rec.interval });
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
  rec: RecurringScheduleLike,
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
