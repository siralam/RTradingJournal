/**
 * The switch from the OLD recurring schedule to the fixed one
 * (`recurrence.ts`), kept apart so it can be deleted in one piece.
 *
 * Until 2026-10 each occurrence was worked out from the occurrence before it,
 * so a schedule could drift for good: "monthly on the 31st" → 31 Jan, 28 Feb,
 * 28 Mar …; a daily time in an hour that DST skips moved by an hour, and
 * stayed there. A template made then has `legacyWatermark = true`, and its
 * `lastGeneratedDate` is an occurrence of that OLD schedule. Read as a time
 * on the new schedule it can sit just before the occurrence it really was
 * (28 Sep instead of 30 Sep), and the new schedule would make that
 * occurrence a second time.
 *
 * `snapLegacyWatermark` fixes this, in two steps:
 * 1. Exact: replay the old schedule. If the watermark is old occurrence k,
 *    occurrences 0…k are done, so it becomes new occurrence k.
 * 2. When the replay cannot find it — the user changed timezone or edited the
 *    schedule since the last entry, so the old schedule cannot be rebuilt —
 *    fall back on the template's real last entry: its period (that day,
 *    that month, …) is done, since a period never gets two entries.
 * With neither (a create-time "now" seed and no entry yet), the watermark is
 * left as it is — the same "after the watermark" rule as before.
 *
 * The replay must run in the zone the old schedule ran in. So the scheduler
 * settles a template on its first run, and a timezone change settles all of
 * the user's legacy templates first, in the OLD zone (`settleLegacyWatermarks`)
 * — even a paused one, which the scheduler does not reach.
 *
 * Delete this file (and the `legacyWatermark` column) once no row has
 * `legacyWatermark = true` (TODO.md).
 */

import type {
  Prisma,
  RecurringCashflow,
  RecurringFXConversion,
} from '@prisma/client';
import {
  occurrenceAt,
  periodIndexAt,
  type RecurrenceTemplate,
} from './recurrence';
import {
  frequencyToCalendarUnit,
  partsInZone,
  type CalendarUnit,
  type ZoneParts,
} from './timezone';

// Same cap as the old scheduler's walk: ~1370 years of daily occurrences.
const MAX_REPLAY_STEPS = 500_000;

// An entry counts as "the last one" only up to this long after the watermark:
// a timezone shift moves the watermark but not the entries (by at most ~26h),
// and an entry the user later moved further ahead is not a schedule entry.
const LAST_ENTRY_SLACK_MS = 2 * 86_400_000;

/**
 * The watermark on the new schedule (see the header). `lastEntry` is the
 * date of the template's latest generated row (deleted rows too) up to
 * `lastEntryCutoff(watermark)`, or null when it has none.
 */
export function snapLegacyWatermark(
  template: RecurrenceTemplate,
  timezone: string,
  lastEntry: Date | null,
): Date | null {
  const watermark = template.lastGeneratedDate;
  if (!watermark) return watermark;

  const unit = frequencyToCalendarUnit(template.frequency);
  let occurrence = new Date(template.startDate);
  let k = 0;
  while (occurrence < watermark && k < MAX_REPLAY_STEPS) {
    occurrence = oldAdvance(occurrence, template.interval, unit, timezone);
    k++;
  }
  if (occurrence.getTime() === watermark.getTime()) {
    return occurrenceAt(template, timezone, k);
  }

  if (lastEntry === null) return watermark;
  const period = periodIndexAt(template, timezone, lastEntry);
  if (period < 0) return watermark;
  const covered = occurrenceAt(template, timezone, period);
  return covered > watermark ? covered : watermark;
}

/** See `snapLegacyWatermark`'s `lastEntry`. */
export function lastEntryCutoff(watermark: Date): Date {
  return new Date(watermark.getTime() + LAST_ENTRY_SLACK_MS);
}

/**
 * Settle one legacy recurring cashflow in `timezone` (the zone its old
 * schedule ran in): snap the watermark and clear the flag. Returns the row.
 */
