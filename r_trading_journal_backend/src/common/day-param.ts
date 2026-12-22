import { BadRequestException } from '@nestjs/common';
import { isoDay } from './nearest-prior-resolver';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Strictly parse a `YYYY-MM-DD` query param. Rejects not only bad shape but
 * also well-formed-but-invalid calendar dates (e.g. `2026-02-31`,
 * `2026-13-01`) — those would otherwise slip past a regex and later make
 * `new Date(...).toISOString()` throw a RangeError (a 500 instead of a 400).
 */
export function isValidIsoDay(value: string): boolean {
  if (!DAY_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && isoDay(d) === value;
}

export function parseDayParam(value: string, label: string): string {
  if (!DAY_RE.test(value)) {
    throw new BadRequestException(`\`${label}\` must be YYYY-MM-DD`);
  }
  if (!isValidIsoDay(value)) {
    throw new BadRequestException(`\`${label}\` is not a valid calendar date`);
  }
  return value;
}
