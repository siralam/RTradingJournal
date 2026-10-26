/**
 * Occurrence math for recurring templates, shared by the recurring-cashflows
 * and recurring-fx-conversions schedulers. The two services deliberately share
 * one scheduler design; this module is the single home of its date and stop
 * rules so a change (or fix) lands in exactly one place.
 *
 * The schedule: occurrence N (0, 1, 2, …) is worked out from the TEMPLATE
 * alone — the start date's day and clock time in the user's zone, moved by
 * N × interval days / weeks / months / years (`occurrenceAt`). It is never
 * worked out from the occurrence before it. So one odd day stays one odd day:
 * - "monthly on the 31st" → 31 Jan, 28 Feb, 31 Mar, 30 Apr (not the 28th
 *   forever after February);
 * - "daily at 02:30" in New York → 8 Mar 03:30 (02:30 does not exist that
 *   day), then 02:30 again on 9 Mar.
 * Because N is a formula, the scheduler jumps straight to the next N after
 * the watermark; it never walks the grid from `startDate`.
 *
 * Until 2026-10 each occurrence WAS worked out from the one before, so a
 * template could drift (e.g. stuck on the 28th). The switch for templates
 * made then lives in `legacy-recurrence.ts`.
 *
 * Designs that were rejected:
 *  - An indexed `nextOccurrenceAt` column: more code paths to keep in sync plus
 *    a migration, and not needed because MAX_TEMPLATES_PER_PORTFOLIO (100) caps
 *    the scan, and finding the next occurrence is a formula.
 *  - A frontend-triggered `regenerate` on page load: it only runs when a user
 *    visits, so it is not fair per user. The endpoint still exists; do not
 *    use it as the main path.
 *  - A boot-time seed pass: ordering and idempotency problems against a newly
 *    created future-dated template.
 *  - A horizon-based catch-up window: it cannot tell "missed during downtime"
 *    from "legacy, never run".
 *
 * Pure and framework-free: no Nest, no Prisma imports. Types use string-literal
 * unions matching the Prisma enum values (same pattern as
 * `frequencyToCalendarUnit` in `timezone.ts`), so both Prisma template models
 * satisfy `RecurrenceTemplate` structurally.
 */

import {
  frequencyToCalendarUnit,
  instantFromZoneParts,
  partsInZone,
} from './timezone';

/**
 * The subset of a recurring template row the occurrence walk needs. Both
 * `RecurringCashflow` and `RecurringFXConversion` satisfy this structurally.
 */
export interface RecurrenceTemplate {
  startDate: Date;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE';
  endCount: number | null;
  endDate: Date | null;
  /**
   * Generation watermark: the last occurrence instant already handled, or a
   * boundary instant (the "now" seeded at create for future-only templates).
   * `null` = nothing handled yet — generation starts at `startDate` itself so
   * a future-dated template still fires its very first occurrence.
   */
  lastGeneratedDate: Date | null;
}

// Safety bound: never emit more than this many occurrences for one template in
// a single run. A longer catch-up simply continues on the next tick (the
// watermark advances to the last emitted occurrence), so nothing is lost — it
// just protects one transaction from a pathological flood.
export const MAX_GENERATE_PER_RUN = 5000;

const MS_PER_DAY = 86_400_000;
const DAYS_PER_WEEK = 7;

export interface CollectDueOccurrencesOptions {
  /**
   * Occurrences already generated over the template's lifetime (including
   * archived ones). Seeds the AFTER_COUNT quota so the cumulative total never
   * exceeds `endCount` across multiple runs. Callers pass 0 for non-AFTER_COUNT
   * templates.
   */
  seedCount: number;
  /** Inclusive end bound: occurrences at or before this instant are due. */
  upTo: Date;
  maxPerRun?: number;
}

export interface CollectDueOccurrencesResult {
  /** Due occurrence instants, ascending. */
  dates: Date[];
  /** True when the per-run cap cut the collection short (continue next tick). */
  hitRunCap: boolean;
}

/**
 * Collect every due occurrence for a template: the first occurrence after the
 * watermark (or occurrence 0 when there is none), up to `upTo`, honouring the
 * template's end condition and the per-run cap. Returns instants only — the
 * caller owns row building, persistence, and logging.
 */