export async function settleLegacyCashflow(
  tx: Prisma.TransactionClient,
  rc: RecurringCashflow,
  timezone: string,
): Promise<RecurringCashflow> {
  const last = rc.lastGeneratedDate
    ? await tx.cashflow.findFirst({
        where: {
          recurringCashflowId: rc.id,
          date: { lte: lastEntryCutoff(rc.lastGeneratedDate) },
        },
        orderBy: { date: 'desc' },
        select: { date: true },
      })
    : null;
  return tx.recurringCashflow.update({
    where: { id: rc.id },
    data: {
      lastGeneratedDate: snapLegacyWatermark(rc, timezone, last?.date ?? null),
      legacyWatermark: false,
    },
  });
}

/** The FX twin of `settleLegacyCashflow`. */
export async function settleLegacyFxConversion(
  tx: Prisma.TransactionClient,
  rfc: RecurringFXConversion,
  timezone: string,
): Promise<RecurringFXConversion> {
  const last = rfc.lastGeneratedDate
    ? await tx.fXConversion.findFirst({
        where: {
          recurringFXConversionId: rfc.id,
          date: { lte: lastEntryCutoff(rfc.lastGeneratedDate) },
        },
        orderBy: { date: 'desc' },
        select: { date: true },
      })
    : null;
  return tx.recurringFXConversion.update({
    where: { id: rfc.id },
    data: {
      lastGeneratedDate: snapLegacyWatermark(rfc, timezone, last?.date ?? null),
      legacyWatermark: false,
    },
  });
}

/**
 * Settle every legacy template of a user in `timezone` (the zone their old
 * schedule ran in). Called before the user's timezone changes, inside the
 * caller's transaction. Deleted templates never run again, so they are
 * skipped; paused ones are not.
 */
export async function settleLegacyWatermarks(
  tx: Prisma.TransactionClient,
  userId: string,
  timezone: string,
): Promise<void> {
  const where = {
    portfolio: { userId },
    legacyWatermark: true,
    deletedAt: null,
  };
  for (const rc of await tx.recurringCashflow.findMany({ where })) {
    await settleLegacyCashflow(tx, rc, timezone);
  }
  for (const rfc of await tx.recurringFXConversion.findMany({ where })) {
    await settleLegacyFxConversion(tx, rfc, timezone);
  }
}

// --- The old scheduler, exactly as it ran before 2026-10 ---------------------

/** The zone's offset at an instant, in ms (old `offsetMsAt`). */
function oldOffsetMs(utcMs: number, tz: string): number {
  const wholeSecond = Math.floor(utcMs / 1000) * 1000;
  const p = partsInZone(new Date(wholeSecond), tz);
  return (
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
    wholeSecond
  );
}

/** Old wall-clock → instant: a skipped time could move back OR forward. */
function oldInstant(parts: ZoneParts, tz: string): Date {
  const asUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.ms,
  );
  const offset1 = oldOffsetMs(asUtcMs, tz);
  const candidate = asUtcMs - offset1;
  const offset2 = oldOffsetMs(candidate, tz);
  if (offset1 === offset2) return new Date(candidate);
  return new Date(asUtcMs - offset2);
}

/** Old `advanceInZone`: steps from the PREVIOUS occurrence's day and time. */
function oldAdvance(
  instant: Date,
  amount: number,
  unit: CalendarUnit,
  tz: string,
): Date {
  const p = partsInZone(instant, tz);
  switch (unit) {
    case 'day':
    case 'week': {
      const days = unit === 'week' ? amount * 7 : amount;
      const tmp = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
      return oldInstant(
        {
          ...p,
          year: tmp.getUTCFullYear(),
          month: tmp.getUTCMonth() + 1,
          day: tmp.getUTCDate(),
        },
        tz,
      );
    }
    case 'month': {
      const monthIndex = p.month - 1 + amount;
      const year = p.year + Math.floor(monthIndex / 12);
      const month = (((monthIndex % 12) + 12) % 12) + 1;
      return oldInstant(
        { ...p, year, month, day: Math.min(p.day, daysInMonth(year, month)) },
        tz,
      );
    }
    case 'year': {
      const year = p.year + amount;
      return oldInstant(
        { ...p, year, day: Math.min(p.day, daysInMonth(year, p.month)) },
        tz,
      );
    }
  }
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
