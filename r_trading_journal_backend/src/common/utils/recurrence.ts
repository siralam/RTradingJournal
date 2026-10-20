/**
 * Occurrence math for recurring templates, shared by the recurring-cashflows
 * and recurring-fx-conversions schedulers. The two
 * services deliberately share one scheduler design; this module is the single
 * home of its walk/stop rules so a change (or fix) lands in exactly one place.
 *
 * Designs that were rejected:
 *  - An indexed `nextOccurrenceAt` column: more code paths to keep in sync plus
 *    a migration, and not needed because MAX_TEMPLATES_PER_PORTFOLIO (100) caps
 *    the scan. Resume-from-watermark (below) fixed the walk cost without it.
 *  - A frontend-triggered `regenerate` on page load: it only runs when a user
 *    visits, so it is not fair per user. The endpoint still exists; do not
 *    use it as the main path.
 *  - A boot-time seed pass: ordering and idempotency problems against a newly
 *    created future-dated template.
 *  - A horizon-based catch-up window: it cannot tell "missed during downtime"
 *    from "legacy, never run".
 * MONTHLY/YEARLY keep the plain walk because sticky day-of-month clamping makes
 * a jump land on a different grid (and ~120 steps per decade is cheap).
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
  /**
   * Diagnostic: iterations spent fast-forwarding past the watermark. On the
   * O(1) resume path this is only the short fine-walk (0..~8); on the exact
   * fallback walk it is the full grid-skip count.
   */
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

const MS_PER_DAY = 86_400_000;

// How many grid steps the arithmetic jump backs off before the watermark.
// Grid instants deviate from exact `calendar days × 24h` multiples only by
// zone-offset differences (IANA offsets span −12h..+14h, so at most ~26h ≈ 2
// daily steps, and far less within any single zone's history); 3 steps is a
// comfortable margin.
const JUMP_MARGIN_STEPS = 3;

type FastForwardResult = {
  occurrence: Date;
  iterations: number;
  hitSkipCap: boolean;
};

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
 *
 * Cost: `tryResumeFromWatermark` makes the steady state O(1) for DAILY/WEEKLY
 * (the frequencies where a walk from `startDate` grows with template age);
 * the walk below remains the exact fallback. MONTHLY/YEARLY always use the
 * walk — it is already cheap (≤ ~120 iterations per decade).
 */
function firstOccurrenceAfterWatermark(
  template: RecurrenceTemplate,
  timezone: string,
  maxSkipIterations: number,
): FastForwardResult {
  let occurrence = new Date(template.startDate);
  let iterations = 0;
  let hitSkipCap = false;

  if (template.lastGeneratedDate) {
    const watermark = new Date(template.lastGeneratedDate);

    const resumed = tryResumeFromWatermark(template, timezone, watermark);
    if (resumed) return resumed;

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

/**
 * O(1) fast-forward for DAILY/WEEKLY templates: jump arithmetically to a grid
 * point a few steps before the watermark, fine-walk up to it, and — ONLY if
 * some grid point equals the watermark exactly — resume with the next one.
 *
 * The exact-match requirement is the safety latch. A watermark written by
 * generation is the last emitted occurrence, i.e. exactly on the grid, so the
 * fast path covers every template after its first emission. Everything else
 * returns null and takes the exact `startDate` walk instead:
 *
 * - Boundary watermarks — the off-grid "now" seeded at create for future-only
 *   templates (one walk at most: the first emission puts the template on-grid).
 * - DST-morphed grids: an occurrence landing in a DST *skipped* hour makes
 *   `instantFromZoneParts` re-anchor the iterated grid's wall-clock, so the
 *   true grid permanently diverges (≤ ~1h) from the jump-computed one. The
 *   mismatch makes such templates (time-of-day inside a skipped hour — rare)
 *   keep the exact walk instead of risking a same-day duplicate emission.
 * - A `startDate` edited after occurrences were emitted (watermark from the
 *   old grid is off the new grid).
 *
 * Why an exact match is sufficient: `nextOccurrence` is a pure function of
 * the instant, so once some grid point equals the watermark to the millisecond
 * the resumed value `next(watermark)` is byte-identical to what the exact walk
 * would return — regardless of how the jump reached it. A divergence would
 * need a watermark that is NOT an emitted occurrence of the true iterated grid
 * yet coincides ms-exactly with a jump-grid point of a *morphed* template —
 * i.e. a create-time "now" seed colliding with a foreign grid instant to the
 * millisecond. Not a reachable state in practice.
 *
 * MONTHLY/YEARLY are excluded because day-of-month clamping is sticky under
 * iteration (Jan 31 → Feb 28 → Mar 28 …), so a single arithmetic jump lands
 * on a different grid; their walks are cheap enough to keep.
 */
function tryResumeFromWatermark(
  template: RecurrenceTemplate,
  timezone: string,
  watermark: Date,
): FastForwardResult | null {
  const unit = frequencyToCalendarUnit(template.frequency);
  if (unit !== 'day' && unit !== 'week') return null;

  const daysPerStep = template.interval * (unit === 'week' ? 7 : 1);
  const stepMs = daysPerStep * MS_PER_DAY;
  if (stepMs <= 0) return null; // defensive: DTO validation enforces interval ≥ 1

  const stepsBehind =
    Math.floor((watermark.getTime() - template.startDate.getTime()) / stepMs) -
    JUMP_MARGIN_STEPS;
  // Young template (or watermark before startDate): the plain walk is cheap.
  if (stepsBehind <= 0) return null;

  let occurrence = advanceInZone(
    template.startDate,
    stepsBehind * daysPerStep,
    'day',
    timezone,
  );
  // Margin assumption broken (would only happen under an extreme historic
  // offset rewrite) — let the exact walk decide.
  if (occurrence > watermark) return null;

  let iterations = 0;
  const maxFineWalk = JUMP_MARGIN_STEPS + 5;
  while (occurrence < watermark) {
    occurrence = nextOccurrence(occurrence, template, timezone);
    if (++iterations > maxFineWalk) return null;
  }
  if (occurrence.getTime() !== watermark.getTime()) return null;

  return {
    occurrence: nextOccurrence(occurrence, template, timezone),
    iterations,
    hitSkipCap: false,
  };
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