export function collectDueOccurrences(
  template: RecurrenceTemplate,
  timezone: string,
  options: CollectDueOccurrencesOptions,
): CollectDueOccurrencesResult {
  const maxPerRun = options.maxPerRun ?? MAX_GENERATE_PER_RUN;
  const watermark = template.lastGeneratedDate;

  const dates: Date[] = [];
  let hitRunCap = false;
  let n = watermark ? firstIndexAfter(template, timezone, watermark) : 0;
  let count = options.seedCount;

  for (; ; n++) {
    const current = occurrenceAt(template, timezone, n);
    if (current > options.upTo) break;
    // Two occurrences can share an instant only when a zone skips a whole
    // calendar day (Samoa, 30 Dec 2011): the skipped day's time moves onto
    // the next day's. Make it once.
    const last = dates[dates.length - 1];
    if (last !== undefined && current <= last) continue;
    if (shouldStopGenerating(template, current, count)) break;
    if (dates.length >= maxPerRun) {
      hitRunCap = true;
      break;
    }
    dates.push(current);
    count++;
  }

  return { dates, hitRunCap };
}

/**
 * Occurrence `n` (0 = `startDate` itself): the start's calendar day moved by
 * n × interval units, at the start's clock time, all in `timezone`. A month
 * or year step that lands past the month's end uses its last day (31 Jan →
 * 28 Feb, 29 Feb → 28 Feb), and only for that occurrence. A clock time the
 * day does not have (DST) follows `instantFromZoneParts`.
 */
export function occurrenceAt(
  template: Pick<RecurrenceTemplate, 'startDate' | 'frequency' | 'interval'>,
  timezone: string,
  n: number,
): Date {
  // Occurrence 0 is the start itself, even when its clock time happens twice
  // that day and the start is the second one.
  if (n === 0) return new Date(template.startDate);
  const start = partsInZone(template.startDate, timezone);
  const steps = n * template.interval;
  let year = start.year;
  let month = start.month;
  let day = start.day;
  const unit = frequencyToCalendarUnit(template.frequency);
  switch (unit) {
    case 'day':
    case 'week': {
      const days = steps * (unit === 'week' ? DAYS_PER_WEEK : 1);
      // Date.UTC rolls the day over into later months and years for us.
      const moved = new Date(Date.UTC(year, month - 1, day + days));
      year = moved.getUTCFullYear();
      month = moved.getUTCMonth() + 1;
      day = moved.getUTCDate();
      break;
    }
    case 'month': {
      const monthIndex = month - 1 + steps;
      year += Math.floor(monthIndex / 12);
      month = (monthIndex % 12) + 1;
      day = Math.min(day, daysInMonth(year, month));
      break;
    }
    case 'year':
      year += steps;
      day = Math.min(day, daysInMonth(year, month));
      break;
  }
  return instantFromZoneParts({ ...start, year, month, day }, timezone);
}

/**
 * The period `instant` falls in: occurrence n's period runs from occurrence
 * n's calendar day (month, year) up to occurrence n+1's, in `timezone`. By
 * calendar days only, so it is a guess for `firstIndexAfter` and exact for a
 * "once per period" question. Below 0 before the start.
 */
export function periodIndexAt(
  template: Pick<RecurrenceTemplate, 'startDate' | 'frequency' | 'interval'>,
  timezone: string,
  instant: Date,
): number {
  const start = partsInZone(template.startDate, timezone);
  const at = partsInZone(instant, timezone);
  const unit = frequencyToCalendarUnit(template.frequency);
  let units: number;
  switch (unit) {
    case 'day':
    case 'week':
      units =
        (Date.UTC(at.year, at.month - 1, at.day) -
          Date.UTC(start.year, start.month - 1, start.day)) /
        MS_PER_DAY /
        (unit === 'week' ? DAYS_PER_WEEK : 1);
      break;
    case 'month':
      units = (at.year - start.year) * 12 + (at.month - start.month);
      break;
    case 'year':
      units = at.year - start.year;
      break;
  }
  return Math.floor(units / template.interval);
}

/**
 * The smallest n whose occurrence is AFTER `instant`. Occurrences never fall
 * as n grows, so a guess from the calendar distance, corrected by a step or
 * two, is exact — no walk from `startDate`.
 */
function firstIndexAfter(
  template: RecurrenceTemplate,
  timezone: string,
  instant: Date,
): number {
  let n = Math.max(0, periodIndexAt(template, timezone, instant));
  while (occurrenceAt(template, timezone, n) <= instant) n++;
  while (n > 0 && occurrenceAt(template, timezone, n - 1) > instant) n--;
  return n;
}

function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month = the last day of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shouldStopGenerating(
  template: RecurrenceTemplate,
  current: Date,
  count: number,
): boolean {
  switch (template.endType) {
    case 'NEVER':
      return false;
    case 'AFTER_COUNT':
      return count >= (template.endCount ?? 0);
    case 'ON_DATE':
      return template.endDate !== null && current > new Date(template.endDate);
    default:
      return false;
  }
}
