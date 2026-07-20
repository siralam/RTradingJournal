/**
 * Occurrence math for recurring templates, shared by the recurring-cashflows
 * and recurring-fx-conversions schedulers (DECISIONS.md ADR-28). The two
 * services deliberately share one scheduler design; this module is the single
 * home of its walk/stop rules so a change (or fix) lands in exactly one place.
 *
 * Pure and framework-free: no Nest, no Prisma imports. Types use string-literal
 * unions matching the Prisma enum values (same pattern as
 * `frequencyToCalendarUnit` in `timezone.ts`), so both Prisma template models
 * satisfy `RecurrenceTemplate` structurally.
 */

import { advanceInZone, frequencyToCalendarUnit } from './timezone';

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

// Defensive cap on the watermark fast-forward walk (grid points skipped before
// the first occurrence we emit). ~1370 years of daily occurrences.
export const MAX_SKIP_ITERATIONS = 500_000;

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
  maxSkipIterations?: number;
}

export interface CollectDueOccurrencesResult {
  /** Due occurrence instants, ascending. */
  dates: Date[];
  /** True when the per-run cap cut the collection short (continue next tick). */
  hitRunCap: boolean;
  /** True when the watermark fast-forward exceeded its defensive cap. */
  hitSkipCap: boolean;
  /** Grid points skipped by the watermark fast-forward (diagnostic). */
  skipIterations: number;
}

/**
 * Collect every due occurrence for a template: fast-forward past the watermark,
 * then walk the grid up to `upTo`, honouring the template's end condition and
 * the per-run cap. Returns instants only — the caller owns row building,
 * persistence, and logging (the flags carry what is worth logging).
 */
export function collectDueOccurrences(
  template: RecurrenceTemplate,
  timezone: string,
  options: CollectDueOccurrencesOptions,
): CollectDueOccurrencesResult {
  const maxPerRun = options.maxPerRun ?? MAX_GENERATE_PER_RUN;
  const fastForward = firstOccurrenceAfterWatermark(
    template,
    timezone,
    options.maxSkipIterations ?? MAX_SKIP_ITERATIONS,
  );

  const dates: Date[] = [];
  let hitRunCap = false;
  let current = fastForward.occurrence;
  let count = options.seedCount;

  while (current <= options.upTo) {
    if (shouldStopGenerating(template, current, count)) break;
    if (dates.length >= maxPerRun) {
      hitRunCap = true;
      break;
    }
    dates.push(new Date(current));
    count++;
    current = nextOccurrence(current, template, timezone);
  }

  return {
    dates,
    hitRunCap,
    hitSkipCap: fastForward.hitSkipCap,
    skipIterations: fastForward.iterations,
  };
}

/**
 * The first grid occurrence to (potentially) generate. Occurrences are
 * anchored on `startDate` and advance by the template's interval. When a
 * watermark exists we fast-forward past every occurrence at or before it
 * (those are already handled); when it is null we start at `startDate`
 * itself (so a future-dated template still fires its very first occurrence).
 *
 * Anchoring on `startDate` — rather than advancing from the watermark
 * directly — keeps the occurrence grid aligned even when the watermark is an
 * arbitrary boundary instant (the "now" seeded at create for future-only
 * templates) rather than an on-grid occurrence.
 */
function firstOccurrenceAfterWatermark(
  template: RecurrenceTemplate,
  timezone: string,
  maxSkipIterations: number,
): { occurrence: Date; iterations: number; hitSkipCap: boolean } {
  let occurrence = new Date(template.startDate);
  let iterations = 0;
  let hitSkipCap = false;

  if (template.lastGeneratedDate) {
    const watermark = new Date(template.lastGeneratedDate);
    while (occurrence <= watermark) {
      occurrence = nextOccurrence(occurrence, template, timezone);
      if (++iterations > maxSkipIterations) {
        hitSkipCap = true;
        break;
      }
    }
  }

  return { occurrence, iterations, hitSkipCap };
}

function nextOccurrence(
  current: Date,
  template: Pick<RecurrenceTemplate, 'interval' | 'frequency'>,
  timezone: string,
): Date {
  return advanceInZone(
    current,
    template.interval,
    frequencyToCalendarUnit(template.frequency),
    timezone,
  );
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
